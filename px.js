#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process"),px=require("./px-core");
const vm=require("./pxvm");
function main(args){
 const [mode,file,extra,...other]=args;
 if(mode==="wasm"){
  if(!file||!extra||other.length||!/\.px$/i.test(file)||!/\.wasm$/i.test(extra))throw Error("node px.js wasm FILE.px NEW.wasm");
  if(fs.statSync(file).size>524288)throw Error("源码过大");
  const read=f=>new TextDecoder("utf-8",{fatal:true}).decode(fs.readFileSync(f));
  const {bytes}=require("./pxwasm")(px,vm,read(path.join(__dirname,"native/boot/wasm.px")),read(file));
  fs.writeFileSync(extra,bytes,{flag:"wx"});
  console.log("Wasm",bytes.length,"bytes",extra);return
 }
 if(mode==="--version"){console.log(px.version);return}
 if(["bundle","keygen","sign","signed","isolated"].includes(mode)){
  require("./secure").cli(args).catch(e=>{console.error(e.message);process.exitCode=2});return
 }
 if(mode==="replay"||mode==="watch"){
  require("./replay/cli").cli(args).catch(e=>{console.error(e.message);process.exitCode=2});return
 }
 if(["shadow","propose","endorse"].includes(mode)){
  require("./guard/cli").cli(args).catch(e=>{console.error(e.message);process.exitCode=2});return
 }
 if(["lock","project","publish","deploy","tour"].includes(mode)){
  require("./runtime/release").cli(args).catch(e=>{console.error(e.message);process.exitCode=2});return
 }
 if(mode==="legacy"){
  if(!file||!extra||other.length)throw Error("node px.js legacy program.px new_directory");
  const cwd=path.join(__dirname,"legacy04");
  const input=path.resolve(file),out=path.resolve(extra);
  if(!fs.statSync(input).isFile())throw Error("missing input");
  fs.mkdirSync(out);
  const first=path.join(out,"results"),next=path.join(out,"followup");
  for(const a of [["search.js",input,first],["evaluate.js",first],["confirm.js",first,next],["stress.js",next]]){
   const child=cp.spawnSync(process.execPath,a,{cwd,stdio:"inherit",windowsHide:true});
   if(child.error||child.status!==0)throw Error("V0.4 failed: "+a[0])
  }
  return
 }
 const modes=["run","interpret","check","ast","tokens","json","compile","verify","disasm","trace","compare"];
 if(!modes.includes(mode)||!file||other.length||(extra!==undefined&&mode!=="compile")){
  console.log("PX 1.6 | node px.js wasm FILE.px NEW.wasm\n          node px.js tour\n          node px.js lock project.json [--update]\n          node px.js project project.json output.pxb\n          node px.js publish project.json private.pem output.pxr\n          node px.js deploy app.pxr trusted-policy.json\n          node px.js shadow --demo|--local|--stream|file.json [--approved rule.json rule.sig public.pem]\n         node px.js propose --demo|file.json new.json\n         node px.js endorse rule.json private.pem new.sig --approve\n         node px.js replay --demo|--local|events.json [--high review|block] [--out report.json]\n         node px.js watch [--high review|block] [--after seq]\n         node px.js bundle manifest.json new.pxb\n         node px.js keygen prefix | sign file.pxb private.pem new.sig\n         node px.js signed file.pxb file.sig public.pem [grants.json]\n         node px.js isolated file.pxb [grants.json]\n        | node px.js compile file.px [new.pxb]\n         node px.js run|verify|disasm|trace|json file.pxb\n         node px.js run|interpret|compare|check|tokens|ast|json|disasm|trace file.px\n         node px.js legacy legacy04/research.px new_directory");
  if(mode!=="--help")process.exitCode=2;return
 }
 const binary=/\.pxb$/i.test(file);
 if(binary&&!["run","verify","disasm","trace","json"].includes(mode))throw Error("此命令需要 .px 源码");
 if(!binary&&mode==="verify")throw Error("verify 需要 .pxb 文件");
 if(fs.statSync(file).size>(binary?5800000:524288))throw Error("文件过大");
 const src=binary?"":fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"");
 try{
  if(mode==="tokens"){console.log(JSON.stringify(px.lex(src),null,2));return}
  if(mode==="ast"){console.log(JSON.stringify(px.parse(src),null,2));return}
  if(mode==="interpret"){for(const s of px.run(src).output)console.log(s);return}
  const m=binary?vm.decode(fs.readFileSync(file)):vm.compile(src);
  if(mode==="check"||mode==="verify"){console.log("OK",vm.verify(m));return}
  if(mode==="compile"){
   const out=extra||file.replace(/\.px$/i,"")+".pxb";
   if(!/\.pxb$/i.test(out))throw Error("输出扩展名必须为 .pxb");
   const bytes=vm.encode(m);vm.decode(bytes);
   fs.writeFileSync(out,bytes,{flag:"wx"});console.log(out,bytes.length,"bytes");return
  }
  if(mode==="disasm"){console.log(vm.disassemble(m));return}
  const trace=[];
  const result=vm.execute(m,mode==="trace"?{trace:event=>{if(trace.length<5000)trace.push(event)}}:{});
  if(mode==="compare"){
   const ref=px.run(src),raw=vm.load(vm.encode(m));
   for(const r of [result,raw])for(const key of ["output","traces"])require("node:assert/strict").deepEqual(r[key],ref[key]);
   console.log("MATCH",result.instructions,"instructions");return
  }
  if(mode==="json"||mode==="trace")console.log(JSON.stringify(mode==="trace"?{...result,trace}:result,null,2));
  else for(const s of result.output)console.log(s)
 }catch(e){
  if(!(e instanceof px.PXError))throw e;
  console.error(binary?file+":"+e.at.line+":"+e.at.col+"  "+e.message:px.diagnostic(e,src,file));process.exitCode=1
 }
}
try{main(process.argv.slice(2))}catch(e){console.error(e.message);process.exitCode=2}
