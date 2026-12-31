"use strict";
// Provum header preprocessor (Day 1; Day 2 adds verify/diff directives).
// Strips the top-of-file declaration region (allow / budget) into blank lines so
// line numbers are preserved and the unchanged Project X 1.9 frontends can
// compile the rest. "allow" and "budget" are contextual: they only count as
// declarations inside the leading declaration region.

const KEY_RE = /^[a-z][a-z0-9_.-]{0,63}$/;
const MAX_STEPS = 500000;

const ALLOW_RE = /^allow\s+input\s*\(\s*"([^"\\]*)"\s*\)\s*$/;
const BUDGET_RE = /^budget\s+(.*)$/;
const ALLOW_WORD = /^allow\b/;
const BUDGET_WORD = /^budget\s+(steps|mem)\b/;
const VERIFY_WORD = /^(verify|diff)\b/;

function diag(code, severity, line, col, message, hint, extra = {}) {
  return { code, severity, line, col, message, hint, fix_hint: hint, repair_scope: extra.repair_scope || "line", ...extra };
}

function isCommentOrBlank(line) {
  const t = line.trim();
  return t === "" || t.startsWith("#") || t.startsWith("//");
}
function stripComment(line) {
  // Declarations never contain '#' or '//' inside the string except as part of a name;
  // names cannot contain them, so cutting at the first comment marker is safe.
  let out = line, inStr = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inStr = !inStr;
    if (!inStr && (c === "#" || (c === "/" && line[i + 1] === "/"))) { out = line.slice(0, i); break; }
  }
  return out.trim();
}

function parseBudget(rest, line, col, diags) {
  const out = { steps: null, mem: null };
  const parts = rest.split(",").map(s => s.trim());
  for (const p of parts) {
    let m;
    if ((m = /^steps\s+(\S+)$/.exec(p))) {
      if (!/^[0-9]+$/.test(m[1]) || Number(m[1]) < 1 || Number(m[1]) > MAX_STEPS) {
        diags.push(diag("E_BUDGET_INVALID", "error", line, col, `budget steps must be an integer from 1 to ${MAX_STEPS}, got "${m[1]}"`, `use: budget steps N with 1 <= N <= ${MAX_STEPS}`, { symbol: m[1] }));
      } else if (out.steps !== null) {
        diags.push(diag("E_HEADER_SYNTAX", "error", line, col, "budget steps is declared more than once", "keep a single budget steps declaration"));
      } else out.steps = Number(m[1]);
    } else if ((m = /^mem\s+(\S+)$/.exec(p))) {
      if (!/^[0-9]+(b|kb|mb)?$/i.test(m[1])) {
        diags.push(diag("E_HEADER_SYNTAX", "error", line, col, `invalid memory budget "${m[1]}"`, "use: budget mem 1mb"));
      } else {
        out.mem = m[1].toLowerCase();
        diags.push(diag("E_BUDGET_MEM_UNSUPPORTED", "error", line, col, "budget mem is not supported in Provum V2.0 (memory use cannot be metered deterministically across engines)", "remove the mem part and keep a deterministic limit: budget steps 200000", { symbol: m[1] }));
      }
    } else {
      diags.push(diag("E_HEADER_SYNTAX", "error", line, col, `invalid budget declaration "budget ${rest}"`, "use: budget steps 200000", { symbol: p }));
    }
  }
  return out;
}


// ---- Day 2: verify / diff history directives -------------------------------
// Contextual statements, stripped to blank lines before the unchanged frontends
// compile the file. Accepted forms (clauses may be on the same line or on
// following indented continuation lines):
//   verify [fn] [over input("cap") | over "data.jsonl"] [against "field"] [require pass >= N%] [min_pass X] [expect "VALUE"]
//   diff   [fn] [over input("cap") | over "data.jsonl"] [baseline "old.pv|old.pvb"]
const DIRECTIVE_START = /^(verify|diff)(\s|$)/;
const CONT_WORD = /^(over|against|require|min_pass|expect|baseline)\b/;
const CLAUSE_WORDS = new Set(["over", "against", "require", "min_pass", "expect", "baseline"]);

function tokenizeDirective(text) {
  const toks = [];
  const re = /\s*(?:"([^"\\]*)"|([A-Za-z_][A-Za-z0-9_]*)|([0-9]+(?:\.[0-9]+)?)|(\()|(\))|(>=)|(%)|(\S))/y;
  let i = 0;
  while (i < text.length) {
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) break;
    i = re.lastIndex;
    if (m[0].trim() === "") break;
    if (m[1] !== undefined) toks.push({ k: "str", v: m[1] });
    else if (m[2] !== undefined) toks.push({ k: "id", v: m[2] });
    else if (m[3] !== undefined) toks.push({ k: "num", v: Number(m[3]) });
    else toks.push({ k: "sym", v: m[4] || m[5] || m[6] || m[7] || m[8] });
  }
  return toks;
}

function isDatasetPath(p) { return /\.(json|jsonl|ndjson)$/i.test(p); }

// Returns a directive object; pushes diagnostics on errors.
function parseDirective(kind, text, line, col, diags) {
  const d = { kind, fn: "decide", dataset: null, input: null, against: null, require: null, expect: null, baseline: null, line, col };
  const code = kind === "verify" ? "E_VERIFY_SYNTAX" : "E_DIFF_SYNTAX";
  const usage = kind === "verify"
    ? 'use: verify decide over input("refund.history") against "decision" require pass >= 95%'
    : 'use: diff decide over input("refund.history") baseline "refund_v1.pv"';
  const bad = (msg) => diags.push(diag(code, "error", line, col, msg, usage));
  const t = tokenizeDirective(text);
  let i = 1;
  const isWord = (x, w) => x && x.k === "id" && x.v === w;
  if (t[i] && t[i].k === "id" && !CLAUSE_WORDS.has(t[i].v)) { d.fn = t[i].v; i++; }
  const seen = new Set();
  while (i < t.length) {
    const w = t[i];
    if (w.k !== "id" || !CLAUSE_WORDS.has(w.v)) { bad(`unexpected "${w.v}" in ${kind} statement`); return d; }
    if (seen.has(w.v)) { bad(`${w.v} is given more than once in ${kind} statement`); return d; }
    seen.add(w.v);
    i++;
    if (w.v === "over") {
      if (isWord(t[i], "input") && t[i + 1] && t[i + 1].k === "sym" && t[i + 1].v === "(" && t[i + 2] && t[i + 2].k === "str" && t[i + 3] && t[i + 3].v === ")") {
        d.input = t[i + 2].v; i += 4;
      } else if (t[i] && t[i].k === "str") { d.dataset = t[i].v; i++; }
      else { bad(`${kind} ... over needs input("name") or a dataset path "file.jsonl"`); return d; }
    } else if (w.v === "against") {
      if (!t[i] || t[i].k !== "str") { bad(`${kind} ... against needs a quoted field name or dataset path`); return d; }
      if (isDatasetPath(t[i].v)) d.dataset = t[i].v; else d.against = t[i].v;
      i++;
    } else if (w.v === "baseline") {
      if (kind !== "diff") { bad("baseline is only valid in a diff statement"); return d; }
      if (!t[i] || t[i].k !== "str") { bad('diff ... baseline needs a quoted file path, e.g. baseline "refund_v1.pv"'); return d; }
      d.baseline = t[i].v; i++;
    } else if (w.v === "require") {
      if (kind !== "verify") { bad("require pass is only valid in a verify statement"); return d; }
      if (!isWord(t[i], "pass") || !t[i + 1] || t[i + 1].v !== ">=" || !t[i + 2] || t[i + 2].k !== "num") { bad("require needs: require pass >= N%"); return d; }
      let v = t[i + 2].v; i += 3;
      if (t[i] && t[i].k === "sym" && t[i].v === "%") i++;
      if (v < 0 || v > 100) { bad("require pass threshold must be between 0% and 100%"); return d; }
      d.require = v;
    } else if (w.v === "min_pass") {
      if (kind !== "verify") { bad("min_pass is only valid in a verify statement"); return d; }
      if (!t[i] || t[i].k !== "num") { bad("min_pass needs a number, e.g. min_pass 0.95"); return d; }
      let v = t[i].v; i++;
      if (t[i] && t[i].k === "sym" && t[i].v === "%") { i++; }
      else if (v <= 1) v = v * 100;
      if (v < 0 || v > 100) { bad("min_pass must be a fraction from 0 to 1 or a percentage from 0 to 100"); return d; }
      d.require = Math.round(v * 1e6) / 1e6;
    } else if (w.v === "expect") {
      if (kind !== "verify") { bad("expect is only valid in a verify statement"); return d; }
      if (!t[i] || t[i].k !== "str") { bad('expect needs a quoted decision, e.g. expect "APPROVE OK"'); return d; }
      d.expect = t[i].v; i++;
    }
  }
  if (d.against !== null && d.expect !== null) bad("verify cannot use both against and expect");
  return d;
}

// Returns { stripped, hasHeader, declared:[{name,line,col}], budget:{steps,mem}, diagnostics, verifyBlocks }
function preprocess(src) {
  src = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  const diags = [];
  const declared = [];
  const budget = { steps: null, mem: null };
  let hasHeader = false, inRegion = true, budgetSeen = false;
  let verifyStmt = null, diffStmt = null;
  const out = lines.slice();
  const verifyBlocks = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (isCommentOrBlank(raw)) continue;
    const text = stripComment(raw);
    const col = raw.length - raw.trimStart().length + 1;
    const lineNo = i + 1;
    let m;
    if (inRegion && (m = ALLOW_RE.exec(text))) {
      hasHeader = true; out[i] = "";
      const name = m[1];
      if (!KEY_RE.test(name)) {
        diags.push(diag("E_CAP_NAME", "error", lineNo, col, `invalid input name "${name}"`, "input names must match ^[a-z][a-z0-9_.-]{0,63}$", { symbol: name }));
      } else if (declared.some(d => d.name === name)) {
        diags.push(diag("W_CAP_DUPLICATE", "warning", lineNo, col, `input "${name}" is declared more than once`, `remove the duplicate: allow input("${name}")`, { symbol: name }));
      } else declared.push({ name, line: lineNo, col });
      continue;
    }
    if (inRegion && (m = BUDGET_RE.exec(text)) && /^(steps|mem)\b/.test(m[1])) {
      hasHeader = true; out[i] = "";
      if (budgetSeen) diags.push(diag("E_HEADER_SYNTAX", "error", lineNo, col, "budget is declared more than once", "combine budgets on one line: budget steps 200000"));
      budgetSeen = true;
      const b = parseBudget(m[1], lineNo, col, diags);
      if (b.steps !== null) budget.steps = b.steps;
      if (b.mem !== null) budget.mem = b.mem;
      continue;
    }
    if (inRegion && (ALLOW_WORD.test(text) || BUDGET_WORD.test(text))) {
      hasHeader = true; out[i] = "";
      diags.push(diag("E_HEADER_SYNTAX", "error", lineNo, col, `invalid declaration "${text}"`, 'use: allow input("name") or budget steps 200000'));
      continue;
    }
    if (DIRECTIVE_START.test(text) && !/^\s*(verify|diff)\s*[=(.\[]/.test(text)) {
      const kind = text.split(/\s/)[0];
      let joined = text;
      out[i] = "";
      inRegion = false;
      // continuation lines: following non-blank lines that start with a clause word
      let j = i + 1;
      while (j < lines.length) {
        let k = j;
        while (k < lines.length && lines[k].trim() === "") k++;
        if (k >= lines.length) break;
        const ct = stripComment(lines[k]);
        if (!CONT_WORD.test(ct)) break;
        joined += " " + ct;
        for (let q = j; q <= k; q++) out[q] = "";
        j = k + 1;
      }
      i = j - 1;
      const d = parseDirective(kind, joined, lineNo, col, diags);
      if (kind === "verify") {
        if (verifyStmt) diags.push(diag("E_VERIFY_SYNTAX", "error", lineNo, col, "verify is declared more than once", "keep a single verify statement"));
        else verifyStmt = d;
      } else {
        if (diffStmt) diags.push(diag("E_DIFF_SYNTAX", "error", lineNo, col, "diff is declared more than once", "keep a single diff statement"));
        else diffStmt = d;
      }
      verifyBlocks.push({ line: lineNo, col, text: joined });
      continue;
    }
    inRegion = false;
    if (ALLOW_RE.test(text) || BUDGET_WORD.test(text)) {
      diags.push(diag("E_HEADER_POSITION", "error", lineNo, col, "declarations are only allowed at the top of the file, before any other statement", "move this declaration to the top of the file"));
      out[i] = "";
    }
  }
  return { stripped: out.join("\n"), hasHeader, declared, budget, diagnostics: diags, verifyBlocks, verify: verifyStmt, diff: diffStmt };
}

// ast: px-core parse result. Lists literal input() names with positions and detects dynamic names.
function inspectInputs(ast) {
  const used = [], seen = new Set(), dynamic = [];
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.kind === "call" && n.name === "input") {
      const a = n.args && n.args[0];
      if (!n.args || n.args.length !== 1 || !a || a.kind !== "literal" || a.type !== "String") dynamic.push({ line: n.line, col: n.col });
      else if (!seen.has(a.value)) { seen.add(a.value); used.push({ name: a.value, line: n.line, col: a.col || n.col }); }
    }
    for (const k of ["body", "value", "args", "other", "cond", "left", "right", "items", "target", "test", "expr", "source", "score"]) if (n[k]) walk(n[k]);
  })(ast);
  return { used, dynamic };
}

// Static capability check. Only enforced when the file has a declaration region.
function checkCapabilities(header, ast) {
  const diags = [];
  const { used, dynamic } = inspectInputs(ast);
  const declaredNames = header.declared.map(d => d.name);
  const usedNames = used.map(u => u.name);
  if (header.hasHeader) {
    for (const d of dynamic) diags.push(diag("E_CAP_DYNAMIC", "error", d.line, d.col, "input() name must be a string literal so capabilities can be checked statically", 'call input("literal.name") instead of a computed name', { declared: declaredNames, used: usedNames }));
    for (const u of used) if (!declaredNames.includes(u.name)) {
      diags.push(diag("E_CAP_UNDECLARED", "error", u.line, u.col, `input "${u.name}" is used but not declared`, `remove input("${u.name}") or add: allow input("${u.name}")`, { symbol: u.name, declared: declaredNames, used: usedNames }));
    }
    for (const d of header.declared) if (!usedNames.includes(d.name)) {
      diags.push(diag("W_CAP_UNUSED", "warning", d.line, d.col, `input "${d.name}" is declared but never used`, `remove: allow input("${d.name}")`, { symbol: d.name, declared: declaredNames, used: usedNames }));
    }
  }
  return { diagnostics: diags, declared: declaredNames, used: usedNames, dynamic: dynamic.length > 0 };
}

module.exports = { preprocess, inspectInputs, checkCapabilities, diag, KEY_RE, MAX_STEPS };
