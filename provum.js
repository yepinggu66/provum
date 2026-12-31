#!/usr/bin/env node
"use strict";
// Provum CLI (JS engine).
//   provum check|run FILE [--input grants.json] [--diag json]
//   provum verify FILE.pv [--dataset|--history data.jsonl] [--input grants.json] [--diag json]
//   provum diff   FILE.pv [--baseline old.pv|old.pvb] [--dataset|--history data.jsonl] [--input grants.json] [--diag json]
//   provum keygen [--out prefix] [--priv file.pem] [--pub file.pem] [--force] [--diag json]
//   provum seal   FILE.pv [--key priv.pem] [--out out.pvb] [--receipt out.receipt.json] [--dataset|--history data.jsonl] [--baseline old.pv|old.pvb] [--input grants.json] [--approve] [--approver name] [--diag json]
//   provum audit  RECEIPT.json --pub pub.pem [--pvb file.pvb] [--dataset|--history data.jsonl] [--baseline old.pv|old.pvb] [--input grants.json] [--diag json]
const fs = require("node:fs"), path = require("node:path");
const px = require("./px-core");
const vm = require("./pxvm");
const H = require("./header.js");
const V = require("./history.js");
const S = require("./seal.js");

const VERSION = "2.0.0-day3";
const HELP = "Provum " + VERSION + " (JS engine) — the deterministic, verifiable, signable language for AI-generated logic\n" +
"provum check  FILE.pv [--diag json]\n" +
"provum run    FILE.pv [--input grants.json] [--diag json]\n" +
"provum verify FILE.pv [--dataset data.jsonl] [--input grants.json] [--diag json]\n" +
"provum diff   FILE.pv [--baseline old.pv|old.pvb] [--dataset data.jsonl] [--input grants.json] [--diag json]\n" +
"provum keygen [--out prefix] [--priv priv.pem] [--pub pub.pem] [--force] [--diag json]\n" +
"provum seal   FILE.pv [--key priv.pem] [--out out.pvb] [--receipt out.receipt.json] [--history data.jsonl] [--baseline old.pv|old.pvb] [--approve] [--approver name] [--diag json]\n" +
"provum audit  RECEIPT.json --pub pub.pem [--pvb file.pvb] [--history data.jsonl] [--baseline old.pv|old.pvb] [--diag json]\n" +
"provum --version | --help\n" +
"Exit codes: 0 ok, 1 diagnostics contain errors or verification/audit failed, 2 usage error.";

function usage(msg) {
  if (msg) console.error("provum: " + msg);
  console.error(HELP);
  process.exit(2);
}

function parseArgs(argv) {
  const o = {
    mode: null, file: null, input: null, diag: null, dataset: null, baseline: null,
    key: null, pub: null, priv: null, out: null, receipt: null, pvb: null,
    approve: false, approver: null, force: false,
  };
  const rest = [];
  const value = (i, name) => { if (i + 1 >= argv.length) usage(name + " needs a value"); return argv[i + 1]; };
  const takeOpt = (a, i, name, field) => {
    if (a === name) { o[field] = value(i, name); return 1; }
    if (a.startsWith(name + "=")) { o[field] = a.slice(name.length + 1); return 0; }
    return -1;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--diag") { o.diag = value(i, "--diag"); i++; if (o.diag !== "json") usage("--diag only supports: json"); }
    else if (a.startsWith("--diag=")) { o.diag = a.slice(7); if (o.diag !== "json") usage("--diag only supports: json"); }
    else if (a === "--approve") o.approve = true;
    else if (a === "--force") o.force = true;
    else {
      let matched = false;
      for (const [flag, field] of [
        ["--input", "input"], ["--dataset", "dataset"], ["--history", "dataset"],
        ["--baseline", "baseline"], ["--key", "key"], ["--pub", "pub"], ["--priv", "priv"],
        ["--out", "out"], ["--receipt", "receipt"], ["--pvb", "pvb"], ["--approver", "approver"],
      ]) {
        const step = takeOpt(a, i, flag, field);
        if (step >= 0) { i += step; matched = true; break; }
      }
      if (!matched) rest.push(a);
    }
  }
  if (rest.length === 1 && (rest[0] === "--help" || rest[0] === "-h")) { console.log(HELP); process.exit(0); }
  if (rest.length === 1 && rest[0] === "--version") { console.log(VERSION); process.exit(0); }
  if (rest.length === 1 && rest[0] === "keygen") { o.mode = "keygen"; return o; }
  if (rest.length !== 2 || !["check", "run", "verify", "diff", "seal", "audit"].includes(rest[0])) {
    usage("expected: provum check|run|verify|diff|seal|audit FILE (or provum keygen)");
  }
  o.mode = rest[0]; o.file = rest[1];
  if (o.input && o.mode === "check") usage("--input is not valid with check");
  if (o.dataset && !["verify", "diff", "seal", "audit"].includes(o.mode)) usage("--dataset/--history is only valid with verify, diff, seal, or audit");
  if (o.baseline && !["diff", "seal", "audit"].includes(o.mode)) usage("--baseline is only valid with diff, seal, or audit");
  if (o.mode === "seal" && o.approve && !o.key) usage("--approve requires --key <private.pem>");
  if (o.mode === "audit" && !o.pub) usage("audit requires --pub <public.pem>");
  return o;
}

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

function readGrants(file) {
  let grants;
  try { grants = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (e) { usage("cannot read grants JSON " + file); }
  if (!grants || typeof grants !== "object" || Array.isArray(grants)) usage("grants must be a JSON object");
  return grants;
}

function failReport(o, err) {
  const d = H.diag(err.code || "E_RUNTIME", "error", err.extra && err.extra.line || null, err.extra && err.extra.col || null, err.message, err.hint || "fix the reported problem");
  if (o.diag === "json") {
    const fmt = o.mode === "diff" ? "PROVUM-DIFF-1" : o.mode === "verify" ? "PROVUM-VERIFY-1" : o.mode === "seal" ? "PROVUM-SEAL-1" : o.mode === "audit" ? "PROVUM-AUDIT-1" : "PROVUM-KEYGEN-1";
    console.log(JSON.stringify({ format: fmt, ok: false, mode: o.mode, engine: "js", file: o.file, diagnostics: [d] }, null, 2));
  } else {
    console.error((o.file || "provum") + ":" + (d.line ?? "?") + ":" + (d.col ?? "?") + " error " + d.code + ": " + d.message + "\n  hint: " + d.hint);
  }
  process.exit(1);
}

function keygenMode(o) {
  let res;
  try { res = S.generateKeypair(o); }
  catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }
  if (o.diag === "json") {
    console.log(JSON.stringify({ format: "PROVUM-KEYGEN-1", ok: true, engine: "js", ...res }, null, 2));
  } else {
    console.log("Provum keygen | Ed25519 keypair generated");
    console.log("private key: " + res.private_key + " (keep secret, mode 0600)");
    console.log("public key:  " + res.public_key);
    console.log("pubkey sha256: " + res.pubkey_sha256);
  }
  process.exit(0);
}

function sealMode(o) {
  const grants = o.input ? readGrants(o.input) : null;
  let res;
  try { res = S.runSeal({ ...o, grants }); }
  catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }

  if (o.diag === "json") {
    console.log(JSON.stringify({ format: "PROVUM-SEAL-1", engine: "js", ...res }, null, 2));
  } else {
    for (const d of (res.diagnostics || [])) {
      console.error(o.file + ":" + (d.line ?? "?") + ":" + (d.col ?? "?") + " " + d.severity + " " + d.code + ": " + d.message + "\n  hint: " + d.hint);
    }
    if (!res.ok) {
      console.log("Provum seal | REFUSED (" + res.code + ")");
    } else if (!res.sealed) {
      console.log("Provum seal preview | " + o.file + " (NOT SEALED — approval required)");
      console.log("bytecode sha256: " + res.hashes.bytecode_sha256);
      if (res.verify) console.log("verify: " + res.verify.passed + " / " + res.verify.total + " (" + res.verify.pass_rate.toFixed(2) + "%) | max steps " + res.verify.max_steps_used + " / " + res.budget.steps);
      if (res.diff) console.log("diff: unchanged " + res.diff.unchanged + " | stricter " + res.diff.stricter + " | looser " + res.diff.looser + " | to_manual_review " + res.diff.to_manual_review + " | other_change " + res.diff.other_change);
      console.log("Approval required: re-run with --approve --key <private.pem> to write .pvb and signed receipt.");
    } else {
      console.log("Provum seal | SEALED & SIGNED (Ed25519)");
      console.log("bytecode: " + res.out_pvb + " (" + res.bytecode_bytes + " bytes, sha256 " + res.receipt.hashes.bytecode_sha256 + ")");
      console.log("receipt:  " + res.out_receipt + " (format " + res.receipt.format + ")");
      console.log("approver: " + res.receipt.approver + " | pubkey sha256: " + res.receipt.signer_pubkey_sha256);
      if (res.receipt.verify) console.log("verify:   " + res.receipt.verify.passed + " / " + res.receipt.verify.total + " (" + res.receipt.verify.pass_rate.toFixed(2) + "%)");
      if (res.receipt.diff) console.log("diff:     unchanged " + res.receipt.diff.unchanged + " | stricter " + res.receipt.diff.stricter + " | looser " + res.receipt.diff.looser + " | to_manual_review " + res.receipt.diff.to_manual_review + " | other_change " + res.receipt.diff.other_change);
    }
  }
  process.exit(res.ok ? 0 : 1);
}

function auditMode(o) {
  const grants = o.input ? readGrants(o.input) : null;
  let res;
  try { res = S.runAudit({ ...o, grants }); }
  catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }

  if (o.diag === "json") {
    console.log(JSON.stringify(res, null, 2));
  } else {
    for (const d of (res.diagnostics || [])) {
      console.error(o.file + " " + d.severity + " " + d.code + ": " + d.message + "\n  hint: " + d.hint);
    }
    if (res.ok) {
      console.log("Provum audit | PASS | " + o.file);
      console.log("approver: " + res.approver + " | sealed_at: " + res.sealed_at + " | sealed_by: " + res.sealed_by_engine);
      console.log("signature: VALID (Ed25519, pubkey sha256 " + res.signer_pubkey_sha256 + ")");
      console.log("bytecode:  MATCH (" + res.hashes.bytecode_sha256 + ")");
      if (res.checks.dataset_hash) console.log("dataset:   MATCH (" + res.hashes.dataset_sha256 + ")");
      if (res.checks.verify_replay) console.log("verify:    REPLAY MATCH (" + res.verify.passed + " / " + res.verify.total + ", " + res.verify.pass_rate.toFixed(2) + "%)");
      if (res.checks.diff_replay) console.log("diff:      REPLAY MATCH (unchanged " + res.diff.unchanged + ", stricter " + res.diff.stricter + ", looser " + res.diff.looser + ", to_manual_review " + res.diff.to_manual_review + ")");
    } else {
      console.log("Provum audit | FAIL | " + o.file);
    }
  }
  process.exit(res.ok ? 0 : 1);
}

function historyMode(o) {
  const baseDir = path.dirname(path.resolve(o.file));
  let rule;
  try { rule = V.loadRule(o.file); } catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }
  const header = rule.header;
  const spec = o.mode === "verify" ? header.verify : header.diff;
  if (o.mode === "verify" && !spec && !o.dataset) failReport(o, new V.ProvumError("E_VERIFY_MISSING", o.file + " has no verify statement and no --dataset was given", 'add: verify decide over "history.jsonl" against "decision"   or pass --dataset history.jsonl'));
  const fn = (spec && spec.fn) || "decide";
  if (fn !== "decide") {
    try { rule = V.loadRule(o.file, { fn }); } catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }
  }
  const dsPath = o.dataset || (spec && spec.dataset) || (header.verify && header.verify.dataset) || (header.diff && header.diff.dataset);
  if (!dsPath) failReport(o, new V.ProvumError("E_DATASET", "no historical dataset given", 'pass --dataset history.jsonl, or write: ' + o.mode + ' ' + fn + ' over "history.jsonl"'));
  const dsFile = V.resolvePath(dsPath, baseDir);
  let ds;
  try { ds = V.loadDataset(dsFile); } catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }
  const grants = o.input ? readGrants(o.input) : null;

  if (o.mode === "verify") {
    const vs = spec || { against: null, expect: null, require: null };
    const res = V.runVerify(rule, ds, vs, grants);
    const diags = (rule.warnings || []).slice();
    if (!res.ok) {
      const msg = res.errors ? "verification hit " + res.errors + " execution or data errors" : "pass rate " + res.pass_rate + "% is below the required " + res.required_pass_rate + "%";
      diags.push(H.diag("E_VERIFY_FAILED", "error", vs.line ?? null, vs.col ?? null, msg, "inspect the sample failures, then fix the rule or revisit the requirement"));
    }
    if (o.diag === "json") {
      console.log(JSON.stringify({
        format: "PROVUM-VERIFY-1", ok: res.ok, mode: "verify", engine: "js", file: o.file, function: fn,
        dataset: dsPath, dataset_sha256: ds.sha256, bytecode_sha256: rule.bytecodeSha256,
        against: res.against, expect: res.expect,
        total: res.total, passed: res.passed, failed: res.failed, pass_rate: res.pass_rate, errors: res.errors,
        max_steps_used: res.max_steps_used, required_pass_rate: res.required_pass_rate, elapsed_ms: res.elapsed_ms,
        samples: res.samples, diagnostics: diags,
        capabilities: { declared: rule.declared, used: rule.caps.used, header: rule.hasHeader },
        budget: { steps: rule.limit, mem: header.budget.mem },
      }, null, 2));
    } else {
      for (const d of diags) console.error(o.file + ":" + (d.line ?? "?") + ":" + (d.col ?? "?") + " " + d.severity + " " + d.code + ": " + d.message + "\n  hint: " + d.hint);
      console.log("Provum verify | " + o.file + " | fn " + fn);
      console.log("dataset: " + dsPath + " (" + res.total + " records)");
      console.log("passed: " + res.passed + " / " + res.total + " (" + res.pass_rate.toFixed(2) + "%)" + (res.against ? " | against field \"" + res.against + "\"" : " | expect \"" + res.expect + "\""));
      console.log("failed: " + res.failed + " | errors: " + res.errors + " | max steps used: " + res.max_steps_used + " / " + rule.limit);
      if (res.required_pass_rate !== null) console.log("required pass rate: >= " + res.required_pass_rate + "%");
      for (const s of res.samples) console.log("  - " + s.id + ": " + s.code + " " + s.reason);
      console.log("result: " + (res.ok ? "PASS" : "FAIL") + " | " + res.elapsed_ms.toFixed(3) + " ms");
    }
    process.exit(res.ok ? 0 : 1);
  }

  // diff
  const basePath = o.baseline || (spec && spec.baseline);
  if (!basePath) failReport(o, new V.ProvumError("E_BASELINE", "no baseline given", 'pass --baseline refund_v1.pv, or write: diff ' + fn + ' baseline "refund_v1.pv"'));
  const baseFile = o.baseline ? (fs.existsSync(o.baseline) ? o.baseline : V.resolvePath(o.baseline, baseDir)) : V.resolvePath(basePath, baseDir);
  let base;
  try { base = V.loadRule(baseFile, { fn, limit: rule.limit }); } catch (e) { if (e instanceof V.ProvumError) failReport(o, e); throw e; }
  const res = V.runDiff(rule, base, ds, grants);
  const diags = (rule.warnings || []).slice();
  if (!res.ok) diags.push(H.diag("E_DIFF_FAILED", "error", null, null, "diff hit " + res.errors + " execution errors", "inspect the error samples; every record must run within the step budget in both versions"));
  if (o.diag === "json") {
    console.log(JSON.stringify({
      format: "PROVUM-DIFF-1", ok: res.ok, mode: "diff", engine: "js", file: o.file, function: fn,
      baseline: basePath, dataset: dsPath, dataset_sha256: ds.sha256,
      baseline_sha256: base.bytecodeSha256, candidate_sha256: rule.bytecodeSha256,
      total: res.total, unchanged: res.unchanged, stricter: res.stricter, looser: res.looser,
      to_manual_review: res.to_manual_review, other_change: res.other_change, same: res.same, review: res.review,
      errors: res.errors, max_steps_used: res.max_steps_used, elapsed_ms: res.elapsed_ms,
      samples: res.samples, error_samples: res.error_samples, diagnostics: diags,
      budget: { steps: rule.limit, mem: header.budget.mem },
    }, null, 2));
  } else {
    for (const d of diags) console.error(o.file + " error " + d.code + ": " + d.message + "\n  hint: " + d.hint);
    console.log("Provum diff | " + o.file + " vs baseline " + basePath + " | fn " + fn);
    console.log("dataset: " + dsPath + " (" + res.total + " records)");
    console.log("unchanged: " + res.unchanged + " | stricter: " + res.stricter + " | looser: " + res.looser + " | to_manual_review: " + res.to_manual_review + " | other_change: " + res.other_change + " | errors: " + res.errors);
    console.log("baseline bytecode sha256:  " + base.bytecodeSha256);
    console.log("candidate bytecode sha256: " + rule.bytecodeSha256);
    for (const s of res.samples) console.log("  - " + s.id + " [" + s.change + "] \"" + s.old + "\" -> \"" + s.new + "\" " + JSON.stringify(s.fields));
    for (const s of res.error_samples) console.log("  ! " + s.id + " " + s.side + " " + s.code + " " + s.reason);
    console.log("result: " + (res.ok ? "OK" : "FAIL") + " | " + res.elapsed_ms.toFixed(3) + " ms");
  }
  process.exit(res.ok ? 0 : 1);
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.mode === "keygen") return keygenMode(o);
  if (o.mode === "audit") return auditMode(o);
  if (!/\.(pv|provum|px)$/i.test(o.file)) usage("source must be .pv, .provum or .px");
  if (o.mode === "seal") return sealMode(o);
  if (o.mode === "verify" || o.mode === "diff") return historyMode(o);
  let raw;
  try { raw = fs.readFileSync(o.file); } catch (e) { usage("cannot read " + o.file); }
  if (raw.length > 524288) usage("source file too large");
  let src;
  try { src = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch (e) { usage("source must be UTF-8"); }

  const header = H.preprocess(src);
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

  let result = null;
  if (o.mode === "run" && compiled && !diags.some(d => d.severity === "error")) {
    let grants;
    if (o.input) {
      grants = readGrants(o.input);
      if (header.hasHeader) {
        const narrowed = {};
        for (const k of caps.declared) if (Object.hasOwn(grants, k)) narrowed[k] = grants[k];
        grants = narrowed;
      }
    }
    try {
      const opt = { steps: limit };
      if (grants) opt.grants = grants;
      result = vm.execute(compiled, opt);
    } catch (e) {
      if (!(e instanceof px.PXError)) throw e;
      const code = classify(e.message);
      const at = e.at || {};
      const extra = { engine_message: e.message };
      if (code === "E_BUDGET_STEPS") { extra.steps_limit = limit; extra.budget_source = header.budget.steps !== null ? "header" : "default"; }
      if (code === "E_CAP_DENIED") { const m = /未授权输入 (.*)$/.exec(e.message); if (m) extra.symbol = m[1]; }
      diags.push(H.diag(code, "error", at.line ?? null, at.col ?? null, englishMessage(code, e.message), hintFor(code, limit), extra));
    }
  }

  const ok = !diags.some(d => d.severity === "error");
  if (o.diag === "json") {
    const out = {
      format: "PROVUM-DIAG-1",
      ok,
      mode: o.mode,
      engine: "js",
      file: o.file,
      diagnostics: diags,
      capabilities: { declared: caps.declared, used: caps.used, header: header.hasHeader },
      budget: { steps: limit, mem: header.budget.mem },
    };
    if (header.verify) out.verify = header.verify;
    if (header.diff) out.diff = header.diff;
    if (result) { out.output = result.output; out.steps_used = result.steps; }
    console.log(JSON.stringify(out, null, 2));
  } else {
    for (const d of diags) console.error(o.file + ":" + (d.line ?? "?") + ":" + (d.col ?? "?") + " " + d.severity + " " + d.code + ": " + d.message + "\n  hint: " + d.hint);
    if (ok && o.mode === "check") {
      const bytes = vm.encode(compiled);
      console.log("Provum OK | " + caps.declared.length + " declared | " + caps.used.length + " inputs used | budget steps " + limit + " | " + bytes.length + " bytes");
    }
    if (ok && result) for (const s of result.output) console.log(s);
  }
  process.exit(ok ? 0 : 1);
}
main();
