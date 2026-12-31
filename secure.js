"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {Worker,isMainThread,parentPort,workerData}=require("node:worker_threads");
const P=require("./px-core"),V=require("./pxvm");
function requireThat(ok,msg){if(!ok)throw Error(msg)}
function read(file,limit=524288){
 const stat=fs.statSync(file);
 requireThat(stat.isFile()&&stat.size<=limit,"文件格式或大小不合要求");
 const buf=fs.readFileSync(file);
 requireThat(buf.length<=limit,"文件过大");return buf
}
const text=file=>read(file).toString("utf8").replace(/^\uFEFF/,"");
function link(file){
 const base=path.dirname(path.resolve(file)),m=JSON.parse(text(file)),seen=new Set(),parts=[];
 requireThat(Array.isArray(m.modules)&&m.modules.length<=32,"modules 应为最多 32 项的数组");
 for(const k of [...m.modules,m.main]){
  requireThat(typeof k==="string"&&/^[a-zA-Z0-9_-]+\.px$/.test(k)&&!seen.has(k.toLowerCase()),"模块名无效或重复");
  seen.add(k.toLowerCase());
  const name=path.join(base,k);
  requireThat(!fs.lstatSync(name).isSymbolicLink(),"不允许模块链接");
  const src=text(name);
  if(k!==m.main)requireThat(P.parse(src).body.every(t=>t.kind==="fn"),"模块仅允许顶层函数");
  parts.push(src);
 }
 return parts.join("\n")
}
function bundle(file){return V.encode(V.compile(link(file)))}
function sign(bytes,key){
 const k=crypto.createPrivateKey(key);
 requireThat(k.asymmetricKeyType==="ed25519","需要 Ed25519 私钥");
 V.decode(bytes);return crypto.sign(null,bytes,k)
}
function authenticate(bytes,sig,publicKey){
 requireThat(!publicKey.toString().includes("PRIVATE KEY"),"需要公钥");
 const k=crypto.createPublicKey(publicKey);
 requireThat(k.asymmetricKeyType==="ed25519"&&sig.length===64&&crypto.verify(null,bytes,k,sig),"签名验证失败");
}
function isolate(bytes,{grants={},steps=500000,timeout=3000}={}){
 requireThat(bytes instanceof Uint8Array&&bytes.length<=5800000,"字节码大小无效");
 requireThat(Number.isSafeInteger(steps)&&steps>0&&steps<=500000&&Number.isInteger(timeout)&&timeout>=1&&timeout<=10000,"预算超出范围");
 const input=JSON.stringify(grants);
 requireThat(grants&&typeof grants==="object"&&!Array.isArray(grants)&&Buffer.byteLength(input)<=262144,"授权输入无效或过大");
 return new Promise((resolve,reject)=>{
  const w=new Worker(__filename,{workerData:{bytes:Uint8Array.from(bytes),input,steps},
   resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let done=false;
  const timer=setTimeout(()=>finish(Error("执行超时")),timeout);
  function finish(e,value){
   if(done)return;done=true;clearTimeout(timer);w.terminate();
   if(e)reject(e);else resolve(value)
  }
  w.once("message",m=>finish(m.error?Error(m.error):null,m.value));
  w.once("error",e=>finish(e));w.once("exit",()=>finish(Error("执行线程意外退出")))
 })
}
function signed(bytes,sig,publicKey,opt){
 const copy=Uint8Array.from(bytes);authenticate(copy,sig,publicKey);
 return isolate(copy,opt)
}
async function cli([mode,...args]){
 const [f,k,target,g]=args;
 const write=(dest,data)=>fs.writeFileSync(dest,data,{flag:"wx",mode:0o600});
 const options=p=>p?{grants:JSON.parse(read(p,262144).toString("utf8").replace(/^\uFEFF/,""))}:{};
 if(mode==="bundle"&&args.length===2&&/\.pxb$/i.test(k)){write(k,bundle(f));console.log("OK",k);return}
 if(mode==="keygen"&&args.length===1){
  const pair=crypto.generateKeyPairSync("ed25519");
  requireThat(!fs.existsSync(f+".public.pem")&&!fs.existsSync(f+".private.pem"),"目标已存在");
  write(f+".private.pem",pair.privateKey.export({format:"pem",type:"pkcs8"}));
  write(f+".public.pem",pair.publicKey.export({format:"pem",type:"spki"}));
  console.log("请妥善保管未加密私钥，仅分发公钥");return
 }
 let r;
 if(mode==="sign"&&args.length===3){write(target,sign(read(f,5800000),read(k,8192)));console.log("OK",target);return}
 else if(mode==="signed"&&[3,4].includes(args.length))r=await signed(read(f,5800000),read(k,64),read(target,8192),options(g));
 else if(mode==="isolated"&&[1,2].includes(args.length))r=await isolate(read(f,5800000),options(k));
 else throw Error("参数不正确，请查看 node px.js --help");
 for(const line of r.output)console.log(line)
}
if(!isMainThread&&require.main===module){
 try{parentPort.postMessage({value:V.prepare(workerData.bytes)({steps:workerData.steps,grants:JSON.parse(workerData.input)})})}
 catch(e){parentPort.postMessage({error:(e.at?e.at.line+":"+e.at.col+"  ":"")+e.message})}
}
module.exports={link,bundle,sign,authenticate,isolate,signed,cli};
