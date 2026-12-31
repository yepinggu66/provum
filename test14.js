"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const V=require("./pxvm"),P=require("./runtime/project");
const exe=process.env.PXVM||path.resolve(__dirname,"pxvm.exe");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"px14-"));
function call(args,status=0,app=exe){
 const r=cp.spawnSync(app,args,{cwd:__dirname,windowsHide:true,timeout:30000,encoding:"utf8",env:{Path:"",SystemRoot:process.env.SystemRoot||""}});
 if(r.error)throw r.error;
 a.equal(r.status,status,args+" "+r.stderr);
 return r
}
try{
 const compiler="native/boot/compiler.px",seed=fs.readFileSync("native/boot/seed.pxb");
 a.ok(Buffer.from(V.encode(V.compile(fs.readFileSync(compiler,"utf8").replace(/^\uFEFF/,"")))).equals(seed));
 const stages=path.join(tmp,"stages");
 a.match(call(["bootstrap",stages]).stdout,/seed == stage1 == stage2/);
 for(let i=0;i<3;i++)a.ok(fs.readFileSync(path.join(stages,"stage"+i+".pxb")).equals(seed));
 call(["bootstrap",stages],1);
 for(const [i,src] of [compiler,"native/boot/lower.px","examples/sets.px","native/signal.px","panel/lib/series.px"].entries()){
  const out=path.join(tmp,i+".pxb");call(["pxc",src,out]);
  const expected=Buffer.from(V.encode(V.compile(fs.readFileSync(src,"utf8").replace(/^\uFEFF/,""))));
  a.ok(expected.equals(fs.readFileSync(out)));call(["pxc",src,out],1);
  if(i===2)a.match(call(["run",out]).stdout,/\[1, 3, 5\]/);
 }
 a.ok(Buffer.from(P.build("panel/project.json").bytes).equals(fs.readFileSync("native/boot/view.pxb")));
 for(const arch of ["amd64","arm64"]){
  const file="kernel_"+arch+".s",dst=path.join(tmp,file);
  call(["asm","kernel/kernel.px",arch,dst]);
  a.deepEqual(fs.readFileSync(dst),fs.readFileSync("kernel/"+file));
 }
 const bad=path.join(tmp,"bad.px"),output=path.join(tmp,"bad.pxb");
 fs.writeFileSync(bad,"let x = ");call(["pxc",bad,output],1);a.equal(fs.existsSync(output),false);
 if(process.platform==="win32"&&process.arch==="x64"){
  const bin=path.resolve("kernel/Kernel.exe");
  for(const n of [-10000,-1,0,1,10,10000])a.equal(+call([String(n)],0,bin).stdout,n*n+3*n-7);
  call(["10001"],2,bin)
 }
 console.log("PASS V1.4 compiler bootstrap, new files, native lowering and dashboard");
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
