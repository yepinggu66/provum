"use strict";
(function (global) {
  const api = global.ProvumPlayground;
  const require = global.__provumRequire;
  const px = require("./px-core");
  const vm = require("./pxvm");
  const H = require("./header.js");
  const V = require("./history.js");
  const PXWasm = require("./pxwasm.js");
  const fs = global.__provumFS;
  const FILES = global.__provumFiles;
  const sha256 = global.__provumSha256;

  const DATASET = "refund_history_1000.jsonl";
  const BASELINE = "refund_v1.pv";
  const SIGN_DOMAIN = "PROVUM-RECEIPT-1\n";

  function textOf(name) {
    const hit = FILES["/playground/" + name] ?? FILES[name];
    if (hit == null) throw new Error("missing embedded file " + name);
    return typeof hit === "string" ? hit : new TextDecoder().decode(hit);
  }
  function bytesOf(value) {
    if (typeof value === "string") return new TextEncoder().encode(value);
    if (value instanceof Uint8Array) return value;
    return new Uint8Array(value);
  }
  function b64encode(bytes) {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }
  function b64decode(text) {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function canonicalJSON(v) {
    if (v === null) return "null";
    const t = typeof v;
    if (t === "boolean") return v ? "true" : "false";
    if (t === "number") {
      if (!Number.isFinite(v)) throw new Error("non-finite number in canonical JSON");
      return Object.is(v, -0) ? "0" : JSON.stringify(v);
    }
    if (t === "string") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canonicalJSON).join(",") + "]";
    if (t === "object") {
      const keys = Object.keys(v).filter(k => v[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return "{" + keys.map(k => JSON.stringify(k) + ":" + canonicalJSON(v[k])).join(",") + "}";
    }
    throw new Error("unsupported type in canonical JSON: " + t);
  }
  function signingBytes(receiptObj) {
    const copy = {};
    for (const k of Object.keys(receiptObj)) if (k !== "signature") copy[k] = receiptObj[k];
    return new TextEncoder().encode(SIGN_DOMAIN + canonicalJSON(copy));
  }
  function subtle() {
    return global.crypto && global.crypto.subtle ? global.crypto.subtle : null;
  }
  async function ed25519Status() {
    const s = subtle();
    if (!s) return { ok: false, note: "WebCrypto is not available in this browser. Seal & Audit needs crypto.subtle with Ed25519." };
    try {
      const kp = await s.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
      if (!kp || !kp.privateKey) throw new Error("no key");
      return { ok: true, note: "WebCrypto Ed25519 and SHA-256 are available in this browser." };
    } catch (e) {
      return { ok: false, note: "This browser does not support WebCrypto Ed25519. Use a current Chrome, Edge, Firefox or Safari to sign and audit receipts." };
    }
  }

  const session = {
    receipt: null,
    pvb: null,
    publicKey: null,
    publicRaw: null,
    fingerprint: null,
    source: null,
    file: null,
  };

  function refuse(code, message, extra) {
    return Object.assign({ ok: false, sealed: false, code, message }, extra || {});
  }

  async function seal(source, fileName, opts) {
    opts = opts || {};
    const file = fileName || "editor.pv";
    const status = await ed25519Status();
    if (!status.ok) return refuse("E_WEBCRYPTO_ED25519", status.note, { webcrypto: status });

    const checked = api.check(source, file);
    if (!checked.ok) {
      return refuse("E_SEAL_CHECK_FAILED", "Check failed; refusing to sign.", { check: checked, webcrypto: status });
    }
    const vd = api.verifyDiff(source, file);
    if (!vd.verify || vd.verify.ok !== true) {
      return refuse("E_SEAL_VERIFY_FAILED", "Verify failed; refusing to sign.", { check: checked, verify: vd.verify, diff: vd.diff, webcrypto: status });
    }
    if (!vd.diff || vd.diff.ok !== true) {
      return refuse("E_SEAL_DIFF_FAILED", "Diff failed; refusing to sign.", { check: checked, verify: vd.verify, diff: vd.diff, webcrypto: status });
    }

    fs.writeFileSync("/playground/" + file, source);
    const header = H.preprocess(source);
    const ruleFn = (header.verify && header.verify.fn) || (header.diff && header.diff.fn) || "decide";
    const harness = header.stripped + "\nprint(" + ruleFn + "(input(\"case\")))\n";
    const pvb = bytesOf(vm.encode(vm.compile(harness)));
    const sourceBytes = new TextEncoder().encode(source);
    const baselineBytes = new TextEncoder().encode(textOf(BASELINE));
    const ds = V.loadDataset("/playground/" + DATASET);

    const kp = await subtle().generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const publicRaw = new Uint8Array(await subtle().exportKey("raw", kp.publicKey));
    const fingerprint = sha256(publicRaw);
    const sealedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const v = vd.verify;
    const d = vd.diff;
    const receipt = {
      format: "PROVUM-RECEIPT-1",
      engine: "js",
      source_file: file.split("/").pop(),
      rule_fn: ruleFn,
      approver: opts.approver || "human",
      approved: true,
      sealed_at: sealedAt,
      capabilities: checked.capabilities.declared,
      budget: { steps: checked.budget.steps },
      hashes: {
        source_sha256: sha256(sourceBytes),
        bytecode_sha256: sha256(pvb),
        baseline_sha256: sha256(baselineBytes),
        dataset_sha256: ds.sha256,
      },
      verify: {
        total: v.total,
        passed: v.passed,
        failed: v.failed,
        pass_rate: v.pass_rate,
        errors: v.errors,
        max_steps_used: v.max_steps_used,
        required_pass_rate: v.required_pass_rate,
        against: v.against,
        expect: v.expect,
      },
      diff: {
        total: d.total,
        unchanged: d.unchanged,
        same: d.same,
        stricter: d.stricter,
        looser: d.looser,
        to_manual_review: d.to_manual_review,
        review: d.review,
        other_change: d.other_change,
        errors: d.errors,
        max_steps_used: d.max_steps_used,
      },
      signature_alg: "ed25519",
      signer_pubkey_sha256: fingerprint,
    };
    const sig = new Uint8Array(await subtle().sign({ name: "Ed25519" }, kp.privateKey, signingBytes(receipt)));
    receipt.signature = b64encode(sig);

    session.receipt = receipt;
    session.pvb = pvb;
    session.publicKey = kp.publicKey;
    session.publicRaw = publicRaw;
    session.fingerprint = fingerprint;
    session.source = source;
    session.file = file;
    fs.writeFileSync("/playground/sealed.pvb", pvb);

    return {
      ok: true,
      sealed: true,
      bytecode_bytes: pvb.length,
      bytecode_sha256: receipt.hashes.bytecode_sha256,
      fingerprint,
      receipt,
      check: checked,
      verify: v,
      diff: d,
      webcrypto: status,
      gates: { check: true, verify: true, diff: true },
    };
  }

  function auditFail(code, message, checks) {
    return { format: "PROVUM-AUDIT-1", ok: false, code, message, checks: checks || {}, diagnostics: [{ code, severity: "error", message }] };
  }

  async function audit(receipt, pvb) {
    const checks = { signature: false, pubkey_fingerprint: false, bytecode_hash: false, dataset_hash: null, baseline_hash: null, verify_replay: null, diff_replay: null };
    const status = await ed25519Status();
    if (!status.ok) return auditFail("E_WEBCRYPTO_ED25519", status.note, checks);
    if (!receipt || receipt.format !== "PROVUM-RECEIPT-1") return auditFail("E_AUDIT_RECEIPT", "receipt format must be PROVUM-RECEIPT-1", checks);
    if (!session.publicKey) return auditFail("E_AUDIT_RECEIPT", "no in-browser signing key; run Approve & Seal first", checks);

    if (typeof receipt.signature !== "string" || !receipt.signature.length) {
      return auditFail("E_AUDIT_BAD_SIGNATURE", "receipt has no signature", checks);
    }
    let sigBuf;
    try { sigBuf = b64decode(receipt.signature); }
    catch (e) { return auditFail("E_AUDIT_BAD_SIGNATURE", "receipt signature is not valid base64", checks); }
    if (sigBuf.length !== 64 || b64encode(sigBuf) !== receipt.signature.trim()) {
      return auditFail("E_AUDIT_BAD_SIGNATURE", "receipt signature is not valid 64-byte base64 Ed25519", checks);
    }
    let sigOk = false;
    try { sigOk = await subtle().verify({ name: "Ed25519" }, session.publicKey, sigBuf, signingBytes(receipt)); }
    catch (e) { sigOk = false; }
    if (!sigOk) return auditFail("E_AUDIT_BAD_SIGNATURE", "Ed25519 signature verification failed (receipt was tampered with)", checks);
    checks.signature = true;

    const fp = sha256(session.publicRaw);
    if (receipt.signer_pubkey_sha256 && receipt.signer_pubkey_sha256 !== fp) {
      return auditFail("E_AUDIT_BAD_SIGNATURE", "public key fingerprint does not match receipt signer_pubkey_sha256", checks);
    }
    checks.pubkey_fingerprint = true;

    const pvbBytes = bytesOf(pvb);
    const actualPvbSha = sha256(pvbBytes);
    const hashes = receipt.hashes || {};
    if (actualPvbSha !== hashes.bytecode_sha256) {
      return auditFail("E_AUDIT_HASH_MISMATCH", "bytecode SHA-256 mismatch: expected " + hashes.bytecode_sha256 + ", got " + actualPvbSha, checks);
    }
    checks.bytecode_hash = true;

    fs.writeFileSync("/playground/audit.pvb", pvbBytes);
    const limit = (receipt.budget && Number.isInteger(receipt.budget.steps)) ? receipt.budget.steps : 500000;
    let pvbRule;
    try { pvbRule = V.loadRule("/playground/audit.pvb", { limit }); }
    catch (e) { return auditFail(e.code || "E_BYTECODE", e.message, checks); }

    let ds;
    try { ds = V.loadDataset("/playground/" + DATASET); }
    catch (e) { return auditFail(e.code || "E_DATASET", e.message, checks); }
    if (ds.sha256 !== hashes.dataset_sha256) {
      checks.dataset_hash = false;
      return auditFail("E_AUDIT_HASH_MISMATCH", "dataset SHA-256 mismatch: expected " + hashes.dataset_sha256 + ", got " + ds.sha256, checks);
    }
    checks.dataset_hash = true;

    if (receipt.verify) {
      const rv = receipt.verify;
      const replay = V.runVerify(pvbRule, ds, { against: rv.against, expect: rv.expect, require: rv.required_pass_rate }, null);
      const fields = ["total", "passed", "failed", "pass_rate", "errors", "max_steps_used"];
      const diffs = [];
      for (const f of fields) if (replay[f] !== rv[f]) diffs.push(f + " (receipt=" + rv[f] + ", replay=" + replay[f] + ")");
      if (diffs.length) {
        checks.verify_replay = false;
        return auditFail("E_AUDIT_REPLAY_MISMATCH", "verify replay diverged from signed receipt: " + diffs.join(", "), checks);
      }
      checks.verify_replay = true;
    }

    if (receipt.diff) {
      const baseRaw = new TextEncoder().encode(textOf(BASELINE));
      const actualBaseSha = sha256(baseRaw);
      if (actualBaseSha !== hashes.baseline_sha256) {
        checks.baseline_hash = false;
        return auditFail("E_AUDIT_HASH_MISMATCH", "baseline SHA-256 mismatch: expected " + hashes.baseline_sha256 + ", got " + actualBaseSha, checks);
      }
      checks.baseline_hash = true;
      let baseRule;
      try { baseRule = V.loadRule("/playground/" + BASELINE, { fn: receipt.rule_fn || "decide", limit }); }
      catch (e) { return auditFail(e.code || "E_BASELINE", e.message, checks); }
      const rd = receipt.diff;
      const replay = V.runDiff(pvbRule, baseRule, ds, null);
      const fields = ["total", "unchanged", "stricter", "looser", "to_manual_review", "other_change", "errors", "max_steps_used"];
      const diffs = [];
      for (const f of fields) if (replay[f] !== rd[f]) diffs.push(f + " (receipt=" + rd[f] + ", replay=" + replay[f] + ")");
      if (diffs.length) {
        checks.diff_replay = false;
        return auditFail("E_AUDIT_REPLAY_MISMATCH", "diff replay diverged from signed receipt: " + diffs.join(", "), checks);
      }
      checks.diff_replay = true;
    }

    return {
      format: "PROVUM-AUDIT-1",
      ok: true,
      code: "AUDIT PASS",
      engine: "browser-webcrypto",
      signer_pubkey_sha256: fp,
      bytecode_bytes: pvbBytes.length,
      hashes,
      checks,
      verify: receipt.verify,
      diff: receipt.diff,
      diagnostics: [],
    };
  }

  function cloneReceipt(receipt) {
    return JSON.parse(JSON.stringify(receipt));
  }

  async function auditCurrent() {
    if (!session.receipt || !session.pvb) return auditFail("E_AUDIT_RECEIPT", "nothing sealed yet; run Approve & Seal first");
    return audit(session.receipt, session.pvb);
  }
  async function testModifiedReceipt() {
    if (!session.receipt || !session.pvb) return auditFail("E_AUDIT_RECEIPT", "nothing sealed yet; run Approve & Seal first");
    const copy = cloneReceipt(session.receipt);
    copy.verify = Object.assign({}, copy.verify, { passed: (copy.verify.passed || 0) + 1 });
    const result = await audit(copy, session.pvb);
    result.test = "Test Modified Receipt";
    result.altered = { field: "verify.passed", from: session.receipt.verify.passed, to: copy.verify.passed };
    return result;
  }
  async function testModifiedBytecode() {
    if (!session.receipt || !session.pvb) return auditFail("E_AUDIT_RECEIPT", "nothing sealed yet; run Approve & Seal first");
    const copy = new Uint8Array(session.pvb);
    copy[0] = copy[0] ^ 0xff;
    const result = await audit(session.receipt, copy);
    result.test = "Test Modified Bytecode";
    result.altered = { byte_index: 0 };
    return result;
  }
  async function restoreValidReceipt() {
    return auditCurrent();
  }

  async function compileAndRunWasm(inputs, kernelSource) {
    const backend = textOf("wasm.px");
    const source = kernelSource || textOf("curve.px");
    const compiled = PXWasm(px, vm, backend, source);
    const bytes = compiled.bytes;
    const module = new WebAssembly.Module(bytes);
    const imports = WebAssembly.Module.imports(module);
    const instance = await WebAssembly.instantiate(bytes, {});
    const kernel = instance.instance.exports.kernel;
    const values = (inputs && inputs.length ? inputs : [-10, 0, 10]).map(x => Number(x));
    const outputs = values.map(x => kernel(x));
    return {
      ok: true,
      label: "Scalar Kernel Subset (single numeric argument, zero host imports — not full business rules)",
      bytes: bytes.length,
      sha256: sha256(bytes),
      imports: imports.length,
      inputs: values,
      outputs,
      argument: compiled.argument,
      result: compiled.result,
      source,
    };
  }

  api.ed25519Status = ed25519Status;
  api.seal = seal;
  api.audit = audit;
  api.auditCurrent = auditCurrent;
  api.testModifiedReceipt = testModifiedReceipt;
  api.testModifiedBytecode = testModifiedBytecode;
  api.restoreValidReceipt = restoreValidReceipt;
  api.compileAndRunWasm = compileAndRunWasm;
  api.sealSession = session;
  api.canonicalJSON = canonicalJSON;

  if (typeof document === "undefined" || !document.getElementById("panel-seal")) return;

  const $ = (id) => document.getElementById(id);
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function showTab(name) {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === name));
    if ($("panel-impact")) $("panel-impact").hidden = name !== "impact";
    $("panel-diag").hidden = name !== "diag";
    $("panel-vd").hidden = name !== "vd";
    $("panel-seal").hidden = name !== "seal";
    $("panel-wasm").hidden = name !== "wasm";
  }
  function editor() {
    return { source: $("code").value, file: ($("file-name").textContent || "editor.pv").replace(/\s+·\s+edited$/, "") };
  }

  function sealShell(inner) {
    $("panel-seal").innerHTML =
      '<div class="row"><button type="button" class="btn primary" id="btn-seal">Approve &amp; Seal</button>' +
      '<button type="button" class="btn" id="btn-audit">Audit Receipt</button>' +
      '<button type="button" class="btn" id="btn-bad-receipt">Test Modified Receipt</button>' +
      '<button type="button" class="btn" id="btn-bad-pvb">Test Modified Bytecode</button>' +
      '<button type="button" class="btn" id="btn-restore">Restore Valid Receipt</button></div>' +
      '<p class="note">Verification tests change only an in-memory copy. Test Modified Receipt alters verify.passed. Test Modified Bytecode flips 1 byte of the sealed .pvb.</p>' +
      '<div id="seal-status" class="note"></div>' +
      '<div id="seal-result">' + (inner || '<div class="card">Approve &amp; Seal runs Check, Verify and Diff, then signs a PROVUM-RECEIPT-1 receipt with an in-browser Ed25519 key.</div>') + "</div>";
    $("btn-seal").addEventListener("click", () => runSeal());
    $("btn-audit").addEventListener("click", () => runAudit());
    $("btn-bad-receipt").addEventListener("click", () => runTamper("receipt"));
    $("btn-bad-pvb").addEventListener("click", () => runTamper("bytecode"));
    $("btn-restore").addEventListener("click", () => runRestore());
  }

  function renderSealResult(result) {
    if (!result.ok) {
      const diags = (result.check && result.check.diagnostics) || result.diagnostics || [];
      $("seal-result").innerHTML =
        '<div class="card"><span translate="no" class="badge bad notranslate">REFUSED</span> <strong>' + esc(result.code || "FAIL") + "</strong><div>" + esc(result.message || "") + "</div></div>" +
        (diags.length ? '<pre translate="no" class="json notranslate">' + esc(JSON.stringify(diags, null, 2)) + "</pre>" : "");
      return;
    }
    const r = result.receipt;
    $("seal-result").innerHTML =
      '<div class="card"><span translate="no" class="badge ok notranslate">SEALED</span> <strong>PROVUM-RECEIPT-1</strong> · Ed25519 · ' + esc(result.bytecode_bytes) + " byte .pvb" +
      '<div translate="no" class="hash notranslate">public key fingerprint<br>' + esc(result.fingerprint) + "</div>" +
      '<div translate="no" class="hash notranslate">bytecode SHA-256<br>' + esc(result.bytecode_sha256) + "</div>" +
      '<div class="note">Gates: Check PASS · Verify PASS · Diff OK. Signed payload is PROVUM-RECEIPT-1 plus canonical JSON.</div></div>' +
      '<pre translate="no" class="json notranslate" id="receipt-json">' + esc(JSON.stringify(r, null, 2)) + "</pre>";
  }

  function renderAudit(result, title) {
    const pass = result.ok;
    const label = pass ? "AUDIT PASS" : ("FAIL: " + (result.code || "E_AUDIT"));
    $("seal-result").innerHTML =
      '<div class="card"><span translate="no" class="badge  notranslate ' + (pass ? "ok" : "bad") + '">' + esc(label) + "</span> <strong>" + esc(title || "Audit Receipt") + "</strong>" +
      "<div>" + esc(result.message || (pass ? "Signature, bytecode hash, dataset hash and 1,000-record replay all match." : "")) + "</div>" +
      (result.altered ? '<div class="note">Verification test alteration: ' + esc(JSON.stringify(result.altered)) + "</div>" : "") +
      "</div>" +
      '<pre translate="no" class="json notranslate">' + esc(JSON.stringify(result, null, 2)) + "</pre>";
  }

  async function runSeal() {
    showTab("seal");
    const ed = editor();
    const result = await seal(ed.source, ed.file);
    if (!$("btn-seal")) sealShell();
    const st = await ed25519Status();
    if ($("seal-status")) $("seal-status").textContent = st.note;
    renderSealResult(result);
    return result;
  }
  async function runAudit() {
    showTab("seal");
    if (!$("btn-audit")) sealShell();
    const result = await auditCurrent();
    renderAudit(result, "Audit Receipt");
    return result;
  }
  async function runTamper(kind) {
    showTab("seal");
    if (!$("btn-audit")) sealShell();
    const result = kind === "receipt" ? await testModifiedReceipt() : await testModifiedBytecode();
    renderAudit(result, kind === "receipt" ? "Test Modified Receipt" : "Test Modified Bytecode");
    return result;
  }
  async function runRestore() {
    showTab("seal");
    if (!$("btn-audit")) sealShell();
    const result = await restoreValidReceipt();
    renderAudit(result, "Restore Valid Receipt");
    return result;
  }

  function renderWasmHome() {
    $("panel-wasm").innerHTML =
      '<div class="card"><strong>Self-hosting</strong>' +
      "<div>523-line <span translate=\"no\" class=\"hash notranslate\">native/boot/compiler.px</span></div>" +
      "<div>3-generation identical bytecode: 60,032 bytes</div>" +
      '<div translate="no" class="hash notranslate">SHA-256 f3874d0abba3db62afbef67ba8f635584b2d8e74b9752db7db39ae4b31aff992</div>' +
      "<div>127 cross-engine parity tests</div>" +
      "<div>Zero third-party dependencies</div></div>" +
      '<div class="card"><strong>Scalar Kernel Subset (single numeric argument, zero host imports — not full business rules)</strong>' +
      '<div class="note">Compiles the embedded scalar kernel with the real Provum JS Wasm emitter.</div>' +
      '<label class="note" for="wasm-inputs">Numeric inputs</label> ' +
      '<input translate="no" class="notranslate" id="wasm-inputs" value="-10, 0, 10" spellcheck="false">' +
      ' <button type="button" class="btn primary" id="btn-wasm">Compile &amp; Run Wasm</button>' +
      '<div id="wasm-result"></div></div>';
    $("btn-wasm").addEventListener("click", () => runWasm());
  }

  async function runWasm() {
    showTab("wasm");
    if (!$("btn-wasm")) renderWasmHome();
    const raw = ($("wasm-inputs") && $("wasm-inputs").value) || "-10, 0, 10";
    const inputs = raw.split(/[,\s]+/).filter(Boolean).map(Number);
    try {
      const out = await compileAndRunWasm(inputs);
      $("wasm-result").innerHTML =
        '<div class="row" style="margin-top:8px"><span translate="no" class="badge ok notranslate">WASM OK</span><span>' + esc(out.bytes) + " bytes · imports " + esc(out.imports) + "</span></div>" +
        '<div translate="no" class="hash notranslate">SHA-256 ' + esc(out.sha256) + "</div>" +
        "<table translate=\"no\" class=\"notranslate\"><thead><tr><th>input</th><th>kernel(x)</th></tr></thead><tbody>" +
        out.inputs.map((x, i) => "<tr><td>" + esc(x) + "</td><td>" + esc(out.outputs[i]) + "</td></tr>").join("") +
        "</tbody></table>";
      return out;
    } catch (e) {
      $("wasm-result").innerHTML = '<div class="card"><span translate="no" class="badge bad notranslate">FAIL</span> ' + esc(e.message) + "</div>";
      throw e;
    }
  }

  sealShell();
  renderWasmHome();
  ed25519Status().then(st => { if ($("seal-status")) $("seal-status").textContent = st.note; });

  $("step-seal").addEventListener("click", () => runSeal());
  $("step-wasm").addEventListener("click", () => runWasm());
  document.querySelectorAll("#tabs button").forEach(b => b.addEventListener("click", () => {
    if (b.disabled) return;
    showTab(b.dataset.tab);
  }));
})(typeof globalThis !== "undefined" ? globalThis : this);
