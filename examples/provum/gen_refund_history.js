// Deterministic generator for the 1,000-record e-commerce refund demo dataset.
// Demo data only: every record is synthetic. Usage: node gen_refund_history.js [out.jsonl]
const fs = require("node:fs"), path = require("node:path");
let state = 20270101;
function rnd() { // mulberry32
  state |= 0; state = (state + 0x6D2B79F5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = xs => xs[Math.floor(rnd() * xs.length)];
const reasons = ["changed_mind", "wrong_size", "damaged", "not_as_described", "late_delivery", "duplicate_order"];

// Baseline production rule v1 (kept in sync with refund_v1.pv).
function v1(o) {
  if (o.amount > 500) return "REVIEW AMOUNT";
  if (o.days > 30) return "DENY WINDOW";
  if (o.amount > 200 && o.prior_refunds >= 2) return "REVIEW REPEAT";
  return "APPROVE OK";
}

const edge = [
  { amount: 200, days: 10, prior_refunds: 2 },
  { amount: 200.01, days: 10, prior_refunds: 2 },
  { amount: 400, days: 5, prior_refunds: 0 },
  { amount: 400.01, days: 5, prior_refunds: 0 },
  { amount: 500, days: 3, prior_refunds: 0 },
  { amount: 500.01, days: 3, prior_refunds: 0 },
  { amount: 80, days: 30, prior_refunds: 0 },
  { amount: 80, days: 31, prior_refunds: 0 },
  { amount: 150, days: 45, prior_refunds: 0, damaged: true },
  { amount: 150, days: 45, prior_refunds: 0, damaged: true, chargeback_risk: true },
  { amount: 90, days: 4, prior_refunds: 3 },
  { amount: 650, days: 2, prior_refunds: 0, vip: true },
  { amount: 1200, days: 12, prior_refunds: 1, chargeback_risk: true },
];

const lines = [];
for (let i = 0; i < 1000; i++) {
  let o;
  if (i < edge.length) {
    o = { vip: false, damaged: false, chargeback_risk: false, ...edge[i] };
  } else {
    const vip = rnd() < 0.12;
    const damaged = rnd() < 0.10;
    const r = rnd();
    const amount = r < 0.55 ? 10 + rnd() * 190 : r < 0.85 ? 200 + rnd() * 300 : 500 + rnd() * 1500;
    const days = rnd() < 0.8 ? 1 + Math.floor(rnd() * 30) : 31 + Math.floor(rnd() * 60);
    const pr = rnd();
    const prior = pr < 0.7 ? 0 : pr < 0.88 ? 1 : pr < 0.96 ? 2 : 3 + Math.floor(rnd() * 3);
    o = { amount: Math.round(amount * 100) / 100, days, prior_refunds: prior, vip, damaged, chargeback_risk: rnd() < 0.06 };
  }
  const reason = o.damaged ? "damaged" : pick(reasons.filter(x => x !== "damaged"));
  const rec = {
    id: "R" + String(i + 1).padStart(4, "0"),
    amount: o.amount, days: o.days, prior_refunds: o.prior_refunds,
    vip: !!o.vip, damaged: !!o.damaged, chargeback_risk: !!o.chargeback_risk,
    reason,
    decision: v1(o),
  };
  lines.push(JSON.stringify(rec));
}
const out = process.argv[2] || path.join(__dirname, "refund_history_1000.jsonl");
fs.writeFileSync(out, lines.join("\n") + "\n");
console.log("wrote", out, lines.length, "records");
