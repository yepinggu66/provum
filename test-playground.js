"use strict";
// Tests the generated offline playground bundle in Node, and compares its
// Check / Verify / Diff results with the Provum CLI.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const cp = require("node:child_process");
const assert = require("node:assert/strict");

const root = __dirname;
const htmlPath = path.join(root, "playground", "index.html");
let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; console.log("PASS", msg); }

const html = fs.readFileSync(htmlPath, "utf8");
ok(html.startsWith("<!DOCTYPE html>") || html.includes("<!DOCTYPE html>"), "bundle is an HTML document");
ok(!/<script[^>]+src=/i.test(html), "no external script tags");
ok(!/<link[^>]+href=/i.test(html), "no external stylesheet links");
ok(!/https?:\/\//i.test(html), "no http(s) URLs in the bundle");
ok(html.includes("The deterministic, verifiable, signable language for AI-generated logic"), "tagline is present");
const plainSteps = html.replace(/<span translate="no" class="step-no notranslate">([0-5]\.|60s)<\/span>/g, "$1");
ok(plainSteps.includes("1. Check") && plainSteps.includes("2. Apply Preset Fix (demo)") && plainSteps.includes("3. Verify &amp; Diff (1,000)"), "quick step buttons are present");
ok(html.includes("Apply Preset Fix (demo)"), "preset fix is labeled as a demo");
ok(html.includes("Seal &amp; Audit") && html.includes("Wasm &amp; Self-Host"), "tab bar is ready for Step 2 tabs");

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
ok(scripts.length === 2, "bundle contains runtime and app scripts");

const context = { console, TextEncoder, TextDecoder, performance, setTimeout, clearTimeout, crypto, WebAssembly, btoa, atob };
context.globalThis = context;
vm.createContext(context);
for (const s of scripts) vm.runInContext(s, context, { timeout: 30000 });
const pg = context.ProvumPlayground;
ok(pg && typeof pg.check === "function" && typeof pg.verifyDiff === "function", "playground API is available without a DOM");

function cli(args) {
  const r = cp.spawnSync(process.execPath, [path.join(root, "provum.js"), ...args, "--diag", "json"], { encoding: "utf8", cwd: root });
  return JSON.parse(r.stdout);
}
function stripVolatile(obj) {
  const c = JSON.parse(JSON.stringify(obj));
  delete c.elapsed_ms;
  return c;
}

const bad = pg.presets["refund_bad.pv"];
const v1 = pg.presets["refund_v1.pv"];
const v2 = pg.presets["refund_v2.pv"];
ok(bad.includes('input("customer.email")'), "refund_bad.pv is embedded");
const eq = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
ok(eq(pg.headerPills(v2).used, ["refund.history"]), "footer includes verify/diff inputs without requiring Check");
ok(eq(pg.headerPills(bad).used, ["refund.history", "customer.email"]), "footer reports body inputs including undeclared input");
ok(eq(pg.headerPills(v2 + '\nlet extra = input("customer.email")\n').used, ["refund.history", "customer.email"]), "footer updates for edited inputs");
ok(eq(pg.headerPills('print("hello")').used, []), "footer clears used inputs when source uses none");

ok(fs.readFileSync(path.join(root, "examples/provum/refund_history_1000.jsonl"), "utf8").split(/\n/).filter(Boolean).length === 1000, "source dataset has 1000 records");

const badCheck = pg.check(bad, "examples/provum/refund_bad.pv");
const badCli = cli(["check", "examples/provum/refund_bad.pv"]);
ok(badCheck.ok === false, "Check rejects refund_bad.pv");
ok(badCheck.diagnostics.some(d => d.code === "E_CAP_UNDECLARED" && d.line === 11), "refund_bad.pv reports E_CAP_UNDECLARED on line 11");
assert.deepEqual(stripVolatile(badCheck), stripVolatile(badCli));
passed++; console.log("PASS", "playground Check JSON matches CLI for refund_bad.pv");

const fix = pg.applyPresetFix();
ok(fix.preset === true && fix.file === "refund_v2.pv", "preset fix loads refund_v2.pv and is marked preset");
ok(fix.check.ok === true, "preset fix re-check passes");
const v2Cli = cli(["check", "examples/provum/refund_v2.pv"]);
assert.deepEqual(stripVolatile(pg.check(v2, "examples/provum/refund_v2.pv")), stripVolatile(v2Cli));
passed++; console.log("PASS", "playground Check JSON matches CLI for refund_v2.pv");

const vd = pg.verifyDiff(v2, "refund_v2.pv");
const vCli = cli(["verify", "examples/provum/refund_v2.pv"]);
const dCli = cli(["diff", "examples/provum/refund_v2.pv"]);
ok(vd.verify.total === 1000 && vd.verify.passed === 815 && vd.verify.pass_rate === 81.5, "verify: 815 / 1000 = 81.50%");
ok(vd.verify.max_steps_used === 99 && vd.verify.budget.steps === 200000, "verify max steps 99 / 200000");
ok(vd.diff.unchanged === 815 && vd.diff.stricter === 17 && vd.diff.looser === 20 && vd.diff.to_manual_review === 126 && vd.diff.other_change === 22, "diff counts 815 / 17 / 20 / 126 / 22");
ok(vd.diff.baseline_sha256 === dCli.baseline_sha256 && vd.diff.candidate_sha256 === dCli.candidate_sha256, "diff bytecode SHA-256 matches CLI");
assert.deepEqual(stripVolatile(vd.verify), stripVolatile({ ...vCli, file: "refund_v2.pv", dataset: "refund_history_1000.jsonl" }));
passed++; console.log("PASS", "playground verify JSON matches CLI aside from file label and elapsed_ms");
const diffCmp = stripVolatile(vd.diff);
const diffCliCmp = stripVolatile(dCli);
diffCliCmp.file = "refund_v2.pv";
assert.deepEqual(diffCmp, diffCliCmp);
passed++; console.log("PASS", "playground diff JSON matches CLI aside from file label and elapsed_ms");
ok(vd.diff.samples.length > 0 && vd.diff.samples[0].id, "diff includes sample changed decisions");

const badVd = pg.verifyDiff(bad, "refund_bad.pv");
ok(badVd.verify.ok === false && badVd.verify.diagnostics.some(d => d.code === "E_CAP_UNDECLARED"), "verify refuses refund_bad.pv with E_CAP_UNDECLARED");

ok(plainSteps.includes("4. Seal &amp; Audit") && plainSteps.includes("5. Wasm &amp; Self-Host"), "guided steps 4 and 5 are present");
ok(!/data-tab="seal" disabled/.test(html) && !/data-tab="wasm" disabled/.test(html), "Seal & Audit and Wasm & Self-Host tabs are enabled");
ok(html.includes("Scalar Kernel Subset (single numeric argument, zero host imports — not full business rules)"), "scalar Wasm subset is labeled honestly");
ok(typeof pg.seal === "function" && typeof pg.auditCurrent === "function" && typeof pg.compileAndRunWasm === "function", "Step 2 playground API is available");

(async () => {
  const refused = await pg.seal(bad, "refund_bad.pv");
  ok(refused.ok === false && refused.code === "E_SEAL_CHECK_FAILED", "Approve & Seal refuses refund_bad.pv after Check fails");

  const sealed = await pg.seal(v2, "refund_v2.pv");
  ok(sealed.ok === true && sealed.sealed === true, "Approve & Seal signs refund_v2.pv");
  ok(sealed.bytecode_bytes === 1938, "sealed bytecode is 1,938 bytes");
  ok(sealed.bytecode_sha256 === "4c5d382dc1fffcca48c6e83b150787ca7fb8ceb50c11756aee43da386d5cf065", "sealed bytecode SHA-256 is 4c5d382d…5cf065");
  ok(sealed.receipt.format === "PROVUM-RECEIPT-1" && sealed.receipt.signature_alg === "ed25519" && typeof sealed.receipt.signature === "string", "receipt is PROVUM-RECEIPT-1 signed with Ed25519");
  ok(sealed.fingerprint === sealed.receipt.signer_pubkey_sha256 && /^[0-9a-f]{64}$/.test(sealed.fingerprint), "public key fingerprint is recorded");
  ok(sealed.gates.check && sealed.gates.verify && sealed.gates.diff, "seal ran Check, Verify and Diff gates");

  const audit = await pg.auditCurrent();
  ok(audit.ok === true && audit.code === "AUDIT PASS", "Audit Receipt returns AUDIT PASS");
  ok(audit.checks.signature && audit.checks.bytecode_hash && audit.checks.dataset_hash && audit.checks.verify_replay && audit.checks.diff_replay, "audit verified signature, hashes and 1,000-record replay");

  const badReceipt = await pg.testModifiedReceipt();
  ok(badReceipt.ok === false && badReceipt.code === "E_AUDIT_BAD_SIGNATURE", "modified receipt fails with E_AUDIT_BAD_SIGNATURE");

  const badPvb = await pg.testModifiedBytecode();
  ok(badPvb.ok === false && badPvb.code === "E_AUDIT_HASH_MISMATCH", "modified bytecode fails with E_AUDIT_HASH_MISMATCH");

  const restored = await pg.restoreValidReceipt();
  ok(restored.ok === true && restored.code === "AUDIT PASS", "Restore Valid Receipt returns AUDIT PASS");

  const wasm = await pg.compileAndRunWasm([-10, 0, 10]);
  ok(wasm.bytes === 407, "live Wasm module is 407 bytes");
  ok(wasm.imports === 0, "Wasm module has zero host imports");
  ok(JSON.stringify(wasm.outputs) === JSON.stringify([4.125, 1.625, 4.125]), "Wasm kernel returns 4.125, 1.625, 4.125");

  console.log("Playground tests passed", passed);
})().catch(err => { console.error(err); process.exit(1); });
