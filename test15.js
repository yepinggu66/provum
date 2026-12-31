"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process"),a=require("node:assert/strict"),crypto=require("node:crypto");
const vm=process.env.PXVM||path.resolve(__dirname,"pxvm.exe");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"px15-"));
const file=n=>path.join(dir,n);
function run(args,status=0,exe=vm){
 const r=cp.spawnSync(exe,args,{cwd:__dirname,windowsHide:true,encoding:"utf8",timeout:30000});
 if(r.error)throw r.error;
 a.equal(r.status,status,args+" "+r.stderr);
 return status?r.stderr:r.stdout
}
const json=(...args)=>JSON.parse(run(args));
try{
 const src="lab/folding.px",out=file("opt.pxb"),input=file("case.px");
 const ir=json("ir",src),opt=json("ir",src,"--opt"),audit=json("audit",src);
 a.equal(ir.format,"PXIR1");a.equal(ir.instructions,57);a.equal(opt.instructions,49);
 a.equal(opt.folded,4);a.equal(audit.execution,false);a.equal(audit.matched,true);
 for(const g of [ir,opt]){
  const starts=new Map(g.blocks.map(b=>[b.entry,b.function]));
  for(const b of g.blocks)for(const next of b.next)a.equal(starts.get(next),b.function);
 }
 run(["opt",src,out]);run(["opt",src,out],1);
 const original=json("json",src),fast=json("json",out);
 a.deepEqual(original.output,fast.output);a.deepEqual(original.traces,fast.traces);a.ok(fast.instructions<original.instructions);
 const t=json("trace",src);a.deepEqual(t.result,original);a.equal(t.trace.length,original.instructions);
 a.ok(t.trace.some(s=>s.function==="cost"&&s.depth===1));
 fs.writeFileSync(input,"let n = 0; while n < 400 { n = n + 1 } print(n)");
 const long=json("trace",input);a.equal(long.trace.length,1500);a.equal(long.truncated,true);
 const bad=[
 ['let x:Int = "oops"',"需要 Int"],["let x = 1; x = true","需要 Int"],
 ["fn f(x:Int)->Bool{return x}","需要 Bool"],["fn f(x:Int){return x} f(false)","需要 Int"],
 ["fn f(x:Int){return x} f()","参数数量错误"],["if 42 { print(1) }","需要 Bool"],
 ["let x=1; let x=2","重复声明"],["print(missing)","未声明变量"],["badCall()","未知函数"]];
 for(const [s,msg] of bad){
  fs.writeFileSync(input,s);a.ok(run(["pxc",input,file("bad.pxb")],1).includes(msg),s);a.ok(!fs.existsSync(file("bad.pxb")))
 }
 for(const [folder,fixture] of [["project","workshop.pxb"],["stdlib","stdlib/measure.pxb"],["panel","native/boot/view.pxb"]]){
  const dst=file(folder+".pxb");run(["pxproject",folder+"/project.json",dst]);a.deepEqual(fs.readFileSync(dst),fs.readFileSync(fixture))
 }
 const copy=file("project");fs.cpSync("project",copy,{recursive:true});
 const manifest=path.join(copy,"project.json"),lock=path.join(copy,"px.lock.json");
 for(const [mutate,msg] of [
  [m=>m.app.imports.plan.version="1.2.0","依赖版本不符"],
  [m=>m.shared.imports.cycle={module:"planning",version:"1.1.0"},"循环依赖"],
  [m=>m.planning.exports=[],"未公开函数"],
  [m=>m.shared.exports.push("absent"),"导出函数不存在"]]){
  const m=JSON.parse(fs.readFileSync("project/project.json")),l=JSON.parse(fs.readFileSync(lock));
  mutate(m.modules);fs.writeFileSync(manifest,JSON.stringify(m));
  l.manifest=crypto.createHash("sha256").update(fs.readFileSync(manifest)).digest("hex");fs.writeFileSync(lock,JSON.stringify(l));
  const err=run(["pxproject",manifest,file("bad.pxb")],1);a.ok(err.includes(msg),err);a.ok(!fs.existsSync(file("bad.pxb")))
 }
 const go=file("curve.go");run(["gen","scalar/curve.px",go]);
 a.deepEqual(fs.readFileSync(go),fs.readFileSync("scalar/curve.go"));
 fs.writeFileSync(input,'fn kernel(x:Int)->Int{print(x); return x}');
 run(["gen",input,file("unsupported.go")],1);a.ok(!fs.existsSync(file("unsupported.go")));
 if(process.platform==="win32"&&process.arch==="x64"){
  const trial=json("trial",src,"policy.json");
  a.equal(trial.matched,true);a.equal(trial.backend,"windows-job");
  a.deepEqual(trial.original,original);a.deepEqual(trial.optimized,fast);
  fs.writeFileSync(file("pin.json"),JSON.stringify({...JSON.parse(fs.readFileSync("policy.json")),pxbSHA256:audit.report.pxbSHA256}));
  a.ok(run(["trial",src,file("pin.json")],1).includes("策略摘要"));
  fs.writeFileSync(input,'print(input("file.test"))');
  a.ok(run(["trial",input,"policy.json"],1).includes("未授权输入"));
  fs.writeFileSync(input,'let k="file.test"; print(input(k))');
  a.ok(run(["trial",input,"policy.json"],1).includes("动态输入"));
  const bin=path.resolve("scalar/Curve.exe"),nums=["-10.0","0.0","10.0","0.125","-999.5"];
  fs.writeFileSync(input,fs.readFileSync("scalar/curve.px","utf8")+"\n"+nums.map(n=>"print(kernel("+n+"))").join("\n"));
  a.deepEqual(run(nums,0,bin).trim().split(/\s+/).map(Number),json("json",input).output.map(Number));run(["NaN"],1,bin)
 }
 console.log("PASS V1.5 PXIR1, audit, trace, 9 diagnostics, 3 projects, 4 module errors, native scalar output",original.instructions,"->",fast.instructions)
}finally{fs.rmSync(dir,{recursive:true,force:true})}
