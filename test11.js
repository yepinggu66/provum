"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),{crc32}=require("node:zlib");
const P=require("./px-core"),V=require("./pxvm");
const path=require("node:path"),cp=require("node:child_process"),os=require("node:os");
process.chdir(__dirname);
const exe=process.env.PXVM||path.resolve("pxvm.exe");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"px11-"));
const file=path.join(dir,"程序.pxb"),input=path.join(dir,"输入.json");
let compiled=0,matches=0,errors=0,broken=0;
const ops=new Set(),calls=new Set();
function native(b,grants,mode="json"){
 fs.writeFileSync(file,b);
 const args=[mode,file];
 if(grants){fs.writeFileSync(input,JSON.stringify(grants));args.push("--input",input)}
 const r=cp.spawnSync(exe,args,{cwd:dir,encoding:"utf8",windowsHide:true,timeout:12000,env:{...process.env,PATH:"",Path:""}});
 if(r.error)throw r.error;
 return r
}
function compare(src,fixture,grants){
 const bytes=fixture||V.encode(V.compile(src)),m=V.decode(bytes);
 if(!grants||!fixture){
  const code=path.join(dir,"源.px"),out=path.join(dir,"编译"+compiled+".pxb");
  fs.writeFileSync(code,src);
  const result=cp.spawnSync(exe,["compile",code,out],{cwd:dir,encoding:"utf8",windowsHide:true,timeout:12000,env:{SYSTEMROOT:process.env.SYSTEMROOT||"",PATH:""}});
  a.equal(result.status,0,src+" "+result.stderr);
  a.ok(fs.readFileSync(out).equals(Buffer.from(bytes)),"byte mismatch "+src);
  const self=path.join(dir,"self"+compiled+".pxb");
  const built=cp.spawnSync(exe,["pxc",code,self],{encoding:"utf8",windowsHide:true,timeout:12000});
  a.equal(built.status,0,built.stderr+" "+src);
  a.ok(fs.readFileSync(self).equals(Buffer.from(bytes)),"PX compiler mismatch "+src);
  const astArgs=["compare",code];
  if(grants){fs.writeFileSync(input,JSON.stringify(grants));astArgs.push("--input",input)}
  const ast=cp.spawnSync(exe,astArgs,{encoding:"utf8",windowsHide:true,timeout:12000});
  a.equal(ast.status,0,ast.stderr+" "+src);
  const got=JSON.parse(ast.stdout),expected=P.run(src,{grants});
  a.equal(got.matched,true);a.deepEqual(got.output,expected.output);
  a.deepEqual(got.traces,JSON.parse(JSON.stringify(expected.traces)));
  a.equal(got.astSteps,expected.steps,src);
  compiled++
 }
 const ref=V.load(bytes,{grants,trace:({pc,op})=>{
  ops.add(op);if(op==="CALL")calls.add(m.code[pc].arg[0])
 }});
 const r=native(bytes,grants);
 a.equal(r.status,0,src+" "+r.stderr);
 a.deepEqual(JSON.parse(r.stdout),JSON.parse(JSON.stringify(ref)),src);
 matches++
}
try{
 // Shared corpus with test06, including archived bytecode.
for(const f of fs.readdirSync("examples").filter(s=>s.endsWith(".px"))){
 compare(fs.readFileSync("examples/"+f,"utf8").replace(/^\uFEFF/,""),fs.readFileSync("bytecode/"+f+"b"))
}
for(const s of [
 'for i in range(5) { for j in range(5) { if j==1 {continue} if j==3 {break} print(i,j) } }',
 'let i=0; while i<10 { i=i+1; if i==2 {continue} if i==5 {break} print(i) }',
 'fn f(){for i in range(3){for j in range(4){if i==2 {return i+j}}}} print(f())',
 'let x=1; fn f(){x=x+1;return x} if true {let x=4;print(x,f())} print(x)',
 'let seen=0; fn touch(){seen=seen+1;return true} let b=false;print(b && touch(),!b || touch(),seen)',
 'discover b for i in range(10) where i%2==0 minimize abs(5-i)\nprint(b)',
 'let 空=[];for i in 空{print(i)} print({x:"中🌍"}["x"][1],空)',
 'fn f(n){discover r for x in range(n) maximize x*x\n return r.score} print(f(5),f(2))',
 'fn f(n){if n==0{return 0}return f(n-1)+1} print(f(99))',
 'print(false && missing(), true || missing())',
 'let t: Any="x";t=5;print(t);print(set([]))',
 'fn even(n){if n==0{return true}return odd(n-1)} fn odd(n){if n==0{return false}return even(n-1)} print(even(30))'
])compare(s);
let seed=6;
const pick=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%n};
for(let i=0;i<100;i++){
 const x=pick(20),y=pick(20),op=["+","-","*","%"][pick(4)];
 compare("let a="+x+";let b="+(y+1)+";if a<b {print((a"+op+"b)*3)} else {print(a-b)}")
}

 for(const s of [
  'print(sin(0),cos(0),log(1),pow(2,3),abs(-2),sqrt(4),int(2.8),float(3),type(3),str(true))',
  'print(len("地🌍"),keys({b:1,a:2}),push([1],2),range(9,2,-2))',
  'print(sum([1,2]),min([1,2]),max([1,2]),mean([1,2]),round(2.125,2))',
  'let a=set([1,2]);let b=set([2,3]);print(union(a,b),intersect(a,b),difference(a,b),sort("文字"))',
  'print("a" in "abc","x" in {x:true},1 in set([1]),1.0 in [1],null);assert(true)',
  'print(round(sin(0.75),8),round(cos(1.5),8),round(log(1.25),8),round(2.675,2))',
  'print("🌍" < "界",sort(["🌍","界","a"]),[],{},set([]))'
 ])compare(s);
 compare('print(input("batch"), input("batch")==input("batch"))',null,{batch:{b:3,a:[true,null,2.5],12:"a",1:"ok"}});
 for(const [name,grants] of [
  ["native/workshop",require("./native/workshop.json")],
  ["native/workshop",{"file.batch":{budget:4230,maxLines:15},"device.system":{platform:"test",arch:"arm64"}}],
  ["sentry/review",require("./sentry/grants.json")],
  ["guard/guard",{guard:{cap:4096,calls:[{tool:"read_file",scope:"workspace",kib:1024},{tool:"write_file",scope:"restricted",kib:4}]}}],
  ["guard/learn",{training:[{kib:30,review:false},{kib:1024,review:true}]}],
  ["replay/policy",{replay:{high:"review",events:[{category:"CLEAN",event_type:"TOOL_CALL",severity:"LOW"}]}}]
 ])compare(name,fs.readFileSync(name+".pxb"),grants);
 for(const s of ["print(3/0)","let x=[1]\nprint(x[2])","print({a:1}.b)","assert(false)","print(sqrt(-1))",
 "discover r for x in [] maximize x","fn f(){return f()} f()","print(range(1,9,0))","let a: Any=1\nprint(a[2])",
 'print("partial")\nprint(input("secret"))',"while true {}","print(range(20001))","print(9007199254740991+1)"]){
  const b=V.encode(V.compile(s));let expected;
  try{V.load(b)}catch(e){expected={error:e.message,line:e.at.line,col:e.at.col}}
  a.ok(expected);const r=native(b);a.equal(r.status,1);a.equal(r.stdout,"");a.deepEqual(JSON.parse(r.stderr),expected,s);errors++
 }
 const b=Buffer.from(V.encode(V.compile("print(3)")));
 function bad(x){const r=native(x,null,"verify");a.equal(r.status,1);a.match(r.stderr,/PXB/);broken++}
bad(b.subarray(0,15));bad(b.subarray(1));bad(Buffer.concat([b,Buffer.alloc(1)]));
for(const i of [0,4,8,12,16,21,b.length-1]){const x=Buffer.from(b);x[i]^=1;bad(x)}
// Recompute the checksum so the loader has to inspect the metadata and opcodes.
for(const mutate of [
 (x,p)=>x.writeUInt32LE(999,p),(x,p)=>x.writeUInt32LE(999,p+4),
 (x,p)=>x.writeUInt32LE(0,p+8),(x,p)=>x.writeUInt32LE(0,p+12),
 x=>x[20]=255,(x,p)=>x.writeUInt32LE(V.OPS.indexOf("BIN"),p)
]){
 const x=Buffer.from(b);mutate(x,20+x.readUInt32LE(8));x.writeUInt32LE(crc32(x.subarray(20)),16);bad(x)
}

 a.deepEqual([...ops].sort(),[...V.OPS].sort());
 const builtins=Object.keys(P.runtime().arities);
 a.deepEqual(builtins.filter(k=>!calls.has(k)),[]);
 const crypto=require("node:crypto"),S=require("./secure");
 const kp=crypto.generateKeyPairSync("ed25519"),sig=path.join(dir,"app.sig"),pub=path.join(dir,"public.pem");
 const sign=S.sign(b,kp.privateKey.export({type:"pkcs8",format:"pem"}));
 fs.writeFileSync(sig,sign);fs.writeFileSync(file,b);fs.writeFileSync(pub,kp.publicKey.export({type:"spki",format:"pem"}));
 const signed=()=>cp.spawnSync(exe,["signed",file,sig,pub],{encoding:"utf8",windowsHide:true,timeout:10000});
 const good=signed();a.equal(good.status,0,good.stderr);a.equal(good.stdout.trim(),"3");
 const deny=()=>{const r=signed();a.equal(r.status,1);a.equal(r.stdout,"");a.match(r.stderr,/签名验证失败/)};
 fs.writeFileSync(file,V.encode(V.compile("print(4)")));deny();fs.writeFileSync(file,b);
 const wrong=Buffer.from(sign);wrong[0]^=1;fs.writeFileSync(sig,wrong);deny();fs.writeFileSync(sig,sign);
 fs.writeFileSync(pub,crypto.generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"}));deny();
 console.log("PASS 4 Ed25519 cases");
 console.log("PASS",compiled,"identical JS, Go and PX compiles + AST/VM comparisons");
 console.log("PASS",matches,"programs",errors,"diagnostics",broken,"invalid PXB files",ops.size,"opcodes",builtins.length,"builtins")
}finally{fs.rmSync(dir,{recursive:true,force:true})}
