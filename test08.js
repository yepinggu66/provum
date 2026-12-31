"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),http=require("node:http");
const {DatabaseSync}=require("node:sqlite"),crypto=require("node:crypto"),cp=require("node:child_process");
const core=require("./replay/core"),cli=require("./replay/cli"),{readLedger}=require("./replay/ledger");
const P=require("./px-core"),V=require("./pxvm"),S=require("./secure"),D=require("./dashboard");
const demo=require("./replay/demo.json"),bin=cli.policy(),execute=V.prepare(bin),source=S.link("replay/bundle.json");
const events=demo.events,go=(xs=events,mode="review")=>core.run(xs,mode,execute);
function temp(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"px8-"));
 t.after(()=>{for(const f of fs.readdirSync(root))fs.unlinkSync(path.join(root,f));fs.rmdirSync(root)});
 return root
}
function fixture(t){
 const dir=temp(t),file=path.join(dir,"db.sqlite"),db=new DatabaseSync(file);
 db.exec("CREATE TABLE audit_events(seq INTEGER PRIMARY KEY,event_type TEXT,category TEXT,severity TEXT,action TEXT,payload_json TEXT,reason TEXT,session_id TEXT)");
 const insert=db.prepare("INSERT INTO audit_events VALUES(?,?,?,?,?,'hidden','hidden','hidden')");
 for(const e of events)insert.run(e.seq,e.event_type,e.category,e.severity,e.action);
 db.close();return file
}
test("bundled policy reproducible",()=>a.deepEqual(bin,Buffer.from(S.bundle("replay/bundle.json"))));
test("AST and bytecode give identical outputs in both modes",()=>{
 for(const high of ["review","block"]){
  const opt={grants:core.grants(events,high)};
  a.deepEqual(P.run(source,opt).output,execute(opt).output)
 }
});
test("sample outcomes",()=>a.deepEqual(go().summary,{total:12,same:5,looser:1,stricter:1,review:3,unrated:0,skipped:2,calls:10,comparable:7,agreement:71.43,coverage:70}));
test("stricter mode changes exactly two recommendations",()=>{
 const left=go().rows,right=go(events,"block").rows;
 a.deepEqual(right.filter((e,i)=>left[i].candidate!==e.candidate).map(e=>e.seq),[104,112])
});
test("no decision leakage",()=>{
 const one={...events[0],arguments:"hidden",reason:"hidden",payload_json:"hidden",tool_name:"hidden",entry_hash:"hidden"};
 const grants=core.grants([one],"review");
 a.deepEqual(Object.keys(grants.replay.events[0]),["event_type","category","severity"]);
 a.equal(go([one]).rows[0].candidate,go([{...one,action:"BLOCK"}]).rows[0].candidate);
 a.ok(!JSON.stringify(go([one])).includes("hidden"))
});
test("only direct calls are compared",()=>{
 const s=go([{...events[0],event_type:"HTTP_HITL_GATE"}]).summary;
 a.equal(s.calls,0);a.equal(s.coverage,null);a.equal(s.agreement,null)
});
test("empty dataset",()=>a.equal(go([]).summary.agreement,null));
test("unknown action and missing severity",()=>{
 const s=go([{...events[0],action:"PENDING"},{...events[1],category:null,severity:null}]).summary;
 a.equal(s.unrated,1);a.equal(s.review,1);a.equal(s.coverage,0);a.equal(s.agreement,null)
});
test("duplicates rejected",()=>a.throws(()=>go([events[0],events[0]]),/序号/));
test("invalid seq rejected",()=>a.throws(()=>go([{seq:-1}]),/序号/));
test("invalid label rejected",()=>a.throws(()=>go([{seq:1,severity:"<b>"}]),/标签/));
test("input sorted without mutation",()=>a.deepEqual(go([...events].reverse()),go()));
test("bad mode rejected",()=>a.throws(()=>go([],"permit"),/模式/));
test("partial output rejected",()=>a.throws(()=>core.compare(events,[]),/条数/));
test("output order checked",()=>a.throws(()=>core.compare([events[0]],["1 ALLOW CLEAN"]),/顺序/));
test("calls cannot be hidden by a policy",()=>a.throws(()=>core.compare([events[0]],["0 SKIP NON_CALL"]),/冲突/));
test("pagination and full limit",async()=>{
 const many=Array.from({length:10000},(_,i)=>({...events[0],seq:i+1}));
 const r=await cli.play(many,"review",bin);
 a.equal(r.summary.same,10000);a.equal(r.rows.at(-1).seq,10000);
 a.throws(()=>go([...many,events[1]]),/10000/)
});
test("read-only SQLite projection",t=>{
 const file=fixture(t),before=fs.readFileSync(file);
 const data=readLedger({file});
 a.deepEqual(data.events,events);a.ok(!JSON.stringify(data).includes("hidden"));
 a.deepEqual(fs.readFileSync(file),before)
});
test("newest subset and contiguous forward batches",t=>{
 const file=fixture(t),latest=readLedger({file,limit:3,latest:true});
 a.equal(latest.events[0].seq,110);a.equal(latest.more,true);
 let after=0,all=[];
 for(;;){
  const r=readLedger({file,after,limit:5});all.push(...r.events);after=r.events.at(-1).seq;
  if(!r.more)break
 }
 a.deepEqual(all,events);a.equal(readLedger({file,after}).events.length,0);
 const db=new DatabaseSync(file);db.exec("INSERT INTO audit_events(seq) VALUES(120)");db.close();
 a.equal(readLedger({file,after}).events[0].seq,120)
});
test("sequence rollback stops processing",t=>a.throws(()=>readLedger({file:fixture(t),after:500}),/回退/));
test("missing db never created",t=>{
 const file=path.join(temp(t),"absent");a.throws(()=>readLedger({file}));a.ok(!fs.existsSync(file))
});
test("unknown options rejected",()=>a.throws(()=>cli.options(["replay","--demo","--apply"]),/选项/));
test("signed policy and rejected modification",t=>{
 const dir=temp(t),files=["a.pxb","a.sig","key.pem"].map(k=>path.join(dir,k));
 const pair=crypto.generateKeyPairSync("ed25519");
 fs.writeFileSync(files[0],bin);fs.writeFileSync(files[1],crypto.sign(null,bin,pair.privateKey));
 fs.writeFileSync(files[2],pair.publicKey.export({type:"spki",format:"pem"}));
 a.deepEqual(cli.policy(files),bin);
 fs.writeFileSync(files[0],Buffer.concat([bin,Buffer.from("x")]));
 a.throws(()=>cli.policy(files),/签名/)
});
test("JSON report roundtrip and overwrite refusal",t=>{
 const file=path.join(temp(t),"report.json");
 const cmd=(...args)=>cp.spawnSync(process.execPath,["px.js","replay",...args],{encoding:"utf8",windowsHide:true});
 a.equal(cmd("--demo","--out",file).status,0);
 const before=fs.readFileSync(file);
 a.equal(cmd("--demo","--out",file).status,2);a.deepEqual(before,fs.readFileSync(file));
 a.deepEqual(JSON.parse(cmd(file).stdout).summary,go().summary)
});
test("history endpoint disabled by default, guarded, GET only",async t=>{
 const file=fixture(t);let handler;const server=http.createServer((req,res)=>handler(req,res));
 await new Promise((ok,no)=>server.once("error",no).listen(0,"127.0.0.1",ok));
 const authority="127.0.0.1:"+server.address().port,base="http://"+authority,headers={"X-PX-Read":"1"};
 try{
  handler=D.handler(undefined,authority);
  a.match(await (await fetch(base+"/replay")).text(),/决策回放/);
  a.equal((await fetch(base+"/history",{headers})).status,403);
  handler=D.handler(undefined,authority,()=>readLedger({file}));
  a.equal((await fetch(base+"/history")).status,403);
  a.equal((await fetch(base+"/history",{method:"POST",headers})).status,403);
  const res=await fetch(base+"/history",{headers});a.equal(res.status,200);
  a.deepEqual((await res.json()).events,events)
 }finally{server.close();server.closeAllConnections()}
});
