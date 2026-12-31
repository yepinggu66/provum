"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {Worker,isMainThread,parentPort,workerData}=require("node:worker_threads");
const G=require("./core"),V=require("../pxvm"),S=require("../secure");
const read=(name,max=8388608)=>{
 const fd=fs.openSync(name,"r");
 try{
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size>max)throw Error("输入文件过大或格式错误");
  const data=Buffer.alloc(stat.size);
  if(fs.readSync(fd,data)!==stat.size)throw Error("读取中断");
  return data
 }finally{fs.closeSync(fd)}
};
const json=buf=>JSON.parse(buf.toString("utf8").replace(/^\uFEFF/,""));
const write=(dest,data)=>fs.writeFileSync(dest,data,{flag:"wx",mode:0o600});
const local=name=>path.join(__dirname,name);
const bytes=read(local("guard.pxb")),version=crypto.createHash("sha256").update(bytes).digest("hex");
function approved(file,sig,pub){
 const buf=read(file,4096);
 S.authenticate(buf,read(sig,64),read(pub,8192));
 return G.validate(json(buf),version)
}
function endorse(file,key,out,flag){
 if(flag!=="--approve")throw Error("仅在人工审核后加 --approve");
 const buf=read(file,4096);G.validate(json(buf),version);
 const sk=crypto.createPrivateKey(read(key,8192));if(sk.asymmetricKeyType!=="ed25519")throw Error("需要 Ed25519");
 write(out,crypto.sign(null,buf,sk))
}
function ledger(file=path.join(require("node:os").homedir(),".mcp-sentry","audit_ledger.db")){
 const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
 try{
  db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=800;");
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_events' AND type='table'").get())throw Error("缺少审计表");
  const calls=db.prepare("SELECT seq,tool_name AS tool,action FROM audit_events WHERE event_type IN ('HTTP_TOOL_CALL','TOOL_CALL') ORDER BY seq DESC LIMIT 10000").all();
  return G.normalize(calls)
 }finally{db.close()}
}
function isolated(input,cap=8192,experiment=false,timeout=8000){
 const calls=G.normalize(input);
 return new Promise((resolve,reject)=>{
  const w=new Worker(__filename,{workerData:{calls,cap,experiment,bytes},resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let done=false;
  const finish=(err,value)=>{
   if(done)return;done=true;clearTimeout(alarm);w.terminate();if(err)reject(err);else resolve(value)
  };
  const alarm=setTimeout(()=>finish(Error("规则超时")),timeout);
  w.once("error",finish);w.once("exit",()=>finish(Error("工作线程意外中止")));
  w.once("message",m=>finish(m.error?Error(m.error):null,m.result))
 })
}
async function* frames(stream){
 let parts=[],size=0;
 for await(const data of stream){
  const buf=Buffer.from(data);
  let start=0;
  for(let i=0;i<=buf.length;i++){
   if(i!==buf.length&&buf[i]!==10)continue;
   size+=i-start;if(size<=65536)parts.push(buf.subarray(start,i));
   if(i<buf.length){
    yield size>65536?null:Buffer.concat(parts).toString("utf8");parts=[];size=0
   }
   start=i+1
  }
 }
 if(size)yield size>65536?null:Buffer.concat(parts).toString("utf8")
}
// One request at a time. A timed-out worker is discarded before reading the next frame.
function session(cap){
 let worker=null,pending=null;
 function close(){
  const previous=worker;worker=null;
  if(previous)previous.terminate();
  if(pending)pending({error:"执行中断"})
 }
 function start(){
  const w=new Worker(__filename,{workerData:{stream:true,cap,bytes},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  worker=w;
  w.on("message",m=>{if(worker===w&&pending)pending(m)});
  w.once("exit",()=>{if(worker===w)close()});w.once("error",()=>{if(worker===w)close()})
 }
 function request(calls){
  if(pending)throw Error("正在执行");
  if(!worker)start();
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(close,2000);
   pending=m=>{
    clearTimeout(timer);pending=null;
    if(m.error)reject(Error("规则执行失败"));else resolve(m.result)
   };
   try{worker.postMessage(G.normalize(calls))}catch{close()}
  })
 }
 return {close,request}
}
async function stream(source,emit,cap=8192,run){
 const live=session(cap);
 let index=0;
 try{
  for await(const line of frames(source)){
   index++;let result;
   try{
    if(!line)throw Error();
    const item=JSON.parse(line);
    if(!item||typeof item!=="object"||Array.isArray(item))throw Error();
    const r=await (run||live.request)([{...item,seq:index}],cap);
    const {decision,reason,effect}=r.rows[0];result={decision,reason,effect}
   }catch{result=G.fallback()}
   await emit({index,...result})
  }
 }finally{live.close()}
}
async function cli([mode,source,...args]){
 if(mode==="endorse"){
  if(args.length!==3)throw Error("endorse rule.json private.pem rule.sig --approve");
  endorse(source,...args);console.log("签名已写入，仅供显式加载");return
 }
 if(!source)throw Error("需要输入来源");
 const propose=mode==="propose";
 if(propose&&(args.length!==1||!args[0].endsWith(".json")||source==="--stream"))throw Error("propose --demo|file.json new.json");
 if(!propose&&args.length&&!(args.length===4&&args[0]==="--approved"))throw Error("仅支持 --approved rule.json rule.sig public.pem");
 const cap=!propose&&args.length?approved(...args.slice(1)):8192;
 if(source==="--stream"){
  await stream(process.stdin,row=>new Promise((ok,no)=>process.stdout.write(JSON.stringify(row)+"\n",err=>err?no(err):ok())),cap);
  return
 }
 const calls=source==="--local"?ledger():json(read(source==="--demo"?local("demo.json"):source));
 const r=await isolated(calls,cap,propose);
 if(propose){
  if(r.proposed)write(args[0],JSON.stringify(G.proposal(r,version),null,2));
  else console.error("证据不足，未创建候选文件")
 }
 console.log(JSON.stringify({program:version,readKiB:cap,signed:cap!==8192,...r}))
}
if(!isMainThread&&require.main===module){
 try{
  const {calls,cap,experiment}=workerData;
  const exec=V.prepare(workerData.bytes);
  if(workerData.stream)parentPort.on("message",batch=>{
   try{parentPort.postMessage({result:{rows:G.evaluate(batch,exec,cap)}})}
   catch{parentPort.postMessage({error:"执行失败"})}
  });
  else if(experiment)parentPort.postMessage({result:G.experiment(calls,exec,V.prepare(read(local("learn.pxb"))))});
  else{
   const rows=G.evaluate(calls,exec,cap);
   parentPort.postMessage({result:{rows,summary:G.totals(rows)}})
  }
 }catch(e){parentPort.postMessage({error:e.message})}
}
module.exports={cli,isolated,stream,ledger,approved,endorse,version};
