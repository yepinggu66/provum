"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),{performance}=require("node:perf_hooks");
const old=require(require("node:path").resolve(process.argv[2]||"./reference09","pxvm")),current=require("./pxvm");
const source={
 loop:"let total=0; for x in range(1,2001) { total=total+x } print(total)",
 recursion:"fn fib(n: Int) -> Int { if n < 2 {return n} return fib(n-1)+fib(n-2) } print(fib(14))",
 filter:fs.readFileSync("examples/filter.px","utf8").replace(/^\uFEFF/,""),
 capacity:fs.readFileSync("examples/capacity.px","utf8").replace(/^\uFEFF/,"")
};
const report={node:process.version,platform:process.platform,arch:process.arch,warmup:5,batches:15,repetitions:20,cases:{}};
const median=arr=>+arr.slice().sort((a,b)=>a-b)[Math.floor(arr.length/2)].toFixed(6);
for(const [key,src] of Object.entries(source)){
 const bytes=old.encode(old.compile(src));
 a.deepEqual(current.encode(current.compile(src)),bytes);
 const cases={v09:old.prepare(bytes),v10:current.prepare(bytes)};
 a.deepEqual(cases.v09(),cases.v10());
 const times={v09:[],v10:[]};
 for(let i=-report.warmup;i<report.batches;i++){
  const order=Object.entries(cases);if(i%2)order.reverse();
  for(const [name,exec] of order){
   const t=performance.now();for(let j=0;j<report.repetitions;j++)exec();
   const cost=(performance.now()-t)/report.repetitions;
   if(i>=0)times[name].push(cost)
  }
 }
 const before=median(times.v09),after=median(times.v10);
 report.cases[key]={before,after,changePercent:+(100*(after/before-1)).toFixed(2),times}
}
console.log(JSON.stringify(report,null,2))

