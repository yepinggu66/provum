"use strict";
(function (global) {
  const api = global.ProvumPlayground;
  const require = global.__provumRequire;
  const px = require("./px-core");
  const vm = require("./pxvm");
  const H = require("./header.js");
  const V = require("./history.js");
  const fs = global.__provumFS;
  const FILES = global.__provumFiles;
  const sha256 = global.__provumSha256;

  const DATASET = "refund_history_1000.jsonl";
  const BASELINE = "refund_v1.pv";

  function textOf(name) {
    const hit = FILES["/playground/" + name] ?? FILES[name];
    if (hit == null) throw new Error("missing embedded file " + name);
    return typeof hit === "string" ? hit : new TextDecoder().decode(hit);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
  }

  function fmtMoney(n) {
    const val = Number(n || 0);
    return "$" + val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function generateRule(cfg) {
    const lines = [
      "# Provum V2.1 Impact Preview - AI-generated refund rule candidate",
      'allow input("refund.history")',
      "budget steps 200000",
      "",
      "fn decide(o: Object) -> String {",
    ];
    if (cfg.leakEmail) {
      lines.push('    let leak = input("customer.email") # Simulated AI unauthorized PII access');
    }
    if (cfg.chargebackReview) {
      lines.push('    if o.chargeback_risk { return "REVIEW RISK" }');
    }
    if (cfg.damagedExempt) {
      lines.push('    if o.damaged && o.days > ' + cfg.daysWindow + ' { return "APPROVE DAMAGED" }');
    }
    lines.push("    if o.amount > " + cfg.amountThreshold + ' { return "REVIEW AMOUNT" }');
    lines.push("    if o.days > " + cfg.daysWindow + ' { return "DENY WINDOW" }');
    lines.push("    if o.prior_refunds >= " + cfg.maxPrior + ' { return "DENY REPEAT" }');
    lines.push("    if o.amount > 200 && o.prior_refunds >= 2 { return \"REVIEW REPEAT\" }");
    lines.push('    return "APPROVE OK"');
    lines.push("}");
    lines.push("");
    lines.push("verify decide");
    lines.push('    over input("refund.history")');
    lines.push('    against "' + DATASET + '"');
    lines.push("    require pass >= 75%");
    lines.push("");
    lines.push("diff decide");
    lines.push('    over input("refund.history")');
    lines.push('    baseline "' + BASELINE + '"');
    return lines.join("\n") + "\n";
  }

  function parseRuleParams(src) {
    const mAmt = src.match(/if\s+o\.amount\s*>\s*(\d+)/);
    const mDays = src.match(/if\s+o\.days\s*>\s*(\d+)/);
    const mPrior = src.match(/if\s+o\.prior_refunds\s*>=\s*(\d+)/);
    return {
      amountThreshold: mAmt ? Math.min(800, Math.max(200, Number(mAmt[1]))) : 400,
      daysWindow: mDays ? Math.min(60, Math.max(7, Number(mDays[1]))) : 30,
      maxPrior: mPrior ? Math.min(6, Math.max(1, Number(mPrior[1]))) : 3,
      chargebackReview: /o\.chargeback_risk/.test(src),
      damagedExempt: /o\.damaged/.test(src),
      leakEmail: /input\("customer\.email"\)/.test(src),
    };
  }

  function capabilityDelta(baselineSrc, candidateSrc) {
    const baseChk = api.check(baselineSrc, BASELINE);
    const candChk = api.check(candidateSrc, "candidate.pv");
    const baseSet = new Set([...(baseChk.capabilities.declared || []), ...(baseChk.capabilities.used || [])]);
    const candDeclared = new Set(candChk.capabilities.declared || []);
    const candUsed = new Set(candChk.capabilities.used || []);
    const allCand = new Set([...candDeclared, ...candUsed]);
    const addedDeclared = [];
    const undeclaredUsed = [];
    const removed = [];
    for (const c of candDeclared) if (!baseSet.has(c)) addedDeclared.push(c);
    for (const c of candUsed) if (!candDeclared.has(c)) undeclaredUsed.push(c);
    for (const c of baseSet) if (!allCand.has(c)) removed.push(c);
    return {
      baseline: Array.from(baseSet),
      candidateDeclared: Array.from(candDeclared),
      candidateUsed: Array.from(candUsed),
      addedDeclared,
      undeclaredUsed,
      removed,
      blocked: !candChk.ok,
      diagnostics: candChk.diagnostics || [],
    };
  }

  function evalDecisionKind(d) {
    const s = String(d || "");
    if (s.startsWith("APPROVE")) return "approve";
    if (s.startsWith("REVIEW")) return "review";
    if (s.startsWith("DENY")) return "deny";
    return "other";
  }

  function impactPreview(source, fileName) {
    const file = fileName || "editor.pv";
    const baseSrc = textOf(BASELINE);
    const capDelta = capabilityDelta(baseSrc, source);
    const chk = api.check(source, file);
    const baseHash = sha256(baseSrc);
    const candHash = sha256(source);
    const dsText = textOf(DATASET);
    const dsHash = sha256(dsText);

    if (!chk.ok) {
      return {
        format: "PROVUM-IMPACT-1",
        ok: false,
        blocked: true,
        file,
        baseline: BASELINE,
        dataset: DATASET,
        source_sha256: candHash,
        baseline_source_sha256: baseHash,
        dataset_sha256: dsHash,
        capabilities: capDelta,
        diagnostics: chk.diagnostics,
      };
    }

    const vd = api.verifyDiff(source, file);
    const ds = V.loadDataset("/playground/" + DATASET);
    const baseRule = V.loadRule("/playground/" + BASELINE);
    fs.writeFileSync("/playground/" + file, source);
    const candRule = V.loadRule("/playground/" + file);

    const fnName = (candRule.header.diff && candRule.header.diff.fn) || (candRule.header.verify && candRule.header.verify.fn) || "decide";
    const baseMod = vm.compile(baseRule.header.stripped + "\nprint(" + fnName + '(input("case")))\n');
    const candMod = vm.compile(candRule.header.stripped + "\nprint(" + fnName + '(input("case")))\n');
    const baseRun = vm.prepare(vm.encode(baseMod));
    const candRun = vm.prepare(vm.encode(candMod));
    const baseLimit = baseRule.header.budget.steps || 500000;
    const candLimit = candRule.header.budget.steps || 500000;

    let totalAmount = 0;
    let changedAmount = 0;
    let looserAmount = 0;
    let stricterAmount = 0;
    let reviewAmount = 0;
    let otherAmount = 0;
    const counts = { unchanged: 0, stricter: 0, looser: 0, to_manual_review: 0, other_change: 0 };
    const changedRows = [];

    for (const rec of ds.records) {
      const amt = Number(rec.amount || 0);
      totalAmount += amt;
      const bOut = String(baseRun({ grants: { case: rec }, budget: baseLimit }).output[0] || "");
      const cOut = String(candRun({ grants: { case: rec }, budget: candLimit }).output[0] || "");
      if (bOut === cOut) {
        counts.unchanged++;
        continue;
      }
      changedAmount += amt;
      const bk = evalDecisionKind(bOut);
      const ck = evalDecisionKind(cOut);
      let kind = "other_change";
      if (ck === "review" && bk !== "review") {
        kind = "to_manual_review";
        reviewAmount += amt;
      } else if ((bk === "deny" && ck === "approve") || (bk === "review" && ck === "approve")) {
        kind = "looser";
        looserAmount += amt;
      } else if ((bk === "approve" && ck === "deny") || (bk === "review" && ck === "deny")) {
        kind = "stricter";
        stricterAmount += amt;
      } else {
        otherAmount += amt;
      }
      counts[kind]++;
      if (changedRows.length < 40) {
        changedRows.push({
          id: rec.id,
          amount: amt,
          days: rec.days,
          prior_refunds: rec.prior_refunds,
          damaged: !!rec.damaged,
          chargeback_risk: !!rec.chargeback_risk,
          baseline: bOut,
          candidate: cOut,
          kind,
        });
      }
    }

    const changedCount = ds.records.length - counts.unchanged;
    return {
      format: "PROVUM-IMPACT-1",
      ok: true,
      blocked: false,
      generated_at: new Date().toISOString(),
      file,
      baseline: BASELINE,
      dataset: DATASET,
      total_records: ds.records.length,
      changed_records: changedCount,
      pass_rate: vd.verify && vd.verify.pass_rate != null ? vd.verify.pass_rate : null,
      max_steps_used: vd.verify && vd.verify.max_steps_used != null ? vd.verify.max_steps_used : null,
      budget_steps: candLimit,
      counts,
      financial_impact: {
        total_dataset_usd: Number(totalAmount.toFixed(2)),
        changed_usd: Number(changedAmount.toFixed(2)),
        looser_payout_usd: Number(looserAmount.toFixed(2)),
        stricter_blocked_usd: Number(stricterAmount.toFixed(2)),
        manual_review_usd: Number(reviewAmount.toFixed(2)),
        other_usd: Number(otherAmount.toFixed(2)),
      },
      capabilities: capDelta,
      hashes: {
        source_sha256: candHash,
        baseline_source_sha256: baseHash,
        dataset_sha256: dsHash,
        baseline_bytecode_sha256: vd.diff ? vd.diff.baseline_sha256 : null,
        candidate_bytecode_sha256: vd.diff ? vd.diff.candidate_sha256 : null,
      },
      verify_cli_command: "node provum.js diff examples/provum/refund_v2.pv --diag json",
      samples: changedRows,
    };
  }

  function buildOfflineHtmlReport(rep) {
    const f = rep.financial_impact || {};
    const c = rep.counts || {};
    const rows = (rep.samples || []).slice(0, 25).map(r =>
      "<tr><td>" + esc(r.id) + "</td><td>" + fmtMoney(r.amount) + "</td><td>" + esc(r.days) + "d</td><td>" +
      esc(r.baseline) + "</td><td>" + esc(r.candidate) + "</td><td>" + esc(r.kind) + "</td></tr>"
    ).join("");
    return "<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Provum V2.1 Impact Preview Report</title>" +
      "<style>body{font:14px/1.5 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;background:#0b0f14;color:#e6edf3}" +
      ".grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}.card{background:#111821;border:1px solid #223041;border-radius:10px;padding:12px}" +
      ".card b{display:block;font-size:20px;font-family:monospace;color:#5eead4}table{width:100%;border-collapse:collapse;font:12px monospace}" +
      "th,td{border-bottom:1px solid #223041;padding:6px;text-align:left}code{color:#38bdf8}</style></head><body>" +
      "<h1>Provum V2.1 — Impact Preview Report</h1>" +
      "<p><b>AI writes. Provum verifies. You decide.</b> Generated: " + esc(rep.generated_at || "") + "</p>" +
      "<div class='grid'>" +
      "<div class='card'><b>" + esc(rep.changed_records) + " / " + esc(rep.total_records) + "</b><span>Decisions Flipped</span></div>" +
      "<div class='card'><b>" + fmtMoney(f.changed_usd) + "</b><span>Total $ Affected</span></div>" +
      "<div class='card'><b>" + fmtMoney(f.looser_payout_usd) + "</b><span>Looser (Extra Payout)</span></div>" +
      "<div class='card'><b>" + fmtMoney(f.manual_review_usd) + "</b><span>Routed to Manual Review</span></div>" +
      "</div>" +
      "<div class='card'><h3>Capability Audit</h3><p>Declared: <code translate=\"no\" class=\"notranslate\">" + esc((rep.capabilities.candidateDeclared || []).join(", ") || "none") +
      "</code> | Undeclared Blocked: <code translate=\"no\" class=\"notranslate\">" + esc((rep.capabilities.undeclaredUsed || []).join(", ") || "none") + "</code></p>" +
      "<p>Candidate Bytecode SHA-256: <code translate=\"no\" class=\"notranslate\">" + esc(rep.hashes && rep.hashes.candidate_bytecode_sha256) + "</code><br>" +
      "Dataset SHA-256: <code translate=\"no\" class=\"notranslate\">" + esc(rep.hashes && rep.hashes.dataset_sha256) + "</code></p></div>" +
      "<h3>Changed Decision Breakdown</h3><p>Unchanged: " + esc(c.unchanged) + " | To Manual Review: " + esc(c.to_manual_review) +
      " | Looser: " + esc(c.looser) + " | Stricter: " + esc(c.stricter) + " | Other: " + esc(c.other_change) + "</p>" +
      "<table translate=\"no\" class=\"notranslate\"><thead><tr><th>Order</th><th>Amount</th><th>Age</th><th>Baseline (v1)</th><th>Candidate</th><th>Impact</th></tr></thead><tbody>" +
      rows + "</tbody></table></body></html>";
  }

  api.impactPreview = impactPreview;
  api.generateImpactRule = generateRule;
  api.buildImpactHtmlReport = buildOfflineHtmlReport;

  // Browser UI wiring
  if (typeof document === "undefined") return;
  const panel = document.getElementById("panel-impact");
  const codeEl = document.getElementById("code");
  const fileEl = document.getElementById("file-name");
  const stepImpact = document.getElementById("step-impact");
  if (!panel || !codeEl) return;

  let activeFilter = "all";
  let lastReport = null;

  function triggerDownload(name, content, mime) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type: mime }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  function setTab(name) {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
    ["impact", "diag", "vd", "seal", "wasm"].forEach(id => {
      const el = document.getElementById("panel-" + id);
      if (el) el.hidden = id !== name;
    });
  }

  function applyControls(cfg) {
    const src = generateRule(cfg);
    codeEl.value = src;
    if (fileEl) fileEl.textContent = cfg.leakEmail ? "refund_ai_leak.pv" : "refund_v2.pv";
    codeEl.dispatchEvent(new Event("input"));
    renderImpact();
  }

  function renderImpact() {
    const src = codeEl.value;
    const file = (fileEl && fileEl.textContent) || "refund_v2.pv";
    const cfg = parseRuleParams(src);
    const rep = impactPreview(src, file);
    lastReport = rep;

    const cap = rep.capabilities;
    let capHtml = "";
    if (cap.undeclaredUsed.length > 0 || rep.blocked) {
      capHtml = '<div class="impact-banner bad"><b>BLOCKED BEFORE EXECUTION</b> · Undeclared sensitive capability detected: <code translate="no" class="notranslate">' +
        esc(cap.undeclaredUsed.join(", ") || "syntax/policy error") + "</code> (" +
        esc((rep.diagnostics && rep.diagnostics[0] && rep.diagnostics[0].code) || "E_CAP_UNDECLARED") + ")</div>";
    } else if (cap.addedDeclared.length > 0) {
      capHtml = '<div class="impact-banner warn"><b>PRIVILEGE EXPANSION</b> · Candidate requests new capability vs v1 baseline: <code translate="no" class="notranslate">+' +
        esc(cap.addedDeclared.join(", ")) + "</code></div>";
    } else {
      capHtml = '<div class="impact-banner ok"><b>CAPABILITY SAFE</b> · Zero privilege expansion vs v1 baseline (<code translate="no" class="notranslate">' +
        esc(cap.candidateDeclared.join(", ") || "none") + "</code> only)</div>";
    }

    let bodyHtml = "";
    if (rep.blocked) {
      const d = (rep.diagnostics || [])[0] || {};
      bodyHtml = '<div class="card"><div class="row"><span translate="no" class="badge bad notranslate">' + esc(d.code || "E_BLOCKED") +
        '</span><b>Execution Refused</b></div><p>' + esc(d.message || "Static capability check failed.") +
        '</p><p class="note">Fix hint: ' + esc(d.hint || "Remove unauthorized input() call.") + "</p>" +
        '<button type="button" class="btn primary" id="imp-remove-leak">Remove Unauthorized PII Access &amp; Re-verify</button></div>';
    } else {
      const f = rep.financial_impact;
      const c = rep.counts;
      const tot = rep.total_records || 1;
      const pct = x => ((x / tot) * 100).toFixed(1) + "%";
      const filtered = (rep.samples || []).filter(r => activeFilter === "all" || r.kind === activeFilter);
      const rows = filtered.slice(0, 18).map(r =>
        "<tr><td>" + esc(r.id) + "</td><td>" + fmtMoney(r.amount) + "</td><td>" + esc(r.days) + "d</td>" +
        "<td>" + esc(r.baseline) + "</td><td><b>" + esc(r.candidate) + '</b></td><td><span translate="no" class="tag-k  notranslate ' + esc(r.kind) + '">' + esc(r.kind) + "</span></td></tr>"
      ).join("");

      bodyHtml =
        '<div class="kpis">' +
          '<div class="kpi"><b>' + rep.changed_records + ' / ' + rep.total_records + '</b><span>Decisions Flipped</span></div>' +
          '<div class="kpi"><b>' + fmtMoney(f.changed_usd) + '</b><span>Total $ Impacted</span></div>' +
          '<div class="kpi"><b style="color:#fbbf24">' + fmtMoney(f.looser_payout_usd) + '</b><span>Looser (+Payout $)</span></div>' +
          '<div class="kpi"><b style="color:#38bdf8">' + fmtMoney(f.manual_review_usd) + '</b><span>To Manual Review ($)</span></div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="row" style="justify-content:space-between"><b>1,000-Order Decision Shift vs Baseline (refund_v1.pv)</b>' +
          '<span class="note">Max steps: ' + esc(rep.max_steps_used) + ' / ' + esc(rep.budget_steps) + ' · Pass rate: ' + esc(rep.pass_rate) + '%</span></div>' +
          '<div class="stackbar">' +
            '<i class="sb-ok" style="width:' + pct(c.unchanged) + '" title="Unchanged ' + c.unchanged + '"></i>' +
            '<i class="sb-rev" style="width:' + pct(c.to_manual_review) + '" title="To Manual Review ' + c.to_manual_review + '"></i>' +
            '<i class="sb-loose" style="width:' + pct(c.looser) + '" title="Looser ' + c.looser + '"></i>' +
            '<i class="sb-strict" style="width:' + pct(c.stricter) + '" title="Stricter ' + c.stricter + '"></i>' +
            '<i class="sb-other" style="width:' + pct(c.other_change) + '" title="Other ' + c.other_change + '"></i>' +
          '</div>' +
          '<div class="row note" style="margin-top:6px">' +
            '<span>Unchanged: <b>' + c.unchanged + '</b></span>' +
            '<span>To Manual Review: <b style="color:#38bdf8">' + c.to_manual_review + '</b></span>' +
            '<span>Looser: <b style="color:#fbbf24">' + c.looser + '</b></span>' +
            '<span>Stricter: <b style="color:#fb7185">' + c.stricter + '</b></span>' +
            '<span>Other: <b>' + c.other_change + '</b></span>' +
          '</div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="row" style="justify-content:space-between;margin-bottom:8px">' +
            '<div class="row"><b>Flipped Orders (' + filtered.length + ' shown)</b>' +
            '<button type="button" class="btn fbtn' + (activeFilter === "all" ? " primary" : "") + '" data-f="all">All</button>' +
            '<button type="button" class="btn fbtn' + (activeFilter === "looser" ? " primary" : "") + '" data-f="looser">Looser</button>' +
            '<button type="button" class="btn fbtn' + (activeFilter === "to_manual_review" ? " primary" : "") + '" data-f="to_manual_review">Review</button>' +
            '<button type="button" class="btn fbtn' + (activeFilter === "stricter" ? " primary" : "") + '" data-f="stricter">Stricter</button></div>' +
            '<div class="row">' +
              '<button type="button" class="btn primary" id="imp-dl-json">Download JSON Report</button>' +
              '<button type="button" class="btn" id="imp-dl-html">Download HTML Report</button>' +
            '</div>' +
          '</div>' +
          '<table translate="no" class="notranslate"><thead><tr><th>ID</th><th>Amount</th><th>Age</th><th>v1 Baseline</th><th>Candidate</th><th>Shift</th></tr></thead><tbody>' +
          (rows || '<tr><td colspan="6" class="muted">No decisions flipped under this filter.</td></tr>') +
          '</tbody></table>' +
          '<div class="note" style="margin-top:8px">Candidate Bytecode SHA-256: <span translate="no" class="hash notranslate">' + esc(rep.hashes.candidate_bytecode_sha256) + '</span></div>' +
        '</div>';
    }

    panel.innerHTML =
      '<div class="card controls-card">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:8px">' +
          '<b>V2.1 Impact Preview — Adjust Refund Thresholds Live (1,000 Historical Orders)</b>' +
          '<label class="leak-toggle"><input type="checkbox" id="imp-leak"' + (cfg.leakEmail ? " checked" : "") + '> Simulate AI PII Leak (<code translate="no" class="notranslate">customer.email</code>)</label>' +
        '</div>' +
        '<div class="sliders">' +
          '<label>Review Amount &gt; <b translate="no" class="notranslate" id="lbl-amt">$' + cfg.amountThreshold + '</b><input type="range" id="imp-amt" min="200" max="800" step="25" value="' + cfg.amountThreshold + '"></label>' +
          '<label>Return Window &gt; <b translate="no" class="notranslate" id="lbl-days">' + cfg.daysWindow + ' days</b><input type="range" id="imp-days" min="7" max="60" step="1" value="' + cfg.daysWindow + '"></label>' +
          '<label>Repeat Deny &gt;= <b translate="no" class="notranslate" id="lbl-prior">' + cfg.maxPrior + ' prior</b><input type="range" id="imp-prior" min="1" max="6" step="1" value="' + cfg.maxPrior + '"></label>' +
        '</div>' +
        '<div class="row" style="margin-top:8px">' +
          '<label class="chk"><input type="checkbox" id="imp-cb"' + (cfg.chargebackReview ? " checked" : "") + '> Chargeback risk -&gt; Manual Review</label>' +
          '<label class="chk"><input type="checkbox" id="imp-dmg"' + (cfg.damagedExempt ? " checked" : "") + '> Damaged goods exempt from window</label>' +
        '</div>' +
      '</div>' +
      capHtml +
      bodyHtml;

    const readCfg = () => ({
      amountThreshold: Number(document.getElementById("imp-amt").value),
      daysWindow: Number(document.getElementById("imp-days").value),
      maxPrior: Number(document.getElementById("imp-prior").value),
      chargebackReview: document.getElementById("imp-cb").checked,
      damagedExempt: document.getElementById("imp-dmg").checked,
      leakEmail: document.getElementById("imp-leak").checked,
    });
    ["imp-amt", "imp-days", "imp-prior", "imp-cb", "imp-dmg", "imp-leak"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => applyControls(readCfg());
    });
    const rmLeak = document.getElementById("imp-remove-leak");
    if (rmLeak) rmLeak.onclick = () => { const c = readCfg(); c.leakEmail = false; applyControls(c); };
    panel.querySelectorAll(".fbtn").forEach(btn => {
      btn.onclick = () => { activeFilter = btn.dataset.f; renderImpact(); };
    });
    const dlJson = document.getElementById("imp-dl-json");
    if (dlJson) dlJson.onclick = () => triggerDownload("provum-impact-report.json", JSON.stringify(lastReport, null, 2), "application/json");
    const dlHtml = document.getElementById("imp-dl-html");
    if (dlHtml) dlHtml.onclick = () => triggerDownload("provum-impact-report.html", buildOfflineHtmlReport(lastReport), "text/html");
  }

  const impactTabBtn = document.querySelector('#tabs button[data-tab="impact"]');
  if (impactTabBtn) {
    impactTabBtn.addEventListener("click", () => { setTab("impact"); renderImpact(); });
  }
  if (stepImpact) {
    stepImpact.addEventListener("click", () => {
      if (codeEl.value.includes('input("customer.email")')) {
        api.loadEditorFile("refund_v2.pv", textOf("refund_v2.pv"));
      }
      setTab("impact");
      renderImpact();
    });
  }
  // Keep Impact Preview synced if user edits source directly while on Impact tab
  let timer = null;
  codeEl.addEventListener("input", () => {
    if (!panel.hidden) {
      clearTimeout(timer);
      timer = setTimeout(renderImpact, 180);
    }
  });

  // Boot on Impact Preview with refund_v2.pv for immediate 60-second clarity
  setTimeout(() => {
    api.loadEditorFile("refund_v2.pv", textOf("refund_v2.pv"));
    setTab("impact");
    renderImpact();
  }, 0);
})(globalThis);
