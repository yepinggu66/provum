"use strict";
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),px={...require("./px-core"),run:require("./pxvm").run};
let passed=0;
function test(name,fn){fn();passed++;console.log("ok",name)}
function expect(src,...lines){a.deepEqual(px.run(src).output,lines)}
function bad(src,rx){a.throws(()=>px.run(src),e=>e instanceof px.PXError&&rx.test(e.message)&&e.at.line>0&&e.at.col>0)}
const examples={recursion:"6 ! = 720",geometry:"面积 100",sets:"[1, 3, 5]",planning:"选中方案 C",primes:"29, 31",filter:"训练 RMSE 2.2889"};
for(const [k,v] of Object.entries(examples))test(k,()=>a.ok(px.run(fs.readFileSync(path.join(__dirname,"examples",k+".px"),"utf8").replace(/^\uFEFF/,"")).output.join(" ").includes(v)));
test("precedence",()=>expect("print(2+3*4, (2+3)*4, 10-2-3, -3%2)","14 20 5 -1"));
test("short circuit",()=>expect("print(false && 1/0>2, true || unknown())","false true"));
test("comments",()=>expect('print("# //") // ignored\n# note\nprint(1)',"# //","1"));
test("unicode",()=>expect('let 面积=5\nprint(面积, len("🌏中"), "🌏中"[1])',"5 2 中"));
test("scope",()=>expect("let x=7;fn f(){return x} fn g(x){return f()} print(g(1))","7"));
test("branch",()=>expect("if false {print(1)}else if true{print(2)}else{print(3)}","2"));
test("while",()=>expect("let x=0;while true{x=x+1;if x==3{break}} print(x)","3"));
test("range",()=>expect("print(range(5,0,-2),range(0))","[5, 3, 1] []"));
test("floats",()=>expect("print(type(2/2),type(2.0),type(2),int(-1.8), round(sqrt(2),3))","Float Float Int -1 1.414"));
test("math",()=>expect("print(abs(-7),pow(2,3),log(1),cos(0),sin(0),min([2,3]),max([2,3]),sum([1,2]),mean([1,2]))","7 8 0 1 0 2 3 3 1.5"));
test("sets",()=>expect("let a=set([3,3,4]);let b=set([2,3]); print(sort(union(a,b)), sort(intersect(a,b)), 4 in a)","[2, 3, 4] [3] true"));
test("object keys",()=>expect('let obj={constructor: 7,a: [1,2]};print(obj.constructor,obj["a"][1],keys(obj))','7 2 ["constructor", "a"]'));
test("tie",()=>expect("discover w for x in [4,3,1] minimize 0; print(w.value,w.score,w.feasible,w.checked)","4 0 3 3"));
test("filter trace",()=>a.deepEqual(px.run("discover a for k in range(8) where k%2==1 maximize k").traces,[{name:"a",checked:8,feasible:4,goal:"maximize",score:7}]));
test("syntax location",()=>{try{px.parse("let n=1\nprint(n + )");a.fail()}catch(e){a.equal(e.at.line,2);a.equal(e.at.col,11)}});
test("AST",()=>a.equal(px.parse("print(1+2*3)").body[0].value.args[0].right.op,"*"));
for(const [src,rx] of [
 ["let x=1;x=2.0",/需要 Int/],["let y: Unknown=1",/未知类型/],["fn f(x,x){}",/重复/],["fn f()->Int{return false} print(f())",/需要 Int/],
 ["if 1 {}",/Bool/],["print(3/0)",/零/],["print(1%0)",/零/],["print(unknown)",/未声明/],["print(missing())",/未知函数/],
 ["let a={a:2,a:1}",/重复/],["print([1][-1])",/越界/],["print({}.toString)",/没有字段/],["print(9007199254740991+1)",/整数/],
 ["print(range(1,10,0))",/步长/],["print(range(30000))",/长度/],["return 2",/函数/],["continue",/循环/],
 ["fn f(){return f()} f()",/100/],["while true {}",/步数/],["discover a for k in [] minimize 1",/候选/],
 ['discover a for k in [1] minimize "hello"',/需要/],["print(sqrt(-1))",/有限/],["assert(false)",/断言/],["let a=1;let a=2",/重复/],
 ["print(1.2.3)",/变量名/],["fn f(x){return x} f()",/参数/],["let a: Int = null",/需要 Int/]
])test("reject "+src,()=>bad(src,rx));
console.log("PASS "+passed);
