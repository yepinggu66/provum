"use strict";
const a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process");
const V=require("./pxvm"),project=require("./runtime/project");
process.chdir(__dirname);
const exe=process.env.PXVM||path.resolve("pxvm.exe"),dir=fs.mkdtempSync(path.join(os.tmpdir(),"px12-"));
let passed=0;
const tmp=name=>path.join(dir,name);
const write=(name,data)=>{const f=tmp(name);fs.writeFileSync(f,typeof data==="string"?data:JSON.stringify(data));return f};
function check(args,pattern,deny=false){
 const x=cp.spawnSync(exe,args,{encoding:"utf8",windowsHide:true,timeout:15000,env:{SystemRoot:process.env.SystemRoot||"",PATH:""}});
 if(x.error)throw x.error;
 a.equal(x.status,deny?1:0,args.join(" ")+" "+x.stderr);
 if(deny)a.equal(x.stdout,"");
 a.match(deny?x.stderr:x.stdout,pattern);
 passed++;return x
}
try{
 const src=write("试验.px",'\uFEFF# 中文\r\nlet 价格=3\r\nprint("⚙",价格*2)');
 check(["run",src],/⚙ 6/);
 check(["compile",src,tmp("a.pxb")],/PXB1 OK/);
 check(["compile",src,tmp("a.pxb")],/拒绝覆盖/,true);
 check(["check",write("错.px","let x=1\nlet y: Bool=x")],/2:1.*Bool/,true);
 const requested=write("input.px",'let x=input("file.batch")\nprint(x.budget)');
 const info=JSON.parse(check(["inspect",requested],/file.batch/).stdout);
 a.deepEqual(info.inputs,["file.batch"]);a.equal(info.dynamicInput,false);
 const dynamic=write("dynamic.px",'let n="file.batch"\nprint(input(n))');
 check(["inspect",dynamic],/"dynamicInput":true/);
 for(const [m,ref] of [["project","workshop.pxb"],["stdlib","stdlib/measure.pxb"]]){
  const file=m+"/project.json",out=tmp(m+".pxb");
  check(["project",file,out],/Project OK/);
  const b=fs.readFileSync(out);
  a.deepEqual(b,fs.readFileSync(ref));a.deepEqual(b,Buffer.from(project.build(file).bytes));
  a.deepEqual(V.decode(b).funcs, V.decode(fs.readFileSync(ref)).funcs);
 }
 check(["run",tmp("stdlib.pxb")],/总体标准差 2.8284/);
 fs.cpSync("project",tmp("copy"),{recursive:true});
 fs.appendFileSync(tmp("copy/main.px"),"\n# changed");
 check(["project",tmp("copy/project.json"),tmp("changed.pxb")],/依赖锁不匹配/,true);
 const base=JSON.parse(fs.readFileSync("project/project.json"));
 for(const [fn,expected] of [
  [m=>m.modules.planning.imports.unit.version="8.0.0",/版本不符/],
  [m=>m.modules.shared.imports.bad={module:"planning",version:"1.1.0"},/循环依赖/],
  [m=>m.modules.app.file="../main.px",/路径/],
  [m=>m.modules.planning.exports=[],/未公开/],
  [m=>m.requests=[],/未在清单中/]
 ]){
  const m=structuredClone(base);fn(m);
  check(["lock",write("copy/project.json",m)],expected,true);
 }
 if(process.platform==="win32"){
  const rule={allow:["file.batch"],revoke:[],steps:500000,timeoutMs:4000,pxbSHA256:info.pxbSHA256};
  const policy=write("rule.json",rule);
  const run=(file,policy)=>["safe",file,policy,"--input","workshop.json"];
  a.match(check(run(requested,policy),/4700/).stderr,/windows-job/);
  check(run(src,policy),/摘要不匹配/,true);
  check(run(requested,"policy.json"),/未授权输入/,true);
  check(run(dynamic,"policy.json"),/动态输入/,true);
  check(run("workshop.pxb","workshop-policy.json"),/产量 240/);
  check(run("workshop.pxb","revoked.json"),/未授权输入 device.system/,true);
  check(run("bytecode/capacity.pxb","workshop-policy.json"),/摘要不匹配/,true);
  check(run("bytecode/capacity.pxb","policy.json"),/产量 240/);
  check(run(src,write("bad.json",{...rule,steps:500001})),/预算/,true);
  check(run(src,write("bad.json",{...rule,extra:true})),/未知策略/,true);
  check(run(src,write("bad.json",'{"allow":[],"allow":["a"]}')),/重复/,true);
  check(run(write("loop.px",'print("partial")\nwhile true {}'),write("limited.json",{allow:[],revoke:[],steps:50,timeoutMs:4000})),/步数/,true);
  check(run(write("slow.px",'while true {}'),write("short.json",{allow:[],revoke:[],steps:500000,timeoutMs:1})),/超时/,true);
 }
 console.log("PASS",passed,"compiler, modules, policies and platform tests",process.platform);
}finally{fs.rmSync(dir,{recursive:true,force:true})}
