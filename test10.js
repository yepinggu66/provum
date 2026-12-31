"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),os=require("node:os"),http=require("node:http");
const J=require("./runtime/project"),B=require("./runtime/broker"),R=require("./runtime/release"),V=require("./pxvm");
const project=J.build("project/project.json"),keys=crypto.generateKeyPairSync("ed25519"),raw=R.pack(project,keys.privateKey);
const grants=require("./project/resources.json");
const trust={...R.trustFor(project,raw),resources:grants};
function scratch(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),"px10-"));
 const p=file=>path.join(base,file);
 for(const f of ["main.px","project.json","px.lock.json","batch.json"])fs.copyFileSync("project/"+f,p(f));
 fs.mkdirSync(p("lib"));
 for(const f of ["planning","billing","shared"])fs.copyFileSync("project/lib/"+f+".px",p("lib/"+f+".px"));
 t.after(()=>{
  for(const f of fs.readdirSync(p("lib")))fs.unlinkSync(p("lib/"+f));
  fs.rmdirSync(p("lib"));
  for(const f of fs.readdirSync(base))fs.unlinkSync(p(f));
  fs.rmdirSync(base)
 });
 return {base,p,file:p("project.json"),modify:fn=>{const data=JSON.parse(fs.readFileSync(p("project.json"),"utf8"));fn(data);fs.writeFileSync(p("project.json"),JSON.stringify(data))}}
}
test("namespaced modules, private duplicate names, shared dependency",()=>{
 a.equal(project.origins.length,4);
 a.deepEqual(V.load(project.bytes,{grants:{"file.batch":{budget:4230,maxLines:15},"device.system":{platform:"px",arch:"demo"}}}).output,["线路 9 产量 210 成本 4230","平台 px demo"])
});
test("manifest change invalidates lock",t=>{
 const s=scratch(t);s.modify(m=>m.version="1.0.1");a.throws(()=>J.build(s.file),/锁不匹配/)
});
test("content lock, opt-in updates",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("lib/shared.px"),"\n# test");
 a.throws(()=>J.build(s.file),/锁不匹配/);a.throws(()=>J.lock(s.file),/EEXIST/);
 J.lock(s.file,true);a.notEqual(J.build(s.file).lockHash,project.lockHash)
});
test("cycle",t=>{
 const s=scratch(t);s.modify(m=>m.modules.shared.imports.a={module:"planning",version:"1.1.0"});a.throws(()=>J.resolve(s.file),/循环/)
});
test("version mismatch",t=>{
 const s=scratch(t);s.modify(m=>m.modules.app.imports.plan.version="1.0.0");a.throws(()=>J.resolve(s.file),/版本不符/)
});
test("unknown dependency",t=>{
 const s=scratch(t);s.modify(m=>m.modules.app.imports.plan.module="invalid");a.throws(()=>J.resolve(s.file),/未知模块/)
});
test("undeclared alias",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("main.px"),"\nother.total(1)");a.throws(()=>J.lock(s.file,true),/未导入/)
});
test("private functions are not exported",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("main.px"),"\nprint(plan.factor())");a.throws(()=>J.lock(s.file,true),/未公开/)
});
test("library cannot read main globals",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("lib/shared.px"),"\nfn other(){return job}");a.throws(()=>J.lock(s.file,true),/未声明变量/)
});
test("module has no top-level side effects",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("lib/shared.px"),'\nprint(1)');a.throws(()=>J.lock(s.file,true),/库只允许/)
});
test("cannot use generated internal name",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("main.px"),'\n__pxm0_positive(1)');a.throws(()=>J.lock(s.file,true),/未声明/)
});
test("dynamic resource names fail at build",t=>{
 const s=scratch(t);fs.appendFileSync(s.p("main.px"),'\ninput("file."+"batch")');a.throws(()=>J.lock(s.file,true),/常量/)
});
test("confined resource paths",()=>{
 for(const p of ["../out","/absolute","D:/data","lib/../batch.json","foo:bar","NUL","CON.txt"])a.throws(()=>J.relative("project",p))
});
test("file and device read",async()=>{
 const out=await B.collect(project.requests,grants,"project");a.equal(out["file.batch"].budget,4700);a.equal(out["device.system"].arch,process.arch);
 const cpu=await B.collect(["device.cpu"],{"device.cpu":{kind:"device",metric:"cpu"}},"project");a.ok(cpu["device.cpu"].parallelism>=1)
});
test("missing grants, wrong types and unknown device fail",async()=>{
 await a.rejects(B.collect(project.requests,{},"project"),/未授权/);
 await a.rejects(B.collect(["file.data"],{"file.data":{kind:"device",metric:"cpu"}},"project"),/类型/);
 await a.rejects(B.collect(["device.hw"],{"device.hw":{kind:"device",metric:"write"}},"project"),/设备/)
});
test("refuse oversized file",async t=>{
 const s=scratch(t);fs.writeFileSync(s.p("batch.json"),"x".repeat(65537));
 await a.rejects(B.collect(project.requests,grants,s.base),/过大/)
});
test("plain external HTTP and embedded credentials not allowed",()=>{
 for(const url of ["http://example.org","https://user@example.org/","file:///anything"])
  a.throws(()=>B.plan(["net.x"],{"net.x":{kind:"net",url}},"."),/只允许/)
});
test("fixed JSON GET, no redirect or partial authorization",async()=>{
 let count=0;
 const s=http.createServer((q,r)=>{
  count++;a.equal(q.method,"GET");a.equal(q.headers.cookie,undefined);
  if(q.url==="/redirect"){r.writeHead(302,{Location:"/data"});r.end();return}
  r.setHeader("Content-Type","application/json");r.end(JSON.stringify({value:q.url==="/big"?"x".repeat(66000):41}))
 });
 await new Promise((ok,no)=>s.once("error",no).listen(0,"127.0.0.1",ok));
 try{
  const root="http://127.0.0.1:"+s.address().port;
  const access=(url,names=["net.x"])=>B.collect(names,{"net.x":{kind:"net",url:root+url}},".");
  await a.rejects(access("/data",["net.x","device.other"]),/未授权/);a.equal(count,0);
  a.equal((await access("/data"))["net.x"].value,41);
  await a.rejects(access("/redirect"),/不可用/);await a.rejects(access("/big"),/不可用/);a.equal(count,3)
 }finally{s.close();s.closeAllConnections()}
});
test("authentic release",()=>a.equal(R.verify(raw,trust,keys.publicKey).name,"Workshop"));
test("wrong signer",()=>a.throws(()=>R.verify(raw,trust,crypto.generateKeyPairSync("ed25519").publicKey),/签名/));
test("revocation",()=>a.throws(()=>R.verify(raw,{...trust,revoked:[R.keyId(keys.publicKey)]},keys.publicKey),/吊销/));
test("no downgrade, lock mismatch or unpinned release",()=>{
 for(const change of [{version:"0.9.0"},{lockHash:"none"},{releaseSHA256:""}])a.throws(()=>R.verify(raw,{...trust,...change},keys.publicKey))
});
test("altered capabilities fail even when release digest is changed",()=>{
 const o=JSON.parse(raw),m=JSON.parse(Buffer.from(o.payload,"base64"));m.requests.push("net.extra");
 o.payload=Buffer.from(JSON.stringify(m)).toString("base64");const bad=Buffer.from(JSON.stringify(o));
 a.throws(()=>R.verify(bad,{...trust,releaseSHA256:J.digest(bad)},keys.publicKey),/签名无效/)
});
test("unsigned package refused",()=>a.throws(()=>R.verify(Buffer.from("{}"),trust,keys.publicKey),/发布包/));
test("restricted process launched only with grants",async()=>{
 await a.rejects(R.launch(raw,{...trust,resources:{}},keys.publicKey,"project"),/未授权/);
 const r=await R.launch(raw,trust,keys.publicKey,"project");
 a.notEqual(r.pid,process.pid);a.equal(r.permissions,true);a.equal(r.backend,process.platform==="win32"?"windows-job":"unix-rlimit");a.match(r.output[0],/240/)
});
test("step limit in subprocess",()=>{
 const raw=Buffer.from(V.encode(V.compile("while true {}"))).toString("base64");
 a.throws(()=>R.isolate(raw,{}),/步数/)
});
test("mapped source diagnostic in a signed project",async t=>{
 const s=scratch(t);fs.writeFileSync(s.p("batch.json"),'{"budget":0,"maxLines":15}');
 await a.rejects(R.launch(raw,trust,keys.publicKey,s.base),/main\.px:3:/)
});
test("prepared calls, argument order and budget equivalence",()=>{
 for(const src of ["fn f(){return 5} print(f())","fn f(a,b,c){return a-b*c} print(f(7,2,3))","print(1,2,3,4)","fn f(a,b){return b-a} print(f(1,2))"]){
  const mod=V.compile(src),r=V.execute(mod);const fast=V.prepare(V.encode(mod));
  a.deepEqual(fast(),r);a.throws(()=>fast({steps:r.steps-1}),/步数/)
 }
});
