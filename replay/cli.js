"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {Worker,isMainThread,workerData,parentPort}=require("node:worker_threads");
const V=require("../pxvm"),core=require("./core"),{readLedger}=require("./ledger");
function read(file,max){
 const fd=fs.openSync(file,"r");
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size>max)throw Error("输入文件过大或无效");
  const buf=Buffer.alloc(st.size);
  if(fs.readSync(fd,buf)!==st.size)throw Error("文件读取不完整");
  return buf
 }finally{fs.closeSync(fd)}
}
function policy(custom){
 if(!custom)return read(path.join(__dirname,"policy.pxb"),5800000);
 const [file,sig,key]=custom,bytes=read(file,5800000);
 require("../secure").authenticate(bytes,read(sig,64),read(key,8192));
 return bytes
}
function play(events,high,bytes){
 const normalized=core.normalize(events);
 return new Promise((resolve,reject)=>{
  const worker=new Worker(__filename,{workerData:{events:normalized,high,bytes},resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let done=false;
  function finish(err,result){
   if(done)return;done=true;clearTimeout(timer);worker.terminate();
   if(err)reject(err);else resolve(result)
  }
  const timer=setTimeout(()=>finish(Error("回放超过 10 秒")),10000);
  worker.once("message",m=>finish(m.error?Error(m.error):null,m.result));
  worker.once("error",finish);worker.once("exit",()=>finish(Error("回放线程意外退出")))
 })
}
function options(args){
 const [mode,...params]=args,watch=mode==="watch",source=watch?"--local":params.shift();
 if(!source||source.startsWith("--")&&!["--local","--demo"].includes(source))throw Error("请指定 --demo、--local 或 JSON 文件");
 const o={watch,source,high:"review",after:0},seen=new Set();
 while(params.length){
  const flag=params.shift(),n=flag==="--signed"?3:1;
  if(!["--high","--out","--signed","--after"].includes(flag))throw Error("未知选项 "+flag);
  if(seen.has(flag)||params.length<n)throw Error("参数不完整或重复");
  seen.add(flag);
  if(flag==="--high"&&["review","block"].includes(params[0]))o.high=params.shift();
  else if(flag==="--out"&&!watch&&/\.json$/i.test(params[0]))o.out=params.shift();
  else if(flag==="--signed")o.custom=params.splice(0,3);
  else if(flag==="--after"&&source==="--local"&&/^\d+$/.test(params[0]))o.after=Number(params.shift());
  else throw Error("未知选项或参数无效 "+flag)
 }
 return o
}
async function cli(args){
 const o=options(args),bytes=policy(o.custom),digest=crypto.createHash("sha256").update(bytes).digest("hex");
 let after=o.after,first=true;
 do{
  let data,origin;
  if(o.source==="--local"){data=readLedger({after,limit:o.watch?500:core.limit});origin="sqlite"}
  else{
   const demo=o.source==="--demo",file=demo?path.join(__dirname,"demo.json"):o.source;
   const supplied=JSON.parse(read(file,8388608).toString("utf8").replace(/^\uFEFF/,""));
   data={events:core.normalize(supplied?.format==="PX-REPLAY-1"?supplied.rows:supplied),more:false};
   origin=demo?"demo":"json"
  }
  if(first||data.events.length){
   const result=await play(data.events,o.high,bytes);
   const next=data.events.at(-1)?.seq??after;
   const report={origin,policySHA256:digest,signed:!!o.custom,after,next,more:data.more,...result};
   if(o.out)fs.writeFileSync(o.out,JSON.stringify(report,null,2),{flag:"wx",mode:0o600});
   else console.log(JSON.stringify(report));
   after=next;first=false
  }
  if(!o.watch)break;
  if(!data.more)await new Promise(resolve=>setTimeout(resolve,3000))
 }while(true)
}
if(!isMainThread&&require.main===module){
 try{
  const {events,high,bytes}=workerData;
  parentPort.postMessage({result:core.run(events,high,V.prepare(bytes))})
 }catch(e){parentPort.postMessage({error:e.message})}
}
module.exports={cli,options,policy,play};

