"use strict";
(function (global) {
  const FILES = global.__PROVUM_FILES__ || {};
  const enc = new TextEncoder();

  function toBytes(data) {
    if (data == null) return new Uint8Array();
    if (typeof data === "string") return enc.encode(data);
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (Array.isArray(data)) return Uint8Array.from(data);
    throw new Error("unsupported buffer input");
  }

  const BufferShim = {
    from(data, encoding) {
      if (typeof data === "string" && encoding && encoding !== "utf8" && encoding !== "utf-8") {
        throw new Error("unsupported encoding " + encoding);
      }
      return toBytes(data);
    },
    isBuffer(x) { return x instanceof Uint8Array; },
  };
  if (typeof global.Buffer === "undefined") global.Buffer = BufferShim;

  if (typeof global.process === "undefined") global.process = {};
  if (!global.process.hrtime) {
    global.process.hrtime = function () { return [0, 0]; };
  }
  if (!global.process.hrtime.bigint) {
    global.process.hrtime.bigint = function () {
      const now = (global.performance && performance.now) ? performance.now() : Date.now();
      return BigInt(Math.round(now * 1e6));
    };
  }

  // Minimal synchronous SHA-256 (hex), matching node:crypto for the byte inputs used here.
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  function sha256Hex(input) {
    const bytes = toBytes(input);
    const bitLen = bytes.length * 8;
    const withOne = bytes.length + 1;
    const pad = (withOne % 64 <= 56) ? (56 - (withOne % 64)) : (120 - (withOne % 64));
    const total = withOne + pad + 8;
    const buf = new Uint8Array(total);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    view.setUint32(total - 8, hi);
    view.setUint32(total - 4, lo);
    let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    const w = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i-15], 7) ^ rotr(w[i-15], 18) ^ (w[i-15] >>> 3);
        const s1 = rotr(w[i-2], 17) ^ rotr(w[i-2], 19) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
      }
      let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h=g; g=f; f=e; e=(d + t1) >>> 0; d=c; c=b; b=a; a=(t1 + t2) >>> 0;
      }
      h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
      h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
    }
    return [h0,h1,h2,h3,h4,h5,h6,h7].map(x => x.toString(16).padStart(8, "0")).join("");
  }

  const cryptoShim = {
    createHash(alg) {
      if (String(alg).toLowerCase() !== "sha256") throw new Error("only sha256 is available in the playground");
      const chunks = [];
      return {
        update(data) { chunks.push(toBytes(data)); return this; },
        digest(fmt) {
          let n = 0;
          for (const c of chunks) n += c.length;
          const all = new Uint8Array(n);
          let o = 0;
          for (const c of chunks) { all.set(c, o); o += c.length; }
          const hex = sha256Hex(all);
          if (!fmt || fmt === "hex") return hex;
          throw new Error("only hex digest is available in the playground");
        },
      };
    },
  };

  function norm(p) {
    p = String(p).replace(/\\/g, "/");
    const abs = p.startsWith("/");
    const parts = [];
    for (const part of p.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (parts.length && parts[parts.length - 1] !== "..") parts.pop(); else if (!abs) parts.push(".."); }
      else parts.push(part);
    }
    return (abs ? "/" : "") + parts.join("/");
  }
  const pathShim = {
    sep: "/",
    isAbsolute(p) { return String(p).startsWith("/") || /^[A-Za-z]:[\\/]/.test(String(p)); },
    join() { return norm(Array.from(arguments).filter(Boolean).join("/")); },
    resolve() {
      let out = "";
      for (const p of arguments) {
        if (!p) continue;
        out = pathShim.isAbsolute(p) ? String(p) : (out ? out + "/" + p : String(p));
      }
      if (!pathShim.isAbsolute(out)) out = "/playground/" + out;
      return norm(out);
    },
    dirname(p) {
      const n = norm(p);
      const i = n.lastIndexOf("/");
      if (i < 0) return ".";
      if (i === 0) return "/";
      return n.slice(0, i);
    },
    extname(p) {
      const base = norm(p).split("/").pop();
      const i = base.lastIndexOf(".");
      return i <= 0 ? "" : base.slice(i);
    },
    basename(p) { return norm(p).split("/").pop(); },
  };

  function lookup(file) {
    const n = norm(file);
    if (Object.prototype.hasOwnProperty.call(FILES, n)) return FILES[n];
    const base = pathShim.basename(n);
    if (Object.prototype.hasOwnProperty.call(FILES, base)) return FILES[base];
    const alt = "/playground/" + base;
    if (Object.prototype.hasOwnProperty.call(FILES, alt)) return FILES[alt];
    return undefined;
  }
  const fsShim = {
    existsSync(file) { return lookup(file) !== undefined; },
    readFileSync(file, encoding) {
      const hit = lookup(file);
      if (hit === undefined) {
        const err = new Error("ENOENT: no such file or directory, open '" + file + "'");
        err.code = "ENOENT";
        throw err;
      }
      const bytes = typeof hit === "string" ? enc.encode(hit) : toBytes(hit);
      if (encoding === "utf8" || encoding === "utf-8") return new TextDecoder("utf-8").decode(bytes);
      return bytes;
    },
    writeFileSync(file, data) { FILES[norm(file)] = typeof data === "string" ? data : toBytes(data); },
  };

  const registry = Object.create(null);
  const cache = Object.create(null);
  function define(name, factory) { registry[name] = factory; }
  function resolveName(from, name) {
    if (name.startsWith("node:")) return name;
    if (name.startsWith("./") || name.startsWith("../")) {
      const base = from ? pathShim.dirname(from) : "/provum";
      return norm(base + "/" + name);
    }
    return name;
  }
  function reqFrom(from) {
    return function (name) {
      const id = resolveName(from, name);
      if (id === "node:fs" || id === "fs") return fsShim;
      if (id === "node:path" || id === "path") return pathShim;
      if (id === "node:crypto" || id === "crypto") return cryptoShim;
      const key = id.replace(/\.js$/, "");
      if (cache[key]) return cache[key].exports;
      const factory = registry[key] || registry[key + ".js"] || registry[id];
      if (!factory) throw new Error("module not found: " + name + " from " + from);
      const module = { exports: {} };
      cache[key] = module;
      factory(reqFrom(key), module, module.exports);
      return module.exports;
    };
  }

  global.__provumDefine = define;
  global.__provumRequire = reqFrom("/provum/index.js");
  global.__provumFS = fsShim;
  global.__provumSha256 = sha256Hex;
  global.__provumFiles = FILES;
})(typeof globalThis !== "undefined" ? globalThis : this);
