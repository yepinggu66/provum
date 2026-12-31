"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),crypto=require("node:crypto"),http=require("node:http");
const P=require("./px-core"),V=require("./pxvm"),S=require("./secure"),D=require("./dashboard");
const {snapshot,grantsFor,report}=require("./sentry/schema");
const fixture=JSON.parse(fs.readFileSync("sentry/example.json","utf8").replace(/^\uFEFF/,""));
const raw=fs.readFileSync("sentry/review.pxb"),run=V.prepare(raw),src='print(input("case").n)';
const env={grants:{case:{n:1.5}}};
function evaluate(data,threshold){
 const s=snapshot(data,threshold);return report(run({grants:grantsFor(s)}).output,s)
}
for(const [name,engine] of [["ast",P],["vm",V]]){
 test(name+" grants",()=>a.deepEqual(engine.run(src,env).output,["1.5"]));
 test(name+" default deny",()=>a.throws(()=>engine.run(src),/未授权/));
 test(name+" inherited grant denied",()=>a.throws(()=>engine.run(src,{grants:Object.create(env.grants)}),/未授权/));
 test(name+" reject unsafe input",()=>a.throws(()=>engine.run(src,{grants:{case:{n:Infinity}}}),/有限/));
 test(name+" depth limit",()=>{let v={};for(let i=0;i<40;i++)v={v};a.throws(()=>engine.run(src,{grants:{case:v}}),/层级/)})
}
test("module reproducibility",()=>a.deepEqual(Buffer.from(S.bundle("sentry/bundle.json")),raw));
test("function-only modules and filename constraints",()=>{
 const path=require("node:path"),base=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"px07-"));
 const m=path.join(base,"test.json"),m2=path.join(base,"lib.px");
 try{
  fs.writeFileSync(m2,"print(1)");
  for(const [modules,msg] of [[["../lib.px"],/模块名/],[["lib.px"],/仅允许/]]){
   fs.writeFileSync(m,JSON.stringify({modules,main:"main.px"}));a.throws(()=>S.link(m),msg)
  }
 }finally{fs.unlinkSync(m);fs.unlinkSync(m2);fs.rmdirSync(base)}
});
test("prepared execution keeps grants private per run",()=>{
 const bytes=V.encode(V.compile(src)),exec=V.prepare(bytes);
 bytes.fill(0);a.deepEqual(exec(env).output,["1.5"]);a.throws(()=>exec(),/未授权/)
});
test("worker and signed bytecode",async()=>{
 const keys=crypto.generateKeyPairSync("ed25519");
 const pub=k=>k.export({type:"spki",format:"pem"}),publicKey=pub(keys.publicKey);
 const sig=S.sign(raw,keys.privateKey.export({type:"pkcs8",format:"pem"}));
 const opt={grants:grantsFor(snapshot(fixture))};
 a.deepEqual((await S.signed(raw,sig,publicKey,opt)).output,run(opt).output);
 const other=pub(crypto.generateKeyPairSync("ed25519").publicKey);
 a.throws(()=>S.signed(raw,sig,other,opt),/签名验证失败/);
 const bad=Buffer.from(raw);bad[bad.length-1]^=1;
 a.throws(()=>S.signed(bad,sig,publicKey,opt),/签名验证失败/);
 sig[0]^=1;a.throws(()=>S.signed(raw,sig,publicKey,opt),/签名验证失败/)
});
test("worker denies missing grants",()=>a.rejects(S.isolate(raw),/未授权/));
test("worker budget",()=>a.rejects(S.isolate(raw,{steps:1}),/步数/));
test("worker timeout",()=>a.rejects(S.isolate(V.encode(V.compile("while true {}")),{timeout:1}),/超时/));
test("worker oversize",()=>a.throws(()=>S.isolate(raw,{grants:{x:"a".repeat(262145)}}),/过大/));
test("demo",()=>a.deepEqual(evaluate(fixture),{status:"URGENT",total:6,blocked:1,redacted:1,pending:3,urgent:2,slow:2,unknown:0,order:[1,2,0]}));
test("threshold equality",()=>a.equal(evaluate(fixture,142).slow,1));
test("ledger takes priority",()=>a.equal(evaluate({...fixture,chain_valid:false}).status,"CHECK_LEDGER"));
test("missing status",()=>a.throws(()=>evaluate({...fixture,chain_valid:null}),/账本/));
test("unknown severity prioritized",()=>a.equal(evaluate({...fixture,pending:[{}]}).urgent,1));
test("empty window",()=>a.equal(evaluate({chain_valid:true,events:[],pending:[]}).status,"QUIET"));
test("unknown action",()=>a.equal(evaluate({chain_valid:true,events:[{seq:1,latency_ms:0,action:"OTHER"}],pending:[]}).status,"INSPECT"));
test("duplicate seq",()=>a.throws(()=>evaluate({...fixture,events:[fixture.events[0],fixture.events[0]]}),/重复/));
test("window cap",()=>a.throws(()=>evaluate({...fixture,events:Array(51).fill({})}),/窗口/));
test("max window",()=>a.equal(evaluate({...fixture,events:Array.from({length:50},(_,i)=>({seq:i,action:"ALLOW",latency_ms:1})),pending:Array(300).fill({severity:"LOW"})}).order.length,300));
test("gateway projects fields before returning data",async()=>{
 const calls=[];
 const out=await D.collect(async(url,opts)=>{
  a.equal(opts.method,"GET");a.equal(opts.redirect,"error");calls.push(url);
  return new Response(JSON.stringify({...fixture,pending:[{...fixture.pending[0],arguments:{secret:"do-not-pass"}}]}))
 });
 a.deepEqual(calls,["http://127.0.0.1:18788/sentry/api/events","http://127.0.0.1:18788/sentry/api/pending"]);
 a.ok(!JSON.stringify(out).includes("do-not-pass"));a.ok(!JSON.stringify(grantsFor(out)).includes("tool"))
});
test("bridge does not accept upstream failures",()=>a.rejects(D.collect(async()=>new Response("{}",{status:503}))));
test("loopback bridge with fixture upstream",async()=>{
 let handle;const server=http.createServer((req,res)=>handle(req,res));
 await new Promise((ok,no)=>server.once("error",no).listen(0,"127.0.0.1",ok));
 const authority="127.0.0.1:"+server.address().port,base="http://"+authority;
 try{
  handle=D.handler(async()=>snapshot(fixture),authority);
  const headers={"X-PX-Read":"1"};
  a.match(await (await fetch(base)).text(),/Project X/);
  a.equal((await fetch(base+"/snapshot")).status,403);
  a.equal((await fetch(base+"/snapshot",{method:"POST",headers})).status,403);
  a.equal((await fetch(base+"/sentry/api/approve",{headers})).status,403);
  a.equal(evaluate(await (await fetch(base+"/snapshot",{headers})).json()).blocked,1);
  handle=D.handler(async()=>{throw Error("offline")},authority);
  a.equal((await fetch(base+"/snapshot",{headers})).status,503)
 }finally{server.close();server.closeAllConnections()}
});
