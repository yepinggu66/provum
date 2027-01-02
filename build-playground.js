#!/usr/bin/env node
"use strict";
// Reproducible builder for the offline Provum browser Playground.
// Embeds the real JS compiler/VM, header preprocessor, history engine and demo files
// into a single HTML file. No network access.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = __dirname;
const srcDir = path.join(root, "playground", "src");
const outFile = path.join(root, "playground", "index.html");

function read(p) { return fs.readFileSync(p, "utf8"); }
function sha(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

const modules = [
  ["px-core", "px-core.js"],
  ["pxvm", "pxvm.js"],
  ["header", "header.js"],
  ["history", "history.js"],
  ["pxwasm", "pxwasm.js"],
];
const embedded = [
  "refund_bad.pv",
  "refund_v1.pv",
  "refund_v2.pv",
  "refund_history_1000.jsonl",
];
const extraText = [
  ["wasm.px", path.join(root, "native", "boot", "wasm.px")],
  ["curve.px", path.join(root, "scalar", "curve.px")],
];

const files = {};
for (const name of embedded) {
  const p = path.join(root, "examples", "provum", name);
  files["/playground/" + name] = read(p);
}
for (const [name, p] of extraText) files["/playground/" + name] = read(p);

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const moduleSrc = modules.map(([name, file]) => {
  const body = read(path.join(root, file));
  return "__provumDefine(" + JSON.stringify("/provum/" + name) + ", function(require, module, exports) {\n" + body + "\n});";
}).join("\n");

const runtime = read(path.join(srcDir, "runtime.js"));
const app = read(path.join(srcDir, "app.js")) + "\n" + read(path.join(srcDir, "step2.js")) + "\n" + read(path.join(srcDir, "impact.js")) + "\n" + read(path.join(srcDir, "story.js")) + "\n" + read(path.join(srcDir, "translate.js")) + "\n" + read(path.join(srcDir, "preview.js"));
const css = read(path.join(srcDir, "style.css")) + "\n" + read(path.join(srcDir, "preview.css"));
let html = read(path.join(srcDir, "index.template.html"));

const banner = "<!-- Provum Playground Step 2. Built by build-playground.js. Offline, zero external requests. -->\n";
const runtimeBlock = "globalThis.__PROVUM_FILES__ = " + safeJson(files) + ";\n" + runtime + "\n" + moduleSrc;

html = html.replace("/*PROVUM_CSS*/", () => css);
html = html.replace("/*PROVUM_RUNTIME*/", () => runtimeBlock);
html = html.replace("/*PROVUM_APP*/", () => app);
html = banner + "<!--\n" + read(path.join(root, "LICENSE")).trim() + "\n-->\n" + html;

if (/https?:\/\//i.test(html.replace(/http:\/\/www\.w3\.org/g, ""))) {
  // Allow none. Fail if a remote URL slipped in.
  const hits = html.match(/https?:\/\/[^\s"'<>]+/g) || [];
  if (hits.length) {
    console.error("refusing to write playground with external URLs: " + hits.slice(0, 5).join(", "));
    process.exit(1);
  }
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html);
const st = fs.statSync(outFile);
console.log("wrote " + path.relative(root, outFile));
console.log("bytes " + st.size);
console.log("sha256 " + sha(fs.readFileSync(outFile)));
for (const name of embedded) console.log("embedded " + name + " " + Buffer.byteLength(files["/playground/" + name]) + " bytes");
