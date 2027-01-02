"use strict";
// Automated verification for Provum V2.1 — Impact Preview
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const html = fs.readFileSync(path.join(__dirname, "playground", "index.html"), "utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const ctx = { console, TextEncoder, TextDecoder, performance, setTimeout, clearTimeout, crypto, WebAssembly, btoa, atob };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const s of scripts) vm.runInContext(s, ctx, { timeout: 30000 });
const pg = ctx.ProvumPlayground;

assert.equal(typeof pg.impactPreview, "function", "impactPreview API exists");
assert.equal(typeof pg.generateImpactRule, "function", "generateImpactRule API exists");
assert.equal(typeof pg.buildImpactHtmlReport, "function", "buildImpactHtmlReport API exists");

// 1. Default v2 rule impact preview
const v2 = pg.presets["refund_v2.pv"];
const rep = pg.impactPreview(v2, "refund_v2.pv");
assert.equal(rep.ok, true);
assert.equal(rep.blocked, false);
assert.equal(rep.total_records, 1000);
assert.equal(rep.changed_records, 185);
assert.ok(rep.financial_impact.changed_usd > 0, "calculates dollar impact");
assert.equal(rep.capabilities.undeclaredUsed.length, 0);
console.log("PASS v2 impact preview:", rep.changed_records, "flipped | total $ impacted:", rep.financial_impact.changed_usd, "| looser $:", rep.financial_impact.looser_payout_usd, "| review $:", rep.financial_impact.manual_review_usd);

// 2. Threshold slider tightening ($400 -> $250) increases flipped orders
const tightSrc = pg.generateImpactRule({ amountThreshold: 250, daysWindow: 30, maxPrior: 3, chargebackReview: true, damagedExempt: true, leakEmail: false });
const tightRep = pg.impactPreview(tightSrc, "tight.pv");
assert.equal(tightRep.ok, true);
assert.ok(tightRep.changed_records > rep.changed_records, "tighter threshold flips more decisions");
console.log("PASS tighter threshold ($250):", tightRep.changed_records, "flipped | total $ impacted:", tightRep.financial_impact.changed_usd);

// Moving a demo control should not change the verification policy.
for (const [amountThreshold, expected] of [[350, 77], [375, 79.1], [400, 81.5]]) {
  const rule = pg.generateImpactRule({amountThreshold, daysWindow:30, maxPrior:3, chargebackReview:true, damagedExempt:true});
  const impact = pg.impactPreview(rule);
  assert.equal(impact.required_pass_rate, 80);
  assert.equal(impact.pass_rate, expected);
  assert.equal(impact.verify_passed, expected >= 80);
  assert.equal(impact.verify_passed, pg.verifyDiff(rule).verify.ok);
  assert.ok(pg.buildImpactHtmlReport(impact).includes(expected >= 80 ? "Verification: PASS" : "Verification: FAIL"));
}
console.log("PASS 350 and 375 fail the unchanged 80% requirement, 400 passes");

// 3. Simulated AI PII leak is blocked before execution
const leakSrc = pg.generateImpactRule({ amountThreshold: 400, daysWindow: 30, maxPrior: 3, chargebackReview: true, damagedExempt: true, leakEmail: true });
const leakRep = pg.impactPreview(leakSrc, "leak.pv");
assert.equal(leakRep.ok, false);
assert.equal(leakRep.blocked, true);
assert.ok(leakRep.capabilities.undeclaredUsed.includes("customer.email"), "detects customer.email leak");
console.log("PASS AI PII leak blocked before execution:", leakRep.diagnostics[0].code);

// 4. Downloadable offline HTML report contains hashes and financial metrics
const reportHtml = pg.buildImpactHtmlReport(rep);
assert.ok(reportHtml.includes("Provum V2.1 — Impact Preview Report"));
assert.ok(reportHtml.includes(rep.hashes.candidate_bytecode_sha256));
console.log("PASS downloadable HTML report verified (" + reportHtml.length + " bytes)");

// 5. 60-second 8-act Story Demo metadata verification
assert.ok(pg.storyMeta && Array.isArray(pg.storyMeta.acts), "storyMeta is exposed");
assert.equal(pg.storyMeta.acts.length, 8, "story has 8 acts");
const totalMs = pg.storyMeta.acts.reduce((s, a) => s + a.durationMs, 0);
assert.equal(totalMs, 60000, "story acts sum to exactly 60,000 ms");
assert.ok(html.includes('id="step-story"') && html.includes('id="story-bar"'), "story UI controls are embedded");
console.log("PASS 60s Story Demo verified (8 acts, 60,000 ms total)");

// The business view and both exports must be based on the same engine decisions.
for (const [limit, changed, entered, exited, net, rate, cents] of [
  [250, 341, 274, 5, 269, 65.9, 12061109],
  [400, 185, 126, 8, 118, 81.5, 7060229],
  [450, 142, 87, 9, 78, 85.8, 5231952],
  [500, 102, 49, 11, 38, 89.8, 3326895],
]) {
  const r = pg.refundScenario(limit);
  assert.equal(r.total_records, 1000);
  assert.equal(r.required_pass_rate, 80);
  assert.equal(r.pass_rate, rate);
  assert.equal(r.verify_passed, rate >= 80);
  assert.equal(r.review.baseline, 189);
  assert.equal(r.review.entered, entered);
  assert.equal(r.review.exited, exited);
  assert.equal(r.review.net, net);
  assert.equal(r.review.candidate, 189 + entered - exited);
  assert.equal(r.samples.length, changed);
  assert.equal(new Set(r.samples.map(x=>x.id)).size, changed);
  assert.equal(r.samples.reduce((a,x)=>a+Math.round(x.amount*100),0), cents);
  assert.equal(Math.round(r.financial_impact.changed_usd * 100), cents);
  const report = pg.buildImpactHtmlReport(r);
  assert.equal(report.split("<tr><td>").length-1, changed);
  assert.ok(report.includes(r.hashes.baseline_bytecode_sha256));
  const d = pg.verifyDiff(r.rule_source, "preview.pv").diff;
  assert.equal(d.candidate_sha256, r.hashes.candidate_bytecode_sha256);
  for (const key of Object.keys(r.counts)) assert.equal(r.counts[key], d[key]);
}
assert.equal(tightRep.required_pass_rate, 80);
assert.equal(tightRep.verify_passed, false);
assert.equal(pg.impactPreview(v2.replace("refund_v1.pv","other.pv")).blocked, true);
assert.equal(pg.impactPreview(v2.replace("refund_history_1000.jsonl","other.jsonl")).blocked, true);
assert.equal(pg.impactPreview(v2.replace("200000","1")).blocked, true);
assert.equal(pg.impactPreview(tightSrc, "refund_v1.pv").changed_records, 341);
assert.equal(pg.impactPreview(v2, "refund_v2.pv").changed_records, 185);
assert.equal(pg.impactPreview(pg.presets["refund_v1.pv"], "refund_v1.pv").changed_records, 0);
console.log("PASS 4 thresholds, review flows, complete reports, cents, fixed baseline and failed replay");
