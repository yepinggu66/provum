"use strict";
// Provum Day 2: historical replay engine for "verify" and "diff" (JS).
// Mirrors native/verify.go. Each record is executed separately under the
// declared step budget; the rule function fn(record) is called through a
// host harness appended to the stripped source: print(<fn>(input("case")))
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const px = require("./px-core");
const vm = require("./pxvm");
const H = require("./header.js");

const MAX_RECORDS = 10000;
const MAX_SAMPLES = 10;

class ProvumError extends Error {
  constructor(code, message, hint, extra = {}) { super(message); this.code = code; this.hint = hint; this.extra = extra; }
}

function sha256(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

function resolvePath(p, baseDir) {
  if (path.isAbsolute(p)) return p;
  const near = path.join(baseDir, p);
  if (fs.existsSync(near)) return near;
  return p;
}

function loadDataset(file) {
  let raw;
  try { raw = fs.readFileSync(file); } catch (e) { throw new ProvumError("E_DATASET", "cannot read dataset " + file, "check the dataset path (relative paths are resolved next to the source file, then the current directory)"); }
  if (raw.length > 64 * 1024 * 1024) throw new ProvumError("E_DATASET", "dataset " + file + " is larger than 64 MiB", "split the dataset into smaller files");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch (e) { throw new ProvumError("E_DATASET", "dataset " + file + " must be UTF-8", "save the dataset as UTF-8 JSON or JSONL"); }
  text = text.replace(/^\uFEFF/, "");
  let records;
  const trimmed = text.trim();
  try {
    if (trimmed.startsWith("[")) records = JSON.parse(trimmed);
    else if (trimmed.startsWith("{") && !trimmed.includes("\n")) { const o = JSON.parse(trimmed); records = Array.isArray(o.records) ? o.records : [o]; }
    else {
      records = [];
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim() === "") continue;
        try { records.push(JSON.parse(lines[i])); }
        catch (e) { throw new ProvumError("E_DATASET", "dataset " + file + " line " + (i + 1) + " is not valid JSON", "use one JSON object per line (JSONL) or a JSON array"); }
      }
    }
  } catch (e) {
    if (e instanceof ProvumError) throw e;
    throw new ProvumError("E_DATASET", "dataset " + file + " is not valid JSON", "use a JSON array of records or JSONL (one object per line)");
  }
  if (!Array.isArray(records)) throw new ProvumError("E_DATASET", "dataset " + file + " must be a JSON array or JSONL", "use a JSON array of records or JSONL (one object per line)");
  if (records.length === 0) throw new ProvumError("E_DATASET", "dataset " + file + " has no records", "provide at least one historical record");
  if (records.length > MAX_RECORDS) throw new ProvumError("E_DATASET", "dataset " + file + " has " + records.length + " records; the limit is " + MAX_RECORDS, "use at most " + MAX_RECORDS + " records per run");
  records.forEach((r, i) => {
    if (!r || typeof r !== "object" || Array.isArray(r)) throw new ProvumError("E_DATASET", "dataset " + file + " record " + (i + 1) + " is not a JSON object", "each record must be a JSON object");
  });
  return { records, sha256: sha256(raw) };
}

function recordId(rec, index) {
  for (const k of ["id", "record_id", "seq"]) {
    const v = rec[k];
    if (typeof v === "string" || typeof v === "number") return String(v);
  }
  return String(index + 1);
}

// English rendering of engine errors (engine messages stay in engine_message).
function englishEngine(msg) {
  const table = [
    [/^断言失败 ?(.*)$/s, m => "assertion failed" + (m[1] ? ": " + m[1] : "")],
    [/^超过执行步数上限$/, () => "step budget exceeded"],
    [/^未授权输入 (.*)$/, m => 'input "' + m[1] + '" is not granted by the host'],
    [/^对象没有字段 (.*)$/, m => 'object has no field "' + m[1] + '"'],
    [/^未声明变量 (.*)$/, m => 'undeclared variable "' + m[1] + '"'],
    [/^未知函数 (.*)$/, m => 'unknown function "' + m[1] + '"'],
    [/^重复函数名 (.*)$/, m => 'duplicate function name "' + m[1] + '"'],
    [/^重复声明 (.*)$/, m => 'duplicate declaration "' + m[1] + '"'],
    [/^需要 (\w+)，实际为 (\w+)$/, m => "expected " + m[1] + ", got " + m[2]],
    [/^需要 (\S+)，实际为 (.*)$/, m => 'expected "' + m[1] + '", got "' + m[2] + '"'],
    [/^需要 Int 或 Float，实际为 (\w+)$/, m => "expected Int or Float, got " + m[1]],
    [/^此处需要表达式，实际为 (.*)$/, m => 'expected an expression, got "' + m[1] + '"'],
    [/^只有 Object 支持字段访问$/, () => "only Object values support field access"],
    [/^除数不能为零$/, () => "division by zero"],
    [/^索引越界 ?(.*)$/, m => "index out of range" + (m[1] ? " " + m[1] : "")],
    [/^递归调用超过 100 层$/, () => "recursion deeper than 100 calls"],
    [/^需要非保留字的变量名$/, () => "expected a variable name that is not a reserved word"],
    [/^未知语句$/, () => "unknown statement"],
    [/^未知表达式$/, () => "unknown expression"],
    [/^语句之间需要换行或分号$/, () => "statements must be separated by a newline or semicolon"],
    [/^代码块缺少 }$/, () => "missing closing } of block"],
    [/^函数仅可在顶层声明$/, () => "functions can only be declared at the top level"],
    [/^return 只能在函数中使用$/, () => "return can only be used inside a function"],
    [/^程序意外结束$/, () => "unexpected end of program"],
    [/^字符串转义无效$/, () => "invalid string escape"],
  ];
  for (const [re, f] of table) { const m = re.exec(msg); if (m) return f(m); }
  return msg;
}
function engineCode(msg) {
  if (/^断言失败/.test(msg)) return "E_ASSERT";
  if (/超过执行步数上限/.test(msg)) return "E_BUDGET_STEPS";
  if (/未授权输入/.test(msg)) return "E_CAP_DENIED";
  if (/类型|需要 (Int|Float|Bool|String|Array|Object|Set)/.test(msg)) return "E_TYPE";
  return "E_RUNTIME";
}

// Compile a rule file (source or bytecode) into an executable runner.
function loadRule(file, opts = {}) {
  const ext = path.extname(file).toLowerCase();
  let raw;
  try { raw = fs.readFileSync(file); } catch (e) { throw new ProvumError("E_FILE", "cannot read " + file, "check the file path"); }
  if (ext === ".pvb" || ext === ".pxb") {
    let mod;
    try { mod = vm.decode(new Uint8Array(raw)); } catch (e) { throw new ProvumError("E_BYTECODE", "cannot load bytecode " + file + ": " + englishEngine(e.message), "recompile the baseline from its .pv source"); }
    const exec = vm.prepare(new Uint8Array(raw));
    return {
      kind: "bytecode", header: null, bytecodeSha256: sha256(raw), limit: opts.limit ?? 500000,
      run: (record, limit, grants) => execRecord(exec, record, limit, grants, true),
    };
  }
  let src;
  try { src = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch (e) { throw new ProvumError("E_FILE", file + " must be UTF-8", "save the source as UTF-8"); }
  const header = H.preprocess(src);
  const diags = header.diagnostics.filter(d => d.severity === "error");
  if (diags.length) throw new ProvumError(diags[0].code, file + ": " + diags[0].message, diags[0].hint, { diagnostics: header.diagnostics, file });
  let ast, compiled;
  try { ast = px.parse(header.stripped); compiled = vm.compile(header.stripped); }
  catch (e) {
    if (!(e instanceof px.PXError)) throw e;
    throw new ProvumError("E_SYNTAX", file + ": " + englishEngine(e.message), "fix the syntax at the reported line and column", { line: e.at && e.at.line, col: e.at && e.at.col, engine_message: e.message, file });
  }
  const caps = H.checkCapabilities(header, ast);
  const referenced = new Set([header.verify && header.verify.input, header.diff && header.diff.input].filter(Boolean));
  const capDiags = caps.diagnostics.filter(d => d.severity === "error" || !(d.code === "W_CAP_UNUSED" && referenced.has(d.symbol)));
  const errs = capDiags.filter(d => d.severity === "error");
  if (errs.length) throw new ProvumError(errs[0].code, file + ": " + errs[0].message, errs[0].hint, { diagnostics: capDiags, file });
  const fn = opts.fn || "decide";
  const fnNode = (ast.body || []).find(n => n && n.kind === "fn" && n.name === fn);
  if (!fnNode) throw new ProvumError("E_FUNCTION", file + " does not define fn " + fn, "define fn " + fn + "(o: Object) -> String, or name the rule function in the verify/diff statement", { file });
  if (!fnNode.params || fnNode.params.length !== 1) throw new ProvumError("E_FUNCTION", "fn " + fn + " in " + file + " must take exactly one Object parameter", "use fn " + fn + "(o: Object) -> String", { file });
  const harness = header.stripped + '\nprint(' + fn + '(input("case")))\n';
  let hmod;
  try { hmod = vm.compile(harness); } catch (e) { throw new ProvumError("E_SYNTAX", file + ": " + englishEngine(e.message), "fix the rule source", { engine_message: e.message }); }
  const exec = vm.prepare(vm.encode(hmod));
  const limit = header.budget.steps ?? 500000;
  const declared = header.declared.map(d => d.name);
  return {
    kind: "source", header, ast, caps, warnings: capDiags.filter(d => d.severity === "warning"), bytecodeSha256: sha256(Buffer.from(vm.encode(compiled))), limit, declared, hasHeader: header.hasHeader,
    run: (record, lim, grants) => execRecord(exec, record, lim ?? limit, grants, false, header.hasHeader ? declared : null),
  };
}

function execRecord(exec, record, limit, extraGrants, isBytecode, declared) {
  let grants = { case: record };
  if (extraGrants) {
    grants = {};
    for (const k of Object.keys(extraGrants)) if (!declared || declared.includes(k)) grants[k] = extraGrants[k];
    grants.case = record;
  }
  try {
    const res = exec({ steps: limit, grants });
    if (!res.output.length) return { error: { code: "E_NO_DECISION", reason: isBytecode ? "bytecode baseline printed no decision; use a .pvb compiled with a decision print, or the .pv source baseline" : "rule printed no decision" }, steps: res.steps };
    return { decision: res.output[res.output.length - 1], steps: res.steps };
  } catch (e) {
    if (!(e instanceof px.PXError)) throw e;
    return { error: { code: engineCode(e.message), reason: englishEngine(e.message), engine_message: e.message }, steps: null };
  }
}

function decisionClass(s) {
  const head = String(s).trim().toUpperCase().split(/[\s:_-]+/)[0];
  if (["APPROVE", "APPROVED", "ALLOW", "ALLOWED", "ACCEPT", "OK", "PASS"].includes(head)) return "approve";
  if (["REVIEW", "MANUAL", "HOLD", "ESCALATE"].includes(head)) return "review";
  if (["DENY", "DENIED", "REJECT", "REJECTED", "BLOCK", "BLOCKED", "DECLINE", "REFUSE"].includes(head)) return "reject";
  return "other";
}

function classifyChange(oldD, newD) {
  if (oldD === newD) return "unchanged";
  const a = decisionClass(oldD), b = decisionClass(newD);
  if (b === "review" && a !== "review") return "to_manual_review";
  const rank = { approve: 0, review: 1, reject: 2 };
  if (a in rank && b in rank) {
    if (rank[b] > rank[a]) return "stricter";
    if (rank[b] < rank[a]) return "looser";
  }
  return "other_change";
}

function keyFields(rec) {
  const out = {};
  for (const k of Object.keys(rec)) {
    if (["id", "record_id", "seq"].includes(k)) continue;
    const v = rec[k];
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) out[k] = v;
  }
  return out;
}

function pct(n, total) { return total ? Math.round((n * 10000) / total) / 100 : 0; }

function runVerify(rule, ds, spec, extraGrants) {
  const t0 = process.hrtime.bigint();
  const expect = spec.expect ?? null;
  const against = expect !== null ? null : (spec.against ?? "decision");
  let passed = 0, failed = 0, errors = 0, maxSteps = 0;
  const samples = [];
  ds.records.forEach((rec, i) => {
    const id = recordId(rec, i);
    const r = rule.run(rec, rule.limit, extraGrants);
    if (r.steps !== null && r.steps > maxSteps) maxSteps = r.steps;
    let ok = false, sample = null;
    if (r.error) {
      errors++;
      sample = { id, index: i + 1, code: r.error.code, reason: r.error.reason };
    } else {
      let expected;
      if (expect !== null) expected = expect;
      else if (rec[against] === undefined) {
        errors++;
        sample = { id, index: i + 1, code: "E_FIELD_MISSING", reason: 'record has no field "' + against + '"', actual: r.decision };
      } else expected = rec[against];
      if (!sample) {
        expected = typeof expected === "string" ? expected : JSON.stringify(expected);
        ok = r.decision === expected;
        if (!ok) sample = { id, index: i + 1, code: "E_MISMATCH", reason: 'expected "' + expected + '", got "' + r.decision + '"', expected, actual: r.decision };
      }
    }
    if (ok) passed++; else { failed++; if (samples.length < MAX_SAMPLES) samples.push(sample); }
  });
  const total = ds.records.length;
  const passRate = pct(passed, total);
  const required = spec.require ?? null;
  const ok = errors === 0 && (required === null || passRate >= required);
  const elapsed = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ok, total, passed, failed, pass_rate: passRate, errors, max_steps_used: maxSteps, required_pass_rate: required, against, expect, samples, elapsed_ms: Math.round(elapsed * 1000) / 1000 };
}

function runDiff(cand, base, ds, extraGrants, observe) {
  const t0 = process.hrtime.bigint();
  const counts = { unchanged: 0, stricter: 0, looser: 0, to_manual_review: 0, other_change: 0 };
  let errors = 0, maxSteps = 0;
  const samples = [], errorSamples = [];
  ds.records.forEach((rec, i) => {
    const id = recordId(rec, i);
    const b = base.run(rec, cand.limit, extraGrants);
    const c = cand.run(rec, cand.limit, extraGrants);
    for (const x of [b, c]) if (x.steps !== null && x.steps > maxSteps) maxSteps = x.steps;
    if (b.error || c.error) {
      errors++;
      const e = b.error || c.error;
      if (errorSamples.length < MAX_SAMPLES) errorSamples.push({ id, index: i + 1, side: b.error ? "baseline" : "candidate", code: e.code, reason: e.reason });
      return;
    }
    const change = classifyChange(b.decision, c.decision);
    counts[change]++;
    if (observe) observe(rec, id, b.decision, c.decision, change);
    if (change !== "unchanged" && samples.length < MAX_SAMPLES) samples.push({ id, index: i + 1, change, old: b.decision, new: c.decision, fields: keyFields(rec) });
  });
  const elapsed = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ok: errors === 0, total: ds.records.length, ...counts, same: counts.unchanged, review: counts.to_manual_review, errors, max_steps_used: maxSteps, samples, error_samples: errorSamples, elapsed_ms: Math.round(elapsed * 1000) / 1000 };
}

module.exports = { ProvumError, loadDataset, loadRule, resolvePath, runVerify, runDiff, classifyChange, decisionClass, englishEngine, engineCode, sha256, recordId };
