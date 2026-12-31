"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),{crc32}=require("node:zlib");
const P=require("./px-core"),V=require("./pxvm");
let matches=0,errors=0,statics=0,broken=0;
const diagnostic=e=>e instanceof P.PXError&&e.at.line>0&&e.at.col>0;
const rejected=e=>diagnostic(e)&&e.message.startsWith("PXB ");
function compare(src,fixture){
 const expected=P.run(src),m=V.compile(src),bytes=V.encode(m);
 if(fixture)a.deepEqual(Buffer.from(bytes),fixture);
 a.deepEqual(bytes,V.encode(V.decode(bytes)));
 const trace=[],direct=V.execute(m),roundtrip=V.load(bytes,{trace:e=>trace.push(e)});
 for(const result of [direct,roundtrip]){
  for(const k of ["output","traces"])a.deepEqual(result[k],expected[k]);
  a.equal(result.instructions,trace.length)
 }
 a.equal(trace.at(-1).op,"HALT");matches++
}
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
for(const s of ["print(3/0)","let x=[1]\nprint(x[2])","print({a:1}.b)","assert(false)","print(sqrt(-1))",
 "discover r for x in [] maximize x","fn f(){return f()} f()","print(range(1,9,0))","let a: Any=1\nprint(a[2])"]){
 const bytes=V.encode(V.compile(s));
 const failure=fn=>{try{fn()}catch(e){a.ok(diagnostic(e));return [e.message,e.at.line,e.at.col]}a.fail(s)};
 a.deepEqual(failure(()=>V.load(bytes)),failure(()=>P.run(s)),s);errors++
}
for(const s of ['let n: Int="bad"','fn f(x: Int){} f(false)','fn f()->Bool{return 1}','print(missing)',
 'if false {missing()}','let x=1;let x=2','fn x(a){} x()','if 3 {}','let a=1;a="bad"','fn f(){print(undeclared)}']){
 a.throws(()=>V.compile(s),diagnostic);statics++
}
const b=Buffer.from(V.encode(V.compile("print(3)")));
function bad(x){a.throws(()=>V.decode(x),rejected);broken++}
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
function corrupt(src,change,pattern){
 const m=V.compile(src);change(m.code,m.funcs);
 a.throws(()=>V.execute(m),e=>rejected(e)&&pattern.test(e.message));broken++
}
corrupt("print(1)",c=>c[1].arg=["missing",1],/CALL/);
corrupt("fn f(){} f()",c=>c[0].arg[1]=1,/CALL/);
corrupt("if true {} fn f(){}",(c,f)=>c[1].arg=f[1].entry,/JFALSE/);
corrupt("print(1)",c=>Object.assign(c[0],{op:"POP",arg:null}),/下溢/);
corrupt("print(1)",c=>c[0].arg=["Int",0.25],/CONST/);
corrupt("if true {print(1)}",c=>c.find(t=>t.op==="POP").op="DUP",/合并/);
corrupt("if true {}",c=>c[2].op="LEAVE",/控制流/);
corrupt("for n in [] {}",c=>c.find(t=>t.op==="CLOSE").op="FINISH",/迭代/);
corrupt("fn f(){}",c=>Object.assign(c[1],{op:"ENTER",arg:null}),/栈高度/);
corrupt("print(1)",(c,f)=>f[0].entry=1,/函数表/);
a.throws(()=>V.run("while true {}",{steps:100}),e=>diagnostic(e)&&/步数/.test(e.message));
// A precompiled file must execute without parsing or entering the AST interpreter.
const previous={parse:P.parse,execute:P.execute,run:P.run,lex:P.lex};
try{
 for(const k of Object.keys(previous))P[k]=()=>a.fail("unexpected AST path "+k);
 a.match(V.load(fs.readFileSync("bytecode/capacity.pxb")).output[0],/240/);
}finally{Object.assign(P,previous)}
console.log("PASS",{matches,errors,statics,broken,budget:1,standalone:1});
