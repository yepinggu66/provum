"use strict";
// Provum header preprocessor (Day 1).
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
        diags.push(diag("W_BUDGET_MEM_UNSUPPORTED", "warning", line, col, "budget mem is parsed but not enforced in this build (deterministic memory metering is not implemented yet)", "rely on budget steps for a deterministic limit", { symbol: m[1] }));
      }
    } else {
      diags.push(diag("E_HEADER_SYNTAX", "error", line, col, `invalid budget declaration "budget ${rest}"`, "use: budget steps 200000", { symbol: p }));
    }
  }
  return out;
}

// Returns { stripped, hasHeader, declared:[{name,line,col}], budget:{steps,mem}, diagnostics, verifyBlocks }
function preprocess(src) {
  src = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  const diags = [];
  const declared = [];
  const budget = { steps: null, mem: null };
  let hasHeader = false, inRegion = true, budgetSeen = false;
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
    if (VERIFY_WORD.test(text)) {
      verifyBlocks.push({ line: lineNo, col, text });
      diags.push(diag("E_UNSUPPORTED", "error", lineNo, col, `"${text.split(/\s/)[0]}" statements are planned for a later milestone and are not executable yet`, "remove the verify/diff block for now"));
      out[i] = "";
      inRegion = false;
      continue;
    }
    inRegion = false;
    if (ALLOW_RE.test(text) || BUDGET_WORD.test(text)) {
      diags.push(diag("E_HEADER_POSITION", "error", lineNo, col, "declarations are only allowed at the top of the file, before any other statement", "move this declaration to the top of the file"));
      out[i] = "";
    }
  }
  return { stripped: out.join("\n"), hasHeader, declared, budget, diagnostics: diags, verifyBlocks };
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
