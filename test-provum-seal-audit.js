"use strict";
// Provum Day 3 test suite: keygen, seal --approve, PROVUM-RECEIPT-1,
// cross-engine JS <-> Go audit, .pvb as diff baseline, and tamper detection.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const S = require("./seal.js");

const ROOT = __dirname;
const GO_BIN = path.join(ROOT, "provum-go");
const V2_PV = path.join(ROOT, "examples/provum/refund_v2.pv");
const V1_PV = path.join(ROOT, "examples/provum/refund_v1.pv");
const BAD_PV = path.join(ROOT, "examples/provum/refund_bad.pv");
const DS_1000 = path.join(ROOT, "examples/provum/refund_history_1000.jsonl");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; }
  else { fail++; console.error("FAIL:", name, detail || ""); }
}

function runCLI(engine, args) {
  const res = engine === "js"
    ? spawnSync(process.execPath, [path.join(ROOT, "provum.js"), ...args], { encoding: "utf8" })
    : spawnSync(GO_BIN, args, { encoding: "utf8", env: { ...process.env, PROVUM_CLI: "1" } });
  let json = null;
  if (args.includes("--diag") || args.some(a => a.startsWith("--diag="))) {
    try { json = JSON.parse(res.stdout); } catch (e) {}
  }
  return { code: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "provum-day3-"));
try {
  // 1. Keygen in both JS and Go + overwrite protection
  const jsKeyPrefix = path.join(tmp, "js_reviewer");
  const goKeyPrefix = path.join(tmp, "go_reviewer");
  const wrongKeyPrefix = path.join(tmp, "other_reviewer");

  const kgJs = runCLI("js", ["keygen", "--out", jsKeyPrefix, "--diag", "json"]);
  check("js keygen exits 0", kgJs.code === 0 && kgJs.json && kgJs.json.ok, kgJs.stderr);
  const kgJsNoForce = runCLI("js", ["keygen", "--out", jsKeyPrefix, "--diag", "json"]);
  check("js keygen refuses overwrite without --force", kgJsNoForce.code === 1 && kgJsNoForce.json.diagnostics[0].code === "E_KEY_EXISTS");

  const kgGo = runCLI("go", ["keygen", "--out", goKeyPrefix, "--diag", "json"]);
  check("go keygen exits 0", kgGo.code === 0 && kgGo.json && kgGo.json.ok, kgGo.stderr);
  const kgGoNoForce = runCLI("go", ["keygen", "--out", goKeyPrefix, "--diag", "json"]);
  check("go keygen refuses overwrite without --force", kgGoNoForce.code === 1 && kgGoNoForce.json.diagnostics[0].code === "E_KEY_EXISTS");

  const kgWrong = runCLI("js", ["keygen", "--out", wrongKeyPrefix, "--diag", "json"]);
  check("wrong keypair generated", kgWrong.code === 0);

  const jsPriv = jsKeyPrefix + ".private.pem", jsPub = jsKeyPrefix + ".public.pem";
  const goPriv = goKeyPrefix + ".private.pem", goPub = goKeyPrefix + ".public.pem";
  const wrongPub = wrongKeyPrefix + ".public.pem";

  // 2. Seal refused on check failure (undeclared input)
  for (const eng of ["js", "go"]) {
    const outPvb = path.join(tmp, "bad_" + eng + ".pvb");
    const outRec = path.join(tmp, "bad_" + eng + ".receipt.json");
    const r = runCLI(eng, ["seal", BAD_PV, "--approve", "--key", jsPriv, "--out", outPvb, "--receipt", outRec, "--diag", "json"]);
    check(eng + " seal refuses undeclared input", r.code === 1 && r.json && r.json.code === "E_SEAL_CHECK_FAILED" && r.json.sealed === false, r.stdout);
    check(eng + " seal writes nothing on check fail", !fs.existsSync(outPvb) && !fs.existsSync(outRec));
  }

  // 3. Seal refused on missing declaration header
  const noHeaderPv = path.join(tmp, "noheader.pv");
  fs.writeFileSync(noHeaderPv, "let x = 1 + 2\nprint(x)\n");
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["seal", noHeaderPv, "--approve", "--key", jsPriv, "--out", path.join(tmp, "nh.pvb"), "--receipt", path.join(tmp, "nh.receipt.json"), "--diag", "json"]);
    check(eng + " seal refuses file without declaration header", r.code === 1 && r.json && r.json.diagnostics.some(d => d.code === "E_SEAL_NO_HEADER"), r.stdout);
  }

  // 4. Seal refused on verify failure (pass rate below threshold)
  const strictPv = path.join(tmp, "refund_strict.pv");
  fs.writeFileSync(strictPv, fs.readFileSync(V2_PV, "utf8").replace("require pass >= 80%", "require pass >= 99%"));
  for (const eng of ["js", "go"]) {
    const outPvb = path.join(tmp, "strict_" + eng + ".pvb");
    const outRec = path.join(tmp, "strict_" + eng + ".receipt.json");
    const r = runCLI(eng, ["seal", strictPv, "--dataset", DS_1000, "--baseline", V1_PV, "--approve", "--key", jsPriv, "--out", outPvb, "--receipt", outRec, "--diag", "json"]);
    check(eng + " seal refuses verify failure", r.code === 1 && r.json && r.json.code === "E_SEAL_VERIFY_FAILED" && r.json.sealed === false, r.stdout);
    check(eng + " seal writes nothing on verify fail", !fs.existsSync(outPvb) && !fs.existsSync(outRec));
  }

  // 5. Seal without --approve prints preview and writes nothing
  for (const eng of ["js", "go"]) {
    const outPvb = path.join(tmp, "preview_" + eng + ".pvb");
    const outRec = path.join(tmp, "preview_" + eng + ".receipt.json");
    const r = runCLI(eng, ["seal", V2_PV, "--out", outPvb, "--receipt", outRec, "--diag", "json"]);
    check(eng + " seal preview exits 0 and needs_approval", r.code === 0 && r.json && r.json.ok === true && r.json.sealed === false && r.json.needs_approval === true, r.stdout);
    check(eng + " seal preview writes no files", !fs.existsSync(outPvb) && !fs.existsSync(outRec));
  }

  // 6. Seal --approve in JS (with JS key) and Go (with Go key)
  const jsPvb = path.join(tmp, "v2_js.pvb"), jsRec = path.join(tmp, "v2_js.receipt.json");
  const goPvb = path.join(tmp, "v2_go.pvb"), goRec = path.join(tmp, "v2_go.receipt.json");

  const sealJs = runCLI("js", ["seal", V2_PV, "--approve", "--approver", "Pinggu", "--key", jsPriv, "--out", jsPvb, "--receipt", jsRec, "--diag", "json"]);
  check("js seal --approve succeeds", sealJs.code === 0 && sealJs.json && sealJs.json.ok && sealJs.json.sealed, sealJs.stderr + sealJs.stdout);

  const sealGo = runCLI("go", ["seal", V2_PV, "--approve", "--approver", "Pinggu", "--key", goPriv, "--out", goPvb, "--receipt", goRec, "--diag", "json"]);
  check("go seal --approve succeeds", sealGo.code === 0 && sealGo.json && sealGo.json.ok && sealGo.json.sealed, sealGo.stderr + sealGo.stdout);

  // Byte-for-byte identical .pvb bytecode across JS and Go!
  const jsPvbBytes = fs.readFileSync(jsPvb);
  const goPvbBytes = fs.readFileSync(goPvb);
  check("JS and Go sealed .pvb bytecode are byte-for-byte identical", jsPvbBytes.equals(goPvbBytes), "js=" + jsPvbBytes.length + " go=" + goPvbBytes.length);
  check("JS and Go hashes match (source, bytecode, baseline, dataset)",
    S.canonicalJSON(sealJs.json.receipt.hashes) === S.canonicalJSON(sealGo.json.receipt.hashes),
    JSON.stringify(sealJs.json.receipt.hashes) + " vs " + JSON.stringify(sealGo.json.receipt.hashes));

  // 7. Sealed .pvb works directly as --baseline in provum diff (JS and Go)!
  for (const eng of ["js", "go"]) {
    const diffSelf = runCLI(eng, ["diff", V2_PV, "--baseline", jsPvb, "--dataset", DS_1000, "--diag", "json"]);
    check(eng + " diff using sealed .pvb as --baseline succeeds with 1000 unchanged",
      diffSelf.code === 0 && diffSelf.json && diffSelf.json.ok && diffSelf.json.unchanged === 1000 && diffSelf.json.errors === 0,
      diffSelf.stdout);
  }

  // 8. 4-way cross-engine audit matrix (JS->JS, JS->Go, Go->Go, Go->JS)
  const matrix = [
    ["js->js", "js", jsRec, jsPub, jsPvb],
    ["js->go", "go", jsRec, jsPub, jsPvb],
    ["go->go", "go", goRec, goPub, goPvb],
    ["go->js", "js", goRec, goPub, goPvb],
  ];
  for (const [label, eng, rec, pub, pvb] of matrix) {
    const r = runCLI(eng, ["audit", rec, "--pub", pub, "--pvb", pvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check("cross-engine audit " + label + " PASS",
      r.code === 0 && r.json && r.json.ok === true &&
      r.json.checks.signature === true && r.json.checks.bytecode_hash === true &&
      r.json.checks.dataset_hash === true && r.json.checks.baseline_hash === true &&
      r.json.checks.verify_replay === true && r.json.checks.diff_replay === true,
      r.stdout + r.stderr);
  }

  // Cross-key usage: JS seals with Go-generated key, Go audits; Go seals with JS-generated key, JS audits
  const xPvb1 = path.join(tmp, "x1.pvb"), xRec1 = path.join(tmp, "x1.receipt.json");
  const xPvb2 = path.join(tmp, "x2.pvb"), xRec2 = path.join(tmp, "x2.receipt.json");
  check("js seals with go-generated key", runCLI("js", ["seal", V2_PV, "--approve", "--key", goPriv, "--out", xPvb1, "--receipt", xRec1, "--diag", "json"]).code === 0);
  check("go audits js-sealed (go-key) receipt", runCLI("go", ["audit", xRec1, "--pub", goPub, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]).code === 0);
  check("go seals with js-generated key", runCLI("go", ["seal", V2_PV, "--approve", "--key", jsPriv, "--out", xPvb2, "--receipt", xRec2, "--diag", "json"]).code === 0);
  check("js audits go-sealed (js-key) receipt", runCLI("js", ["audit", xRec2, "--pub", jsPub, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]).code === 0);

  // 9. Tamper detection (tested on BOTH JS and Go!)
  // 9a. Tamper receipt verify.passed (815 -> 816)
  const tampRec1 = path.join(tmp, "tamp_verify.receipt.json");
  const rObj1 = JSON.parse(fs.readFileSync(jsRec, "utf8"));
  rObj1.verify.passed = 816;
  fs.writeFileSync(tampRec1, JSON.stringify(rObj1, null, 2));
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", tampRec1, "--pub", jsPub, "--pvb", jsPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " detects tampered verify.passed -> E_AUDIT_BAD_SIGNATURE", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_BAD_SIGNATURE", r.stdout);
  }

  // 9b. Tamper receipt approver
  const tampRec2 = path.join(tmp, "tamp_approver.receipt.json");
  const rObj2 = JSON.parse(fs.readFileSync(goRec, "utf8"));
  rObj2.approver = "Evil";
  fs.writeFileSync(tampRec2, JSON.stringify(rObj2, null, 2));
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", tampRec2, "--pub", goPub, "--pvb", goPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " detects tampered approver -> E_AUDIT_BAD_SIGNATURE", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_BAD_SIGNATURE", r.stdout);
  }

  // 9c. Wrong public key
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", jsRec, "--pub", wrongPub, "--pvb", jsPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " rejects wrong public key -> E_AUDIT_BAD_SIGNATURE", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_BAD_SIGNATURE", r.stdout);
  }

  // 9d. Private key passed to --pub
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", jsRec, "--pub", jsPriv, "--pvb", jsPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " rejects private key passed to --pub -> E_KEY", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_KEY", r.stdout);
  }

  // 9e. Tamper 1 byte of .pvb bytecode
  const tampPvb = path.join(tmp, "tamp.pvb");
  const pvbMut = Buffer.from(jsPvbBytes);
  pvbMut[pvbMut.length - 1] ^= 0xff;
  fs.writeFileSync(tampPvb, pvbMut);
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", jsRec, "--pub", jsPub, "--pvb", tampPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " detects tampered .pvb -> E_AUDIT_HASH_MISMATCH", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_HASH_MISMATCH", r.stdout);
  }

  // 9f. Tamper 1 byte of dataset
  const tampDs = path.join(tmp, "tamp_history.jsonl");
  fs.writeFileSync(tampDs, fs.readFileSync(DS_1000, "utf8") + "\n");
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", jsRec, "--pub", jsPub, "--pvb", jsPvb, "--history", tampDs, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " detects tampered dataset -> E_AUDIT_HASH_MISMATCH", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_HASH_MISMATCH", r.stdout);
  }

  // 9g. Tamper 1 byte of baseline
  const tampBase = path.join(tmp, "tamp_v1.pv");
  fs.writeFileSync(tampBase, fs.readFileSync(V1_PV, "utf8") + "# tampered\n");
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", jsRec, "--pub", jsPub, "--pvb", jsPvb, "--history", DS_1000, "--baseline", tampBase, "--diag", "json"]);
    check(eng + " detects tampered baseline -> E_AUDIT_HASH_MISMATCH", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_HASH_MISMATCH", r.stdout);
  }

  // 9h. Dishonest signer (valid Ed25519 signature over forged verify.passed count) -> E_AUDIT_REPLAY_MISMATCH
  const forgedRec = path.join(tmp, "forged_replay.receipt.json");
  const forgedObj = JSON.parse(fs.readFileSync(jsRec, "utf8"));
  forgedObj.verify.passed = 999;
  delete forgedObj.signature;
  const privKey = crypto.createPrivateKey(fs.readFileSync(jsPriv, "utf8"));
  forgedObj.signature = crypto.sign(null, S.signingBytes(forgedObj), privKey).toString("base64");
  fs.writeFileSync(forgedRec, JSON.stringify(forgedObj, null, 2));
  for (const eng of ["js", "go"]) {
    const r = runCLI(eng, ["audit", forgedRec, "--pub", jsPub, "--pvb", jsPvb, "--history", DS_1000, "--baseline", V1_PV, "--diag", "json"]);
    check(eng + " detects forged stats even with valid signature -> E_AUDIT_REPLAY_MISMATCH", r.code === 1 && r.json && r.json.diagnostics[0].code === "E_AUDIT_REPLAY_MISMATCH", r.stdout);
  }

  console.log("Provum Day 3 seal & audit tests: " + pass + " passed, " + fail + " failed");
  if (fail > 0) process.exit(1);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
