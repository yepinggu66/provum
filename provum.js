#!/usr/bin/env node
"use strict";
// Provum CLI (JS engine). provum check|run FILE [--input grants.json] [--diag json]
const fs = require("node:fs"), path = require("node:path");
const px = require("./px-core");
const vm = require("./pxvm");
const H = require("./header.js");

const VERSION = "2.0.0-day1";
const HELP = `Provum ${VERSION} (JS engine) — the deterministic, verifiable, signable language for AI-generated logic
provum check FILE.pv [--diag json]
provum run   FILE.pv [--input grants.json] [--diag json]
provum --version | --help
Exit codes: 0 ok, 1 diagnostics contain errors, 2 usage error.`;

function usage(msg) {
  if (msg) console.error("provum: " + msg);
  console.error(HELP);
  process.exit(2);
}

function parseArgs(argv) {
  const o = { mode: null, file: null, input: null, diag: null };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--diag") { o.diag = argv[++i]; if (o.diag !== "json") usage("--diag only supports: json"); }
    else if (a.startsWith("--diag=")) { o.diag = a.slice(7); if (o.diag !== "json") usage("--diag only supports: json"); }
    else if (a === "--input") { o.input = argv[++i]; if (!o.input) usage("--input needs a file"); }
    else rest.push(a);
  }
  if (rest.length === 1 && (rest[0] === "--help" || rest[0] === "-h")) { console.log(HELP); process.exit(0); }
  if (rest.length === 1 && rest[0] === "--version") { console.log(VERSION); process.exit(0); }
  if (rest.length !== 2 || !["check", "run"].includes(rest[0])) usage("expected: provum check|run FILE.pv");
  o.mode = rest[0]; o.file = rest[1];
  if (o.input && o.mode !== "run") usage("--input is only valid with run");
  return o;
}

function classify(msg) {
  if (/超过执行步数上限/.test(msg)) return "E_BUDGET_STEPS";
  if (/未授权输入/.test(msg)) return "E_CAP_DENIED";
  if (/类型|需要 (Int|Float|Bool|String|Array|Object|Set)/.test(msg)) return "E_TYPE";
  return "E_RUNTIME";
}
function englishMessage(code, msg) {
  const map = {
    E_BUDGET_STEPS: "step budget exceeded",
    E_CAP_DENIED: "input is not granted by the host",
  };
  return map[code] ? `${map[code]} (${msg})` : msg;
}
function hintFor(code, limit) {
  switch (code) {
    case "E_BUDGET_STEPS": return `reduce the work done by the program or raise "budget steps" (current limit ${limit})`;
    case "E_CAP_DENIED": return "pass the input with --input grants.json; host grants cannot exceed what the program declares";
    case "E_SYNTAX": return "fix the syntax at the reported line and column";
    case "E_TYPE": return "fix the type mismatch at the reported line and column";
    default: return "fix the runtime error at the reported line and column";
  }
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!/\.(pv|provum|px)$/i.test(o.file)) usage("source must be .pv, .provum or .px");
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
      diags.push(H.diag(code, "error", at.line ?? null, at.col ?? null, e.message, hintFor(code), { engine_message: e.message }));
    }
    if (ast) {
      const c = H.checkCapabilities(header, ast);
      caps = { declared: c.declared, used: c.used, dynamic: c.dynamic };
      diags.push(...c.diagnostics);
    }
  }

  let result = null;
  if (o.mode === "run" && compiled && !diags.some(d => d.severity === "error")) {
    let grants;
    if (o.input) {
      try { grants = JSON.parse(fs.readFileSync(o.input, "utf8").replace(/^\uFEFF/, "")); }
      catch (e) { usage("cannot read grants JSON " + o.input); }
      if (!grants || typeof grants !== "object" || Array.isArray(grants)) usage("grants must be a JSON object");
      if (header.hasHeader) {
        // Declarations can only narrow host grants, never widen them.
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
    if (result) { out.output = result.output; out.steps_used = result.steps; }
    console.log(JSON.stringify(out, null, 2));
  } else {
    for (const d of diags) console.error(`${o.file}:${d.line ?? "?"}:${d.col ?? "?"} ${d.severity} ${d.code}: ${d.message}\n  hint: ${d.hint}`);
    if (ok && o.mode === "check") {
      const bytes = vm.encode(compiled);
      console.log(`Provum OK | ${caps.declared.length} declared | ${caps.used.length} inputs used | budget steps ${limit} | ${bytes.length} bytes`);
      for (const w of []) {}
    }
    if (ok && result) for (const s of result.output) console.log(s);
  }
  process.exit(ok ? 0 : 1);
}
main();
