"use strict";
(function (global) {
  const require = global.__provumRequire;
  const px = require("./px-core");
  const vm = require("./pxvm");
  const H = require("./header.js");
  const V = require("./history.js");
  const fs = global.__provumFS;
  const FILES = global.__provumFiles;

  const DATASET = "refund_history_1000.jsonl";
  const BASELINE = "refund_v1.pv";
  const PRESET_FIX = "refund_v2.pv";

  function classify(msg) { return V.engineCode(msg); }
  function englishMessage(code, msg) {
    const en = V.englishEngine(msg);
    if (en !== msg) return en + " (" + msg + ")";
    return msg;
  }
  function hintFor(code, limit) {
    switch (code) {
      case "E_BUDGET_STEPS": return 'reduce the work done by the program or raise "budget steps" (current limit ' + limit + ")";
      case "E_CAP_DENIED": return "pass the input with --input grants.json; host grants cannot exceed what the program declares";
      case "E_SYNTAX": return "fix the syntax at the reported line and column";
      case "E_TYPE": return "fix the type mismatch at the reported line and column";
      case "E_ASSERT": return "an assert() condition was false; fix the rule or the asserted expectation";
      default: return "fix the runtime error at the reported line and column";
    }
  }

  function mount(name, source) {
    fs.writeFileSync("/playground/" + name, source);
  }
  function preset(name) {
    const hit = FILES["/playground/" + name] ?? FILES[name];
    if (hit == null) throw new Error("missing preset " + name);
    return typeof hit === "string" ? hit : new TextDecoder().decode(hit);
  }

  // Same static check as: provum check FILE --diag json
  function check(source, fileName) {
    const file = fileName || "editor.pv";
    const header = H.preprocess(source);
    const diags = header.diagnostics.slice();
    let caps = { declared: header.declared.map(d => d.name), used: [], dynamic: false };
    let compiled = null;
    const limit = header.budget.steps ?? 500000;
    if (!diags.some(d => d.severity === "error")) {
      let ast = null;
      try { ast = px.parse(header.stripped); compiled = vm.compile(header.stripped); }
      catch (e) {
        if (!(e instanceof px.PXError)) throw e;
        const at = e.at || {};
        const code = /类型|需要/.test(e.message) && !/需要表达式|需要/.test(e.message) ? "E_TYPE" : "E_SYNTAX";
        diags.push(H.diag(code, "error", at.line ?? null, at.col ?? null, englishMessage(code, e.message), hintFor(code), { engine_message: e.message }));
      }
      if (ast) {
        const c = H.checkCapabilities(header, ast);
        caps = { declared: c.declared, used: c.used, dynamic: c.dynamic };
        const referenced = new Set([header.verify && header.verify.input, header.diff && header.diff.input].filter(Boolean));
        diags.push(...c.diagnostics.filter(d => !(d.code === "W_CAP_UNUSED" && referenced.has(d.symbol))));
      }
    }
    const ok = !diags.some(d => d.severity === "error");
    const out = {
      format: "PROVUM-DIAG-1",
      ok,
      mode: "check",
      engine: "js",
      file,
      diagnostics: diags,
      capabilities: { declared: caps.declared, used: caps.used, header: header.hasHeader },
      budget: { steps: limit, mem: header.budget.mem },
    };
    if (header.verify) out.verify = header.verify;
    if (header.diff) out.diff = header.diff;
    return out;
  }

  function headerPills(source) {
    const header = H.preprocess(source);
    let declared = header.declared.map(d => d.name);
    let used = [];
    try {
      const ast = px.parse(header.stripped);
      const c = H.checkCapabilities(header, ast);
      declared = c.declared;
      used = c.used;
    } catch (e) { /* keep declared names from the header */ }
    for (const directive of [header.verify, header.diff]) {
      if (directive && directive.input) used.push(directive.input);
    }
    used = [...new Set(used)];
    return {
      declared,
      used,
      steps: header.budget.steps,
      hasHeader: header.hasHeader,
      errors: header.diagnostics.filter(d => d.severity === "error"),
    };
  }

  function fail(format, file, err) {
    const d = H.diag(err.code || "E_RUNTIME", "error", (err.extra && err.extra.line) || null, (err.extra && err.extra.col) || null, err.message, err.hint || "fix the reported problem");
    return { format, ok: false, mode: format === "PROVUM-DIFF-1" ? "diff" : "verify", engine: "js", file, diagnostics: [d] };
  }

  function verifyDiff(source, fileName, observe) {
    const file = fileName || "editor.pv";
    // Do not overwrite editor presets.
    mount("candidate-edit.pv", source);
    mount(DATASET, preset(DATASET));
    mount(BASELINE, preset(BASELINE));
    const pathFile = "/playground/candidate-edit.pv";
    let rule;
    try { rule = V.loadRule(pathFile); }
    catch (e) {
      if (e instanceof V.ProvumError) return { verify: fail("PROVUM-VERIFY-1", file, e), diff: fail("PROVUM-DIFF-1", file, e) };
      throw e;
    }
    const header = rule.header;
    const vspec = header.verify;
    const dspec = header.diff;
    const fn = (vspec && vspec.fn) || (dspec && dspec.fn) || "decide";
    if (fn !== "decide") {
      try { rule = V.loadRule(pathFile, { fn }); }
      catch (e) {
        if (e instanceof V.ProvumError) return { verify: fail("PROVUM-VERIFY-1", file, e), diff: fail("PROVUM-DIFF-1", file, e) };
        throw e;
      }
    }
    let ds;
    try { ds = V.loadDataset("/playground/" + DATASET); }
    catch (e) {
      if (e instanceof V.ProvumError) return { verify: fail("PROVUM-VERIFY-1", file, e), diff: fail("PROVUM-DIFF-1", file, e) };
      throw e;
    }

    const vs = vspec || { against: null, expect: null, require: null };
    const vres = V.runVerify(rule, ds, vs, null);
    const vdiags = (rule.warnings || []).slice();
    if (!vres.ok) {
      const msg = vres.errors ? "verification hit " + vres.errors + " execution or data errors" : "pass rate " + vres.pass_rate + "% is below the required " + vres.required_pass_rate + "%";
      vdiags.push(H.diag("E_VERIFY_FAILED", "error", vs.line ?? null, vs.col ?? null, msg, "inspect the sample failures, then fix the rule or revisit the requirement"));
    }
    const verify = {
      format: "PROVUM-VERIFY-1", ok: vres.ok, mode: "verify", engine: "js", file, function: fn,
      dataset: DATASET, dataset_sha256: ds.sha256, bytecode_sha256: rule.bytecodeSha256,
      against: vres.against, expect: vres.expect,
      total: vres.total, passed: vres.passed, failed: vres.failed, pass_rate: vres.pass_rate, errors: vres.errors,
      max_steps_used: vres.max_steps_used, required_pass_rate: vres.required_pass_rate, elapsed_ms: vres.elapsed_ms,
      samples: vres.samples, diagnostics: vdiags,
      capabilities: { declared: rule.declared, used: rule.caps.used, header: rule.hasHeader },
      budget: { steps: rule.limit, mem: header.budget.mem },
    };

    const basePath = (dspec && dspec.baseline) || BASELINE;
    if (basePath !== BASELINE || [vspec, dspec].some(s => s && ((s.dataset && s.dataset !== DATASET) || (s.input && s.input !== "refund.history") || (s.fn && s.fn !== fn)))) {
      return { verify, diff: fail("PROVUM-DIFF-1", file, {code:"E_DATASET",message:"Use the embedded refund history and refund_v1.pv baseline."}) };
    }
    let base;
    try { base = V.loadRule("/playground/" + BASELINE, { fn, limit: rule.limit }); }
    catch (e) {
      if (e instanceof V.ProvumError) return { verify, diff: fail("PROVUM-DIFF-1", file, e) };
      throw e;
    }
    const dres = V.runDiff(rule, base, ds, null, observe);
    const ddiags = (rule.warnings || []).slice();
    if (!dres.ok) ddiags.push(H.diag("E_DIFF_FAILED", "error", null, null, "diff hit " + dres.errors + " execution errors", "inspect the error samples; every record must run within the step budget in both versions"));
    const diff = {
      format: "PROVUM-DIFF-1", ok: dres.ok, mode: "diff", engine: "js", file, function: fn,
      baseline: basePath, dataset: DATASET, dataset_sha256: ds.sha256,
      baseline_sha256: base.bytecodeSha256, candidate_sha256: rule.bytecodeSha256,
      total: dres.total, unchanged: dres.unchanged, stricter: dres.stricter, looser: dres.looser,
      to_manual_review: dres.to_manual_review, other_change: dres.other_change, same: dres.same, review: dres.review,
      errors: dres.errors, max_steps_used: dres.max_steps_used, elapsed_ms: dres.elapsed_ms,
      samples: dres.samples, error_samples: dres.error_samples, diagnostics: ddiags,
      budget: { steps: rule.limit, mem: header.budget.mem },
    };
    return { verify, diff };
  }

  const api = {
    presets: {
      "refund_bad.pv": preset("refund_bad.pv"),
      "refund_v1.pv": preset("refund_v1.pv"),
      "refund_v2.pv": preset("refund_v2.pv"),
    },
    datasetRecords: null,
    check,
    verifyDiff,
    headerPills,
    applyPresetFix() {
      const source = preset(PRESET_FIX);
      return { file: PRESET_FIX, source, check: check(source, PRESET_FIX), preset: true, label: "Apply Preset Fix (demo)" };
    },
  };
  global.ProvumPlayground = api;

  if (typeof document === "undefined" || !document.getElementById("code")) return;

  const $ = (id) => document.getElementById(id);
  const code = $("code");
  const gutter = $("gutter");
  const hl = $("hl");
  let currentFile = "refund_bad.pv";
  let errorLine = null;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function syncScroll() {
    gutter.scrollTop = code.scrollTop;
    hl.scrollTop = code.scrollTop;
    hl.scrollLeft = code.scrollLeft;
  }
  function renderEditorChrome() {
    const lines = code.value.split("\n");
    gutter.innerHTML = lines.map((_, i) => '<div translate="no" class="' + (errorLine === i + 1 ? "bad " : "") + 'notranslate">' + (i + 1) + "</div>").join("");
    hl.innerHTML = lines.map((line, i) => {
      const text = esc(line) || " ";
      return errorLine === i + 1 ? '<span class="badline">' + text + "</span>" : text;
    }).join("\n") + "\n";
    syncScroll();
  }
  function renderPills() {
    const p = headerPills(code.value);
    const undeclared = p.used.filter(u => !p.declared.includes(u));
    const pills = [];
    pills.push('<span translate="no" class="pill  notranslate ' + (p.declared.length ? "ok" : "warn") + '">allow: ' + esc(p.declared.join(", ") || "none") + "</span>");
    pills.push('<span translate="no" class="pill notranslate">used: ' + esc(p.used.join(", ") || "none") + "</span>");
    if (undeclared.length) pills.push('<span translate="no" class="pill bad notranslate">undeclared: ' + esc(undeclared.join(", ")) + "</span>");
    pills.push('<span translate="no" class="pill  notranslate ' + (p.steps ? "ok" : "warn") + '">budget steps: ' + esc(p.steps == null ? "default 500000" : p.steps) + "</span>");
    $("pills").innerHTML = pills.join("");
  }
  function setFile(name, source) {
    currentFile = name;
    code.value = source;
    $("file-name").textContent = name;
    document.querySelectorAll("#presets button").forEach(b => b.classList.toggle("on", b.dataset.file === name));
    errorLine = null;
    renderEditorChrome();
    renderPills();
  }
  api.loadEditorFile = setFile;
  function showTab(name) {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
    ["impact", "diag", "vd", "seal", "wasm"].forEach(id => {
      const el = $("panel-" + id);
      if (el) el.hidden = id !== name;
    });
  }
  function diagCard(d) {
    return '<div class="card"><div class="row"><span translate="no" class="badge  notranslate ' + (d.severity === "error" ? "bad" : "") + '">' + esc(d.severity) + '</span><strong>' + esc(d.code) + '</strong><span class="muted">line ' + esc(d.line ?? "?") + ":" + esc(d.col ?? "?") + '</span></div><div>' + esc(d.message) + '</div><div class="note">fix_hint: ' + esc(d.fix_hint || d.hint || "") + "</div></div>";
  }
  function runCheck() {
    const result = check(code.value, currentFile);
    const bad = result.diagnostics.find(d => d.severity === "error" && d.line);
    errorLine = bad ? bad.line : null;
    renderEditorChrome();
    renderPills();
    showTab("diag");
    const offerFix = !result.ok && currentFile !== PRESET_FIX;
    $("panel-diag").innerHTML =
      '<div class="row"><span translate="no" class="badge  notranslate ' + (result.ok ? "ok" : "bad") + '">' + (result.ok ? "PASS" : "FAIL") + '</span><strong>PROVUM-DIAG-1</strong><span class="muted">' + esc(currentFile) + " · real JS check</span></div>" +
      (result.diagnostics.length ? result.diagnostics.map(diagCard).join("") : '<div class="card">No diagnostics. Capabilities and syntax are accepted.</div>') +
      (offerFix ? '<div class="fix"><button type="button" class="btn primary" id="inline-fix">Apply Preset Fix (demo)</button><div class="note">Preset demo fix: loads the prepared refund_v2.pv example. It is not generated live by a model.</div></div>' : "") +
      '<pre translate="no" class="json notranslate" id="diag-json">' + esc(JSON.stringify(result, null, 2)) + "</pre>";
    const btn = $("inline-fix");
    if (btn) btn.addEventListener("click", applyFix);
    return result;
  }
  function applyFix() {
    const fixed = api.applyPresetFix();
    setFile(fixed.file, fixed.source);
    const result = runCheck();
    const note = document.createElement("div");
    note.className = "card";
    note.innerHTML = "<strong>Apply Preset Fix (demo)</strong><div class=\"note\">Loaded the preset demo file refund_v2.pv and re-ran Check. This is a prepared example, not a live AI rewrite.</div>";
    $("panel-diag").prepend(note);
    return result;
  }
  function fmtMs(n) { return (Math.round(n * 1000) / 1000).toFixed(3) + " ms"; }
  function runVD() {
    showTab("vd");
    const t0 = performance.now();
    const out = verifyDiff(code.value, currentFile);
    const wall = performance.now() - t0;
    const v = out.verify, d = out.diff;
    if (!v || v.format !== "PROVUM-VERIFY-1" || v.total == null) {
      $("panel-vd").innerHTML = '<div class="card"><span translate="no" class="badge bad notranslate">FAIL</span> Verify &amp; Diff could not run on ' + esc(currentFile) + '.</div><pre translate="no" class="json notranslate">' + esc(JSON.stringify(out, null, 2)) + "</pre>";
      return out;
    }
    const rate = Number(v.pass_rate) || 0;
    const samples = (d.samples || []).map(s => "<tr><td>" + esc(s.id) + "</td><td>" + esc(s.change) + "</td><td>" + esc(s.old) + "</td><td>" + esc(s.new) + "</td><td>" + esc(JSON.stringify(s.fields)) + "</td></tr>").join("");
    $("panel-vd").innerHTML =
      '<div class="row"><span translate="no" class="badge  notranslate ' + (v.ok ? "ok" : "bad") + '">' + (v.ok ? "VERIFY PASS" : "VERIFY FAIL") + '</span><span translate="no" class="badge  notranslate ' + (d.ok ? "ok" : "bad") + '">' + (d.ok ? "DIFF OK" : "DIFF FAIL") + '</span><span class="muted">' + esc(currentFile) + " vs " + esc(d.baseline || BASELINE) + " · " + esc(v.total) + " embedded records · " + fmtMs(wall) + " wall</span></div>" +
      '<div class="card"><div class="row"><strong>Pass rate</strong><span>' + esc(v.passed) + " / " + esc(v.total) + " = " + rate.toFixed(2) + '%</span><span class="muted">required ' + (v.required_pass_rate == null ? "none" : ">= " + v.required_pass_rate + "%") + "</span></div><div class=\"bar\"><i style=\"width:" + Math.max(0, Math.min(100, rate)) + '%"></i></div><div class="note">verify ' + fmtMs(v.elapsed_ms) + " · diff " + fmtMs(d.elapsed_ms) + " · max steps used " + esc(v.max_steps_used) + " / " + esc((v.budget && v.budget.steps) || 200000) + "</div></div>" +
      '<div class="kpis">' +
        '<div class="kpi"><b>' + esc(d.unchanged) + '</b><span>Unchanged</span></div>' +
        '<div class="kpi"><b>' + esc(d.stricter) + '</b><span>Stricter</span></div>' +
        '<div class="kpi"><b>' + esc(d.looser) + '</b><span>Looser</span></div>' +
        '<div class="kpi"><b>' + esc(d.to_manual_review) + '</b><span>To Manual Review</span></div>' +
      "</div>" +
      '<div translate="no" class="card hash notranslate"><div>baseline bytecode SHA-256<br>' + esc(d.baseline_sha256 || "") + '</div><div style="margin-top:6px">candidate bytecode SHA-256<br>' + esc(d.candidate_sha256 || "") + "</div>" +
      (d.other_change ? '<div class="note">other_change: ' + esc(d.other_change) + " · errors: " + esc(d.errors) + "</div>" : "") + "</div>" +
      '<div class="card"><strong>Sample changed decisions</strong><table translate="no" class="notranslate"><thead><tr><th>id</th><th>change</th><th>baseline</th><th>candidate</th><th>fields</th></tr></thead><tbody>' + (samples || '<tr><td colspan="5">No changed decisions in the sample.</td></tr>') + "</tbody></table></div>" +
      '<pre translate="no" class="json notranslate">' + esc(JSON.stringify({ verify: v, diff: d }, null, 2)) + "</pre>";
    return out;
  }

  code.addEventListener("input", () => { errorLine = null; currentFile = currentFile; $("file-name").textContent = currentFile + (code.value !== presetSafe(currentFile) ? " · edited" : ""); renderEditorChrome(); renderPills(); });
  function presetSafe(name) { try { return preset(name); } catch (e) { return null; } }
  code.addEventListener("change", renderPills);
  code.addEventListener("scroll", syncScroll);
  $("step-check").addEventListener("click", runCheck);
  $("step-fix").addEventListener("click", applyFix);
  $("step-vd").addEventListener("click", runVD);
  document.querySelectorAll("#presets button").forEach(b => b.addEventListener("click", () => setFile(b.dataset.file, preset(b.dataset.file))));
  document.querySelectorAll("#tabs button").forEach(b => b.addEventListener("click", () => { if (!b.disabled) showTab(b.dataset.tab); }));

  setFile("refund_bad.pv", preset("refund_bad.pv"));
  $("panel-diag").innerHTML = '<div class="card">Press <strong>1. Check</strong> to run the real Provum checker on the editor contents.</div>';
  $("panel-vd").innerHTML = '<div class="card">Press <strong>3. Verify &amp; Diff (1,000)</strong> to replay the embedded refund history against refund_v1.pv.</div>';

  if (typeof location !== "undefined" && /(?:\?|&)autotest=1(?:&|$)/.test(location.search)) {
    const report = { check: runCheck() };
    report.fix = applyFix();
    report.vd = runVD();
    const pre = document.createElement("pre");
    pre.setAttribute("translate", "no");
    pre.className = "notranslate";
    pre.id = "autotest";
    pre.textContent = JSON.stringify(report);
    document.body.appendChild(pre);
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
