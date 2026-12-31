"use strict";
const A=require("node:assert/strict"),fs=require("node:fs");
const E=require("./v03")(),L=require("./expressions")(),M=require("./frozen03.json"),{Replay,parseCSV}=require("./replay");
const {choose,guarded}=require("./confirm"),{prepare}=require("./search");
const g=require("./followup/lock.json").chosen,run=Replay(E,L,M,g);
const key=s=>L.exact(L.parse(s));
let passed=0;
function test(name,fn){fn();console.log("ok",name);passed++}
test("V03 original scores",()=>{const prev=require("./previous.json");E.test(M).forEach((s,i)=>A.ok(Math.abs(s.stats.blend.error-prev[i].stats.blend.error)<1e-9))});
test("repeated arguments and weights",()=>{A.equal(key("med(x,y,x)"),key("x"));A.equal(key("fast(x,y)"),key("avg(x,avg(y,x))"));A.equal(key("near2(x,y,b,b)"),key("b"));A.notEqual(key("fast(x,y)"),key("fast(y,x)"))});
test("syntax constraints",()=>{for(const bad of ["","x;x","p+x","process.exit()","avg(x)","med(x,y)","near2(x,y,z)","avg(x,".repeat(8)+"p"+")".repeat(8)])A.throws(()=>L.parse(bad))});
test("input validation",()=>{for(const bad of ["","reading","a,8","Infinity","1e42","1\n\n3"])A.throws(()=>parseCSV(bad));A.deepEqual(parseCSV("reading\r\n1\n2"),[1,2])});
test("boundaries and spike rejection",()=>{A.ok(choose(g,17,11,0));A.ok(!choose(g,18,11,0));A.ok(!choose(g,0,20,0));A.ok(choose(g,2,0,20))});
test("no lookahead",()=>{const xs=[1,25,24,2,3,5];A.deepEqual(run(xs),run(xs.concat([20,100])).slice(0,xs.length))});
test("constant series",()=>run(Array(30).fill(5)).forEach(r=>A.equal(r.v04,5)));
test("simulation matches CSV engine",()=>{
 for(const s of E.generate(910,"switch",3)){
  const d=prepare(s),predict=guarded(g),rows=run(s.raw);let p=s.raw[0];
  d.rows.forEach((r,i)=>{r[3]=p;p=predict(r);A.equal(rows[i].v04,p)})
 }
});
test("shared opening candidates",()=>{
 const lines=fs.readFileSync("results/history.csv","utf8").trim().split(/\r?\n/).slice(1);
 const cfg=require("./results/frozen.json").cfg,n=cfg.rounds*cfg.budget;
 A.equal(lines.length,2*n*cfg.trials);
 for(let i=0;i<cfg.trials;i++)for(let j=0;j<cfg.budget;j++)A.equal(lines[2*i*n+j].split('","')[6],lines[(2*i+1)*n+j].split('","')[6])
});
test("guard threshold and final audit",()=>{const s=require("./followup/stress.json");A.equal(s.summary.length,12);A.equal(s.passes,10);A.ok(s.summary.every(r=>r.worst>=-.01))});
test("configuration",()=>{const src=fs.readFileSync("research.px","utf8");A.equal(L.config(src).budget,36);A.throws(()=>L.config(src+"\nseed 1"));A.throws(()=>L.config(src.replace("budget 36","budget 555")))});
console.log(passed,"passed")
