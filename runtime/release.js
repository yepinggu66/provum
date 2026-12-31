"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),cp=require("node:child_process");
const J=require("./project"),{read,utf,check,object,digest,isID,isVer}=J,V=require("../pxvm"),B=require("./broker");
function keyId(key){
 check(key.asymmetricKeyType==="ed25519","只接受 Ed25519");
 return digest(key.export({type:"spki",format:"der"}))
}
function pack(project,privateKey){
 const pub=crypto.createPublicKey(privateKey);
 const {bytes,...meta}=project;
 const payload=Buffer.from(JSON.stringify({format:"PXR1",runtime:"0.10",key:keyId(pub),...meta,program:Buffer.from(bytes).toString("base64")}));
 const signature=crypto.sign(null,payload,privateKey).toString("base64");
 return Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature}))
}
function decode(s){
 check(typeof s==="string"&&s.length>0,"缺少封包字段");
 const b=Buffer.from(s,"base64");check(s===b.toString("base64"),"封包编码无效");return b
}
function verify(raw,trust,pub){
 check(object(trust)&&trust.format==="PXTRUST1"&&isID(trust.name)&&isVer(trust.version)&&Array.isArray(trust.revoked)&&trust.revoked.every(x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x)),"信任策略无效");
 const id=keyId(pub);
 check(!trust.revoked.includes(id),"签名密钥已吊销");
 const envelope=JSON.parse(utf(raw));
 check(object(envelope)&&Object.keys(envelope).sort().join(",")==="payload,signature","需要签名发布包");
 const payload=decode(envelope.payload),sig=decode(envelope.signature);
 check(sig.length===64&&crypto.verify(null,payload,pub,sig),"发布签名无效");
 const m=JSON.parse(utf(payload));
 check(m.format==="PXR1"&&m.runtime==="0.10"&&m.key===id&&m.name===trust.name&&m.version===trust.version,"发布身份或版本不匹配");
 check(m.lockHash===trust.lockHash&&typeof m.lockHash==="string"&&/^[a-f0-9]{64}$/.test(m.lockHash),"依赖锁未获信任");
 check(digest(raw)===trust.releaseSHA256,"不在允许的发布清单中");
 V.decode(decode(m.program));
 return m
}
function isolate(program,grants,timeout=8000){
 if(!["win32","linux","darwin"].includes(process.platform))throw Error("不支持的平台，已停止");
 const python=process.platform==="win32"?"python":"python3";
 const input=JSON.stringify({program,grants});check(Buffer.byteLength(input)<=9000000,"执行输入过大");
 const r=cp.spawnSync(python,["-I","-S",path.join(__dirname,"limits.py"),process.execPath],
    {input,timeout,maxBuffer:2200000,windowsHide:true,encoding:"utf8"});
 if(r.error)throw r.error;
 check(r.status===0,"隔离进程启动或执行失败 "+r.stderr.slice(0,180));
 const result=JSON.parse(r.stdout);
 if(result.error){const e=Error(result.error);e.line=result.line;e.col=result.col;throw e}
 check(result.permissions===true&&result.pid!==process.pid&&Array.isArray(result.output)&&
  result.backend===(process.platform==="win32"?"windows-job":"unix-rlimit"),"无法确认进程限制");
 return result
}
async function launch(raw,trust,pub,base){
 const m=verify(raw,trust,pub);
 const grants=await B.collect(m.requests,trust.resources,base);
 try{return {...isolate(m.program,grants),name:m.name,version:m.version,signer:m.key,grants:m.requests}}
 catch(e){
  const src=m.origins.findLast(o=>o.start<=e.line);
  if(src)throw Error(src.file+":"+(e.line-src.start+1)+":"+e.col+" "+e.message);
  throw e
 }
}
async function deploy(file,policy){
 const base=path.dirname(path.resolve(policy));
 const trust=JSON.parse(utf(read(policy,65536)));
 const publicBytes=read(J.relative(base,trust.publicKey),8192);
 check(!utf(publicBytes).includes("PRIVATE KEY"),"部署只接受可信公钥");
 return launch(read(file,12000000),trust,crypto.createPublicKey(publicBytes),base)
}
const write=(file,buf)=>fs.writeFileSync(file,buf,{flag:"wx",mode:0o600});
function trustFor(project,raw){
 return {format:"PXTRUST1",name:project.name,version:project.version,publicKey:"release.public.pem",revoked:[],
    releaseSHA256:digest(raw),lockHash:project.lockHash,resources:{}}
}
async function tour(){
 const dir=path.join(__dirname,"../project"),p=J.build(path.join(dir,"project.json"));
 const keys=crypto.generateKeyPairSync("ed25519"),raw=pack(p,keys.privateKey);
 const trust={...trustFor(p,raw),resources:JSON.parse(utf(read(path.join(dir,"resources.json"))))};
 return launch(raw,trust,keys.publicKey,dir)
}
async function cli([command,...args]){
 const [f,g,h]=args;
 if(command==="tour"&&!args.length){console.log(JSON.stringify(await tour(),null,2));return}
 if(command==="lock"&&(args.length===1||args.length===2&&g==="--update")){
  console.log("Locked",J.lock(f,!!g).files.length,"modules");return
 }
 if(command==="project"&&args.length===2&&/\.pxb$/i.test(g)){write(g,J.build(f).bytes);return}
 if(command==="publish"&&args.length===3&&/\.pxr$/i.test(h)){
  const project=J.build(f),sk=crypto.createPrivateKey(read(g,8192)),raw=pack(project,sk);
  write(h,raw);
  console.log(JSON.stringify(trustFor(project,raw),null,2));
  console.error("签名公钥指纹 "+keyId(crypto.createPublicKey(sk)));return
 }
 if(command==="deploy"&&args.length===2&&/\.pxr$/i.test(f)){
  const r=await deploy(f,g);
  console.error("已验证 "+r.name+" "+r.version+" · "+r.backend+" · PID "+r.pid);
  for(const line of r.output)console.log(line);return
 }
 throw Error("无效命令参数，参见 node px.js --help")
}
module.exports={pack,verify,isolate,deploy,tour,cli,keyId,trustFor,launch};

