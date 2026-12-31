"use strict";
// Provum Day 1 tests: header preprocessor, static capability check, step budget, --diag json.
// Runs both the JS CLI (provum.js) and, when built, the Go CLI (binary named "provum").
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), cp = require("node:child_process"), a = require("node:assert/strict");
const H = require("./header.js");
const root = __dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "provum-day1-"));
let pass = 0;
function ok(cond, msg) { a.ok(cond, msg); pass++; }

const engines = [{ name: "js", cmd: process.execPath, pre: [path.join(root, "provum.js")] }];
const goBin = process.env.PROVUM_GO || path.join(root, "provum-go");
if (fs.existsSync(goBin)) {
  const named = path.join(tmp, "provum");
  fs.copyFileSync(goBin, named); fs.chmodSync(named, 0o755);
  engines.push({ name: "go", cmd: named, pre: [] });
}

function cli(engine, args) {
  const r = cp.spawnSync(engine.cmd, [...engine.pre, ...args], { encoding: "utf8", cwd: root, timeout: 60000 });
  let json = null;
  if (args.includes("json")) { try { json = JSON.parse(r.stdout); } catch (e) { json = null; } }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function write(name, text) { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; }

const valid = write("refund_ok.pv", `# refund rule (demo)
allow input("refund.history")
budget steps 200000

fn decide(o: Object) -> String {
    if o.amount > 500 { return "REVIEW AMOUNT" }
    return "APPROVE OK"
}
let case = input("refund.history")
print(decide(case))
`);
const grants = write("grants.json", JSON.stringify({ "refund.history": { amount: 600, days: 3 }, "customer.email": "x@example.com", "secret": 1 }));
const undeclared = write("refund_bad.pv", `# refund rule (demo)
allow input("refund.history")
budget steps 200000

fn decide(o: Object) -> String {
    if o.amount > 500 { return "REVIEW AMOUNT" }
    return "APPROVE OK"
}
let case = input("refund.history")
let email = input("customer.email")
print(decide(case), email)
`);
const loop = write("loop.pv", `budget steps 500
let i = 0
while true { i = i + 1 }
print(i)
`);
const loopOk = write("loop_ok.pv", `budget steps 500000
let i = 0
while i < 100 { i = i + 1 }
print(i)
`);
const dyn = write("dyn.pv", `allow input("a")
let n = "a"
print(input(n))
`);
const late = write("late.pv", `print(1)
allow input("a")
`);
const badBudget = write("badbudget.pv", `budget steps 900000
print(1)
`);

// Unit: contextual keywords
{
  const p = H.preprocess(fs.readFileSync(path.join(root, "examples/planning.px"), "utf8"));
  ok(!p.hasHeader && p.diagnostics.length === 0 && p.stripped === fs.readFileSync(path.join(root, "examples/planning.px"), "utf8").replace(/\r\n/g, "\n"), "planning.px unchanged by preprocessor");
  const q = H.preprocess("allow input(\"a\")\nlet budget = 5\nbudget = 6\n");
  ok(q.hasHeader && q.stripped === "\nlet budget = 5\nbudget = 6\n", "header line blanked, line count preserved");
  const s = H.preprocess("let allow = 1\n");
  ok(!s.hasHeader && s.stripped === "let allow = 1\n", "allow as a variable name is not a declaration");
}

for (const e of engines) {
  // 1. valid allow + budget header
  let r = cli(e, ["check", valid, "--diag", "json"]);
  ok(r.status === 0 && r.json && r.json.ok === true, e.name + " valid header check ok");
  ok(r.json.format === "PROVUM-DIAG-1" && r.json.budget.steps === 200000 && r.json.capabilities.declared[0] === "refund.history" && r.json.diagnostics.length === 0, e.name + " valid header diag fields");
  r = cli(e, ["run", valid, "--input", grants, "--diag", "json"]);
  ok(r.status === 0 && r.json.ok && r.json.output[0] === "REVIEW AMOUNT" && r.json.steps_used > 0 && r.json.steps_used <= 200000, e.name + " valid header run");

  // 2. undeclared input() rejected statically, even by check (never executed)
  r = cli(e, ["check", undeclared, "--diag", "json"]);
  const d = r.json && r.json.diagnostics.find(x => x.code === "E_CAP_UNDECLARED");
  ok(r.status === 1 && r.json.ok === false && d, e.name + " undeclared rejected");
  ok(d.line === 10 && d.symbol === "customer.email" && /allow input\("customer.email"\)/.test(d.hint) && d.fix_hint === d.hint, e.name + " undeclared diag has line, symbol, hint");
  r = cli(e, ["run", undeclared, "--input", grants]);
  ok(r.status === 1 && /E_CAP_UNDECLARED/.test(r.stderr) && !/x@example/.test(r.stdout), e.name + " undeclared run refused before execution");

  // 3. step budget exceeded
  r = cli(e, ["run", loop, "--diag", "json"]);
  const b = r.json && r.json.diagnostics.find(x => x.code === "E_BUDGET_STEPS");
  ok(r.status === 1 && b && b.steps_limit === 500 && b.budget_source === "header" && b.hint.length > 0, e.name + " step budget exceeded diag");
  r = cli(e, ["run", loopOk, "--diag", "json"]);
  ok(r.status === 0 && r.json.output[0] === "100", e.name + " loop within budget");

  // 4. backward compatibility: let budget = 5000
  r = cli(e, ["run", "examples/planning.px"]);
  const legacy = cp.spawnSync(process.execPath, ["px.js", "run", "examples/planning.px"], { encoding: "utf8", cwd: root });
  ok(r.status === 0 && r.stdout === legacy.stdout && /选中方案 C/.test(r.stdout), e.name + " let budget = 5000 identical to px.js");
  const bg = write("budget-grant.json", JSON.stringify({ budget: 4700 }));
  r = cli(e, ["run", "lab/jobs.px", "--input", bg]);
  ok(r.status === 0, e.name + " legacy input(\"budget\") program runs without header");

  // 5. dynamic input name, misplaced declaration, invalid budget
  r = cli(e, ["check", dyn, "--diag", "json"]);
  ok(r.status === 1 && r.json.diagnostics.some(x => x.code === "E_CAP_DYNAMIC"), e.name + " dynamic input rejected");
  r = cli(e, ["check", late, "--diag", "json"]);
  ok(r.status === 1 && r.json.diagnostics.some(x => x.code === "E_HEADER_POSITION"), e.name + " misplaced declaration rejected");
  r = cli(e, ["check", badBudget, "--diag", "json"]);
  ok(r.status === 1 && r.json.diagnostics.some(x => x.code === "E_BUDGET_INVALID"), e.name + " invalid budget rejected");

  // 6. declarations only narrow host grants
  const narrow = write("narrow.pv", `budget steps 10000
print(input("secret"))
`);
  r = cli(e, ["run", narrow, "--input", grants, "--diag", "json"]);
  ok(r.status === 1 && r.json.diagnostics.some(x => x.code === "E_CAP_UNDECLARED"), e.name + " header without allow hides host grants");
}

// 7. JS and Go diagnostics agree on codes and positions
if (engines.length === 2) {
  for (const f of [valid, undeclared, loop, dyn, late, badBudget, "examples/planning.px"]) {
    const mode = f === loop ? "run" : "check";
    const j = cli(engines[0], [mode, f, "--diag", "json"]).json, g = cli(engines[1], [mode, f, "--diag", "json"]).json;
    const pick = x => x.diagnostics.map(d => [d.code, d.line, d.col, d.message]);
    a.deepEqual(pick(j), pick(g), "js/go diagnostics differ for " + f);
    a.deepEqual(j.budget, g.budget);
    pass++;
  }
}
// 8. stripped source compiles to identical bytecode in JS and Go
if (fs.existsSync(goBin)) {
  const pxb = path.join(tmp, "stripped.pxb");
  const stripped = H.preprocess(fs.readFileSync(valid, "utf8")).stripped;
  const sp = write("stripped.px", stripped);
  cp.execFileSync(process.execPath, ["px.js", "compile", sp, pxb], { cwd: root });
  const vm = require("./pxvm");
  a.deepEqual(Buffer.from(vm.encode(vm.compile(fs.readFileSync(valid, "utf8").replace(/^allow.*$|^budget.*$/gm, "")))), fs.readFileSync(pxb));
  pass++;
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log("PASS provum day1", pass, "checks", engines.map(e => e.name).join("+"));
