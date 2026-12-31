"use strict";
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const P=require("./px-core"),V=require("./pxvm"),emit=require("./pxwasm");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"pxtest16-"));
const read=p=>fs.readFileSync(p,"utf8").replace(/^\uFEFF/,"");
const emitter=read("native/boot/wasm.px"),exe=process.env.PXVM||path.resolve("pxvm.exe");
const at=name=>path.join(tmp,name);
function run(bin,args,status=0){
 const r=cp.spawnSync(bin,args,{timeout:30000,encoding:"utf8",windowsHide:true,env:{Path:"",SystemRoot:process.env.SystemRoot||""}});
 if(r.error)throw r.error;
 a.equal(r.status,status,r.stderr+" "+args.join(" "));
 return r
}
let total=0;
function kernel(src,fixture){
 const {bytes,mod}=emit(P,V,emitter,src);
 a.ok(WebAssembly.validate(bytes));
 a.deepEqual(WebAssembly.Module.imports(mod),[]);
 a.deepEqual(WebAssembly.Module.exports(mod),[{name:"kernel",kind:"function"}]);
 const file=at(++total+".px"),target=file+".wasm";
 fs.writeFileSync(file,src);
 run(exe,["wasm",file,target]);
 a.deepEqual(fs.readFileSync(target),Buffer.from(bytes));
 if(fixture){
  run(exe,["wasm",file,target],1);
  a.deepEqual(fs.readFileSync(target),fs.readFileSync(fixture));
  run(process.execPath,["px.js","wasm",file,target],2);
  run(process.execPath,["px.js","wasm",file,target+".wasm"]);
  a.deepEqual(fs.readFileSync(target+".wasm"),Buffer.from(bytes))
 }
 return new WebAssembly.Instance(mod).exports.kernel
}
try{
 a.deepEqual(Buffer.from(V.encode(V.compile(emitter))),fs.readFileSync("native/boot/wasm.pxb"));
 const curve=kernel(read("scalar/curve.px"),"scalar/curve.wasm");
 for(let i=-10000;i<=10000;i++)a.equal(curve(i/8),Math.abs(i/8)*0.25+1.625);
 const dev=kernel(read("lab/deviation.px"),"lab/deviation.wasm");
 a.deepEqual([94.9,95,100,105,105.1].map(dev),[1,0,0,0,1]);
 const fac=kernel("fn kernel(x:Int)->Int{ if x<=1 {return 1} else {return x*kernel(x-1)} }");
 a.equal(fac(10),3628800);
 for(const x of [19,101,0.5,NaN,Infinity,-Infinity,2**53])a.throws(()=>fac(x),WebAssembly.RuntimeError);
 a.equal(fac(3),6);
 const loop=kernel("fn kernel(x:Int)->Int{let s=0;while x>0{x=x-1;if x%2!=0{continue} if x==2{break} s=s+x} return s}");
 a.equal(loop(8),10);
 const logic=kernel("fn kernel(x:Int)->Bool{return x==0 || (x>=2 && 12%x==0)}");
 a.deepEqual([0,1,2,3,5,-2].map(logic),[1,0,1,1,0,0]);
 const shadow=kernel("fn kernel(x:Int)->Int{let n=x;if x>=0{let n=77;n=n+1} return n}");
 a.equal(shadow(3),3);
 const finite=kernel("fn kernel(x:Float)->Float{return sqrt(1.0/x)}");
 for(const x of [0,-1,NaN,-Infinity,Infinity])a.throws(()=>finite(x),WebAssembly.RuntimeError);
 a.equal(finite(0.25),2);
 const spin=kernel("fn kernel(x:Int)->Int{while x==1{continue} return x}");
 a.throws(()=>spin(1),WebAssembly.RuntimeError);a.equal(spin(0),0);
 const signed=kernel("fn kernel(x:Int)->Int{return x%7}");
 a.equal(signed(-22),-1);a.equal(signed(Number.MAX_SAFE_INTEGER),Number.MAX_SAFE_INTEGER%7);
 const guard=kernel("fn kernel(x:Int)->Int{return x+1}");
 a.throws(()=>guard(Number.MAX_SAFE_INTEGER),WebAssembly.RuntimeError);
 const conv=kernel("fn kernel(x:Float)->Int{return int(-float(abs(x)))}");
 a.equal(conv(2.8),-2);
 const flag=kernel("fn test(v:Bool)->Bool{return !v} fn kernel(x:Int)->Bool{return test(x>=0)==true}");
 a.equal(flag(-1),1);a.equal(flag(1),0);
 const invalid=["print(1)","fn k(x:Int)->Int{return x}","fn kernel(x)->Int{return x}",
 "fn kernel(x:Int)->Int{if x>0{return x}}","fn kernel(x:Int)->Int{return input(\"key\")}",
 "fn kernel(x:Float)->Float{return x%2.0}","fn kernel(x:Int)->Int{return [x][0]}",
 "fn kernel(x:Int)->Int{let y:Any=x;return y}","fn kernel(x:Int)->Int{return 0.25}"];
 for(const src of invalid){
  a.throws(()=>emit(P,V,emitter,src));
  fs.writeFileSync(at("bad.px"),src);
  run(exe,["wasm",at("bad.px"),at("bad.wasm")],1);
  a.equal(fs.existsSync(at("bad.wasm")),false)
 }
 console.log("PASS V1.6",total,"identical Wasm modules, 20001 numeric points, 5 thresholds,",invalid.length,"rejections, runtime traps and reset")
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
