"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const P=require("../px-core"),V=require("../pxvm");
const check=(x,message)=>{if(!x)throw Error(message)};
const digest=b=>crypto.createHash("sha256").update(b).digest("hex");
const isID=s=>typeof s==="string"&&/^[a-zA-Z][A-Za-z0-9_]{0,47}$/.test(s);
const isVer=s=>typeof s==="string"&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(s);
const capName=s=>typeof s==="string"&&/^(file|net|device)\.[a-z][a-z0-9_-]{0,39}$/.test(s);
const object=x=>x&&typeof x==="object"&&!Array.isArray(x);
function read(f,limit=524288){
 const fd=fs.openSync(f,"r");
 try{
  const stat=fs.fstatSync(fd);
  check(stat.isFile()&&stat.size<=limit,"非普通文件或文件过大");
  const bytes=Buffer.alloc(stat.size);check(fs.readSync(fd,bytes)===stat.size,"文件读取不完整");return bytes
 }finally{fs.closeSync(fd)}
}
const utf=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
function relative(base,file){
 check(typeof file==="string"&&file.length<=230,"无效相对路径");
 let full=fs.realpathSync(base);
 for(const part of file.split("/")){
  check(/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(part)&&!part.endsWith(".")&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),"不允许的路径 "+part);
  full=path.join(full,part);
  const st=fs.lstatSync(full);check(!st.isSymbolicLink(),"不允许符号链接或目录联接")
 }
 check(fs.statSync(full).isFile(),"文件类型不符");
 return full
}
function resolve(file){
 const base=path.dirname(path.resolve(file)),raw=read(file,65536),m=JSON.parse(utf(raw));
 check(object(m)&&isID(m.name)&&isVer(m.version)&&isID(m.entry)&&object(m.modules),"无效工程清单");
 const list=Object.keys(m.modules),names=new Set(),paths=new Set(),units=new Map();
 check(list.length<=64&&Object.hasOwn(m.modules,m.entry),"模块数或入口错误");
 check(Array.isArray(m.requests)&&m.requests.length<=16&&m.requests.every(capName)&&new Set(m.requests).size===m.requests.length,"无效的资源清单");
 const lock={format:"PXLOCK1",manifest:digest(raw),files:[]};
 let size=0;
 for(const id of list){
  const u=m.modules[id];
  check(isID(id)&&!names.has(id.toLowerCase())&&object(u)&&isVer(u.version)&&object(u.imports)&&Array.isArray(u.exports)&&u.exports.every(s=>typeof s==="string"&&/^[\p{L}_][\p{L}\p{M}_0-9]*$/u.test(s))&&new Set(u.exports).size===u.exports.length,"模块签名错误 "+id);
  check(typeof u.file==="string"&&u.file.endsWith(".px")&&!paths.has(u.file.toLowerCase()),"重复或无效的源路径");
  names.add(id.toLowerCase());paths.add(u.file.toLowerCase());
  const bytes=read(relative(base,u.file)),source=utf(bytes);
  size+=source.length;check(size<=131072,"工程源码合计超限");
  lock.files.push({id,version:u.version,file:u.file,sha256:digest(bytes)});
  units.set(id,{...u,id,source,index:units.size})
 }
 const order=[],visiting=new Set(),done=new Set();
 function visit(id){
  if(done.has(id))return;
  check(!visiting.has(id),"循环依赖 "+id);visiting.add(id);
  const u=units.get(id);
  for(const [alias,d] of Object.entries(u.imports)){
   check(isID(alias)&&object(d)&&d.module!==m.entry&&units.has(d.module),"未知模块或非法导入 "+alias);
   check(units.get(d.module).version===d.version,"依赖版本不符 "+d.module);
   visit(d.module)
  }
  visiting.delete(id);done.add(id);order.push(u)
 }
 visit(m.entry);check(done.size===units.size,"存在入口未引用的模块");
 return {m,lock,order,units,lockfile:path.join(base,"px.lock.json")}
}
function walk(tree,fn){
 if(!tree||typeof tree!=="object")return;
 if(tree.kind)fn(tree);
 for(const child of Object.values(tree))walk(child,fn)
}
function link(resolved){
 const {m,order,units}=resolved,builtins=P.runtime().arities,used=new Set(),body=[];
 const internal=(u,n)=>"__pxm"+u.index+"_"+n;
 const origins=[];
 let offset=0;
 for(const u of order){
  try{
   const program=P.parse(u.source,{qualified:true});
   const fns=program.body.filter(n=>n.kind==="fn"),local=new Set(fns.map(t=>t.name));
   check(u.id===m.entry||fns.length===program.body.length,"库只允许声明函数");
   check(u.exports.every(n=>local.has(n)),"导出函数不存在");
   for(const n of local)check(!Object.hasOwn(builtins,n)&&!n.startsWith("__pxm"),"函数名保留 "+n);
   walk(program,t=>{
    t.line+=offset;
    if(t.kind==="fn")t.name=internal(u,t.name);
    if(t.kind!=="call")return;
    if(t.alias){
     check(Object.hasOwn(u.imports,t.alias),"未导入模块 "+t.alias);
     const target=units.get(u.imports[t.alias].module);
     check(target.exports.includes(t.name),"函数未公开 "+t.alias+"."+t.name);
     t.name=internal(target,t.name);delete t.alias
    }else if(local.has(t.name))t.name=internal(u,t.name);
    else{
     check(Object.hasOwn(builtins,t.name),"未声明的模块内函数 "+t.name);
     if(t.name==="input"){
      const arg=t.args[0];check(arg?.kind==="literal"&&arg.type==="String"&&m.requests.includes(arg.value),"输入必须是清单已声明的资源常量");
      used.add(arg.value)
     }
    }
   });
   origins.push({file:u.file,start:offset+1});offset+=u.source.split(/\r\n?|\n/).length;
   body.push(...program.body)
  }catch(e){throw Error(u.file+" "+e.message)}
 }
 check(used.size===m.requests.length,"存在未使用的资源声明");
 const entryStart=origins.at(-1).start;
 try{
  // A library must not resolve free variables against the application's globals.
  V.check({body:body.filter(n=>n.line<entryStart)});
  const mod=V.compileTree({kind:"program",body});
  return {bytes:V.encode(mod),origins}
 }catch(e){
  const source=origins.findLast(o=>o.start<=e.at?.line);
  if(source)throw Error(source.file+":"+(e.at.line-source.start+1)+":"+e.at.col+" "+e.message);
  throw e
 }
}
function lock(file,update=false){
 const r=resolve(file);link(r);
 const text=JSON.stringify(r.lock,null,2)+"\n";
 if(update&&fs.existsSync(r.lockfile)){
  const prior=JSON.parse(utf(read(relative(path.dirname(r.lockfile),"px.lock.json"))));
  check(prior.format==="PXLOCK1","拒绝覆盖其他格式的文件");
  const tmp=r.lockfile+"."+crypto.randomUUID()+".tmp";
  fs.writeFileSync(tmp,text,{flag:"wx"});fs.renameSync(tmp,r.lockfile)
 }else fs.writeFileSync(r.lockfile,text,{flag:"wx"});
 return r.lock
}
function build(file){
 const r=resolve(file);
 const pinned=JSON.parse(utf(read(relative(path.dirname(r.lockfile),"px.lock.json"))));
 check(JSON.stringify(pinned)===JSON.stringify(r.lock),"依赖锁不匹配，请审查变更后更新锁");
 return {...link(r),name:r.m.name,version:r.m.version,requests:r.m.requests,lockHash:digest(JSON.stringify(r.lock))}
}
module.exports={resolve,link,lock,build,read,relative,utf,check,digest,object,isID,isVer,capName};
