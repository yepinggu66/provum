"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const http=require("node:http"),crypto=require("node:crypto"),{DatabaseSync}=require("node:sqlite");
const G=require("./guard/core"),A=require("./guard/cli"),V=require("./pxvm"),S=require("./secure"),P=require("./px-core");
const demo=require("./guard/demo.json").calls,exec=V.prepare(fs.readFileSync("guard/guard.pxb")),learn=V.prepare(fs.readFileSync("guard/learn.pxb"));
const one=(o={},limit)=>G.evaluate([{seq:1,tool:"read_file",scope:"workspace",kib:5,...o}],exec,limit)[0];
function temp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"px09-"));
 t.after(()=>{for(const f of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,f));fs.rmdirSync(dir)});
 return k=>path.join(dir,k)
}
const proposal=(xs=demo)=>G.experiment(xs,exec,learn);
test("compiled source matches bundles",()=>{
 a.deepEqual(Buffer.from(S.bundle("guard/bundle.json")),fs.readFileSync("guard/guard.pxb"));
 a.deepEqual(Buffer.from(V.encode(V.compile(fs.readFileSync("guard/learn.px","utf8")))),fs.readFileSync("guard/learn.pxb"))
});
test("AST reference vs VM",()=>{
 const ref=G.experiment(demo,opt=>P.run(S.link("guard/bundle.json"),opt),opt=>P.run(fs.readFileSync("guard/learn.px","utf8"),opt));
 a.deepEqual(ref,proposal())
});
test("no prior labels, tool parameters or prior actions in decision inputs",()=>{
 let seen;
 const input={...demo[0],scope:"workspace",severity:"CRITICAL",category:"SECRET",action:"BLOCK",payload:"PRIVATE",effect:"EXEC"};
 const res=G.evaluate([input],opts=>{seen=opts.grants.guard;return exec(opts)});
 a.deepEqual(seen.calls,[{tool:"read_file",scope:"workspace",kib:32}]);a.equal(res[0].decision,"ALLOW");
 a.ok(!JSON.stringify(res).includes("PRIVATE"))
});
test("deny restricted",()=>a.equal(one({scope:"restricted"}).decision,"BLOCK"));
test("reject external",()=>a.equal(one({scope:"external"}).decision,"BLOCK"));
test("no implicit scope",()=>a.equal(one({scope:undefined}).reason,"NO_SCOPE"));
test("no implicit size",()=>a.equal(one({kib:null}).reason,"NO_SIZE"));
test("negative and fractional sizes",()=>{for(const kib of [-1,1.1])a.equal(one({kib}).decision,"REVIEW")});
test("exact name only",()=>{for(const tool of ["read_file ","READ_FILE","__proto__","custom.read","?"])a.equal(one({tool}).decision,"REVIEW")});
test("write needs a person",()=>a.equal(one({tool:"notes.write"}).decision,"REVIEW"));
test("fixed restrictions",()=>{for(const tool of ["delete_file","run_command"])a.equal(one({tool}).decision,"BLOCK")});
test("upper bounds",()=>{
 a.equal(one({kib:8192}).decision,"ALLOW");a.equal(one({kib:8193}).decision,"BLOCK");
 a.equal(one({kib:512},512).decision,"ALLOW");a.equal(one({kib:513},512).decision,"REVIEW");
 a.throws(()=>one({},9000),/阈值/)
});
test("no duplicate or too many rows",()=>{
 a.throws(()=>G.normalize([demo[0],demo[0]]),/序号/);a.throws(()=>G.normalize(Array(10001)),/10000/)
});
test("ordered output",()=>a.throws(()=>G.evaluate([demo[0]],()=>({output:["1 READ ALLOW WITHIN_SCOPE"]})),/无效/));
test("current policy never relaxed across tool, scope, size and threshold grid",()=>{
 const cases=[];
 for(const scope of ["restricted","external","unknown","workspace"])for(const tool of ["read_file","list_files","write_file","delete_file","send_email","run_command","unknown"])for(const kib of [-1,0,1,32,512,513,8192,8193])cases.push({seq:cases.length+1,scope,tool,kib});
 const base=G.evaluate(cases,exec);
 for(const limit of [4096,2048,1024,512,256,128,64,32,16,0])G.evaluate(cases,exec,limit).forEach((r,i)=>{
  if(r.decision!==base[i].decision){a.equal(base[i].decision,"ALLOW");a.equal(r.decision,"REVIEW");a.equal(r.effect,"READ")}
 })
});
test("training and validation split",()=>{
 const r=proposal();a.equal(r.cap,512);a.equal(r.train,8);a.equal(r.validation,4);a.equal(r.before.missed,2);
 a.equal(r.after.missed,0);a.equal(r.after.extra,0);a.equal(r.changed,6);a.equal(r.proposed,true)
});
test("validation cannot choose training threshold, deterioration suppresses proposal",()=>{
 const modified=demo.map(x=>x.seq>=9?{...x,expected:"ALLOW"}:x);
 const r=proposal(modified);a.equal(r.cap,512);a.equal(r.proposed,false);a.throws(()=>G.proposal(r,A.version),/送审/)
});
test("original action cannot label the model",()=>{
 const r=proposal(demo.map(x=>({...x,expected:null})));a.equal(r.status,"TOO_FEW")
});
test("single class skipped",()=>a.equal(proposal(demo.map(x=>({...x,expected:"ALLOW"}))).status,"ONE_CLASS"));
test("max train samples",()=>{
 const xs=Array.from({length:400},(_,i)=>({...demo[i%12],seq:i+1}));a.equal(proposal(xs).train,128)
});
test("isolated 10,000 observations",async()=>{
 const xs=Array.from({length:10000},(_,i)=>({...demo[i%18],seq:i+1}));const r=await A.isolated(xs);
 a.equal(r.summary.total,10000);a.equal(r.rows.at(-1).seq,10000)
});
test("timeout aborts batch",()=>a.rejects(A.isolated(demo,8192,false,1),/超时/));
test("signature, approval and tamper checks",t=>{
 const f=temp(t),keys=crypto.generateKeyPairSync("ed25519");
 fs.writeFileSync(f("sk"),keys.privateKey.export({type:"pkcs8",format:"pem"}));fs.writeFileSync(f("pk"),keys.publicKey.export({type:"spki",format:"pem"}));
 const obj=G.proposal(proposal(),A.version);
 fs.writeFileSync(f("rule"),JSON.stringify(obj));a.throws(()=>A.endorse(f("rule"),f("sk"),f("s")),/人工/);
 A.endorse(f("rule"),f("sk"),f("s"),"--approve");
 a.equal(A.approved(f("rule"),f("s"),f("pk")),512);
 fs.appendFileSync(f("rule")," ");a.throws(()=>A.approved(f("rule"),f("s"),f("pk")),/签名/);
 for(const change of [{readKiB:10000},{program:"old"},{extra:true}])a.throws(()=>G.validate({...obj,...change},A.version),/无效/)
});
test("stream limits, fallback, recovery and order",async()=>{
 const output=[],line=JSON.stringify(demo[0]);
 await A.stream([line.slice(0,6),line.slice(6)+"\nnot-json\n"+"z".repeat(65540)+"\n"+JSON.stringify(demo[14])],row=>output.push(row));
 a.deepEqual(output.map(x=>x.decision),["ALLOW","REVIEW","REVIEW","BLOCK"]);a.deepEqual(output.map(x=>x.index),[1,2,3,4])
});
test("worker failure cannot recommend ALLOW",async()=>{
 let row;await A.stream(["{}"],x=>row=x,8192,async()=>{throw Error()});a.equal(row.decision,"REVIEW");a.equal(row.reason,"UNAVAILABLE")
});
test("read-only history without severity or category",t=>{
 const file=temp(t)("data"),db=new DatabaseSync(file);
 db.exec("CREATE TABLE audit_events(seq INTEGER PRIMARY KEY,event_type TEXT,tool_name TEXT,action TEXT,reason TEXT); INSERT INTO audit_events VALUES (1,'HTTP_TOOL_CALL','read_file','ALLOW','hidden'),(2,'TOOL_TIMEOUT','read_file','BLOCK','hidden')");db.close();
 const before=fs.readFileSync(file),rows=G.evaluate(A.ledger(file),exec);
 a.equal(rows.length,1);a.equal(rows[0].decision,"REVIEW");a.equal(rows[0].reason,"NO_SCOPE");a.deepEqual(fs.readFileSync(file),before)
});
test("localhost interface projects decisions without allowing mutations",async()=>{
 let handler;const D=require("./dashboard"),s=http.createServer((q,r)=>handler(q,r));
 await new Promise((ok,no)=>s.once("error",no).listen(0,"127.0.0.1",ok));
 const authority="127.0.0.1:"+s.address().port,base="http://"+authority,headers={"X-PX-Read":"1"};
 try{
  handler=D.handler(undefined,authority);
  a.match(await (await fetch(base+"/guard")).text(),/工具权限评估/);
  a.equal((await fetch(base+"/calls",{headers})).status,403);
  handler=D.handler(undefined,authority,null,()=>A.isolated(demo));
  a.equal((await fetch(base+"/calls")).status,403);
  a.equal((await fetch(base+"/calls",{headers,method:"POST"})).status,403);
  const r=await (await fetch(base+"/calls",{headers})).json();a.equal(r.summary.ALLOW,13);a.ok(!JSON.stringify(r).includes("read_file"))
 }finally{s.close();s.closeAllConnections()}
});
