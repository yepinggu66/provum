"use strict";
const {performance}=require("node:perf_hooks"),assert=require("node:assert/strict");
const V=require("./pxvm"),cli=require("./replay/cli"),core=require("./replay/core");
const demo=require("./replay/demo.json").events;
const bytes=cli.policy(),execute=V.prepare(bytes);
const results={node:process.version,platform:process.platform,arch:process.arch,
 method:"Simulated records, in-process. Includes validation, sorting, projection, PXVM, comparison and summary. Excludes startup, disk, SQLite, worker and UI. Two warmups, seven measured runs.",
 workloads:[]};
for(const count of [500,10000]){
 const data=Array.from({length:count},(_,i)=>({...demo[i%demo.length],seq:i+1}));
 const ms=[];
 let summary;
 for(let i=-2;i<7;i++){
  const start=performance.now(),r=core.run(data,"review",execute);
  const elapsed=performance.now()-start;
  if(i>=0)ms.push(+elapsed.toFixed(3));
  if(summary)assert.deepEqual(summary,r.summary);
  summary=r.summary
 }
 results.workloads.push({count,ms,medianMs:[...ms].sort((a,b)=>a-b)[3],summary})
}
console.log(JSON.stringify(results,null,2));
