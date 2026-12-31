"use strict";
const {read,relative,utf,check,object,capName}=require("./project");
const os=require("node:os");
const LIMIT=65536;
function plan(requests,resources,base){
 check(Array.isArray(requests)&&requests.length<=16&&requests.every(capName)&&new Set(requests).size===requests.length&&object(resources),"资源清单不合法");
 return requests.map(name=>{
  check(Object.hasOwn(resources,name),"未授权资源 "+name);
  const r=resources[name],kind=name.split(".")[0];
  check(object(r)&&r.kind===kind,"授权类型不匹配 "+name);
  if(kind==="file"){
   check(["json","text"].includes(r.format),"文件格式无效");
   return {kind,name,file:relative(base,r.path),format:r.format}
  }
  if(kind==="device"){
   check(["system","cpu"].includes(r.metric),"不支持的设备指标");
   return {kind,name,metric:r.metric}
  }
  check(typeof r.url==="string"&&r.url.length<=2048,"地址无效");
  const url=new URL(r.url);
  check(!url.username&&!url.password&&!url.hash&&(url.protocol==="https:"||
   url.protocol==="http:"&&url.hostname==="127.0.0.1"),"网络资源只允许固定 HTTPS 或本机回环 HTTP");
  return {kind,name,url:url.href}
 })
}
async function collect(requests,resources,base){
 const items=plan(requests,resources,base),values=Object.create(null);
 const deadline=AbortSignal.timeout(5000);
 for(const r of items){
  if(r.kind==="file"){
   const s=utf(read(r.file,LIMIT));
   values[r.name]=r.format==="json"?JSON.parse(s):s
  }else if(r.kind==="device"){
   values[r.name]=r.metric==="system"?{platform:process.platform,arch:process.arch}:{parallelism:os.availableParallelism()}
  }else{
   try{
    const response=await fetch(r.url,{redirect:"error",credentials:"omit",method:"GET",signal:AbortSignal.any([deadline,AbortSignal.timeout(2000)])});
    if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type")||"")){
     await response.body?.cancel();throw Error()
    }
    const parts=[];let size=0;
    for await(const chunk of response.body){
     size+=chunk.length;if(size>LIMIT)throw Error();parts.push(chunk)
    }
    values[r.name]=JSON.parse(utf(Buffer.concat(parts)))
   }catch{throw Error("网络资源不可用 "+r.name)}
  }
  check(Buffer.byteLength(JSON.stringify(values))<=262144,"授权资源总量超限")
 }
 return values
}
module.exports={collect,plan};
