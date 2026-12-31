"use strict";
const fs=require("node:fs"),P=require("./px-core"),V=require("./pxvm");
const assert=require("node:assert/strict"),{performance}=require("node:perf_hooks");
const programs={
 loop:"let total=0; for x in range(1,2001) { total=total+x } print(total)",
 recursion:"fn fib(n: Int) -> Int { if n < 2 {return n} return fib(n-1)+fib(n-2) } print(fib(14))",
 filter:fs.readFileSync("examples/filter.px","utf8").replace(/^\uFEFF/,""),
 capacity:fs.readFileSync("examples/capacity.px","utf8").replace(/^\uFEFF/,"")
};
const repetitions=10,batches=11;
const report={node:process.version,platform:process.platform,arch:process.arch,repetitions,batches,
 unit:"median ms per run across warmed batches; execution excludes parsing or decoding; vm revalidates, prepared verifies once before timing",cases:{}};
for(const [name,src] of Object.entries(programs)){
 const tree=P.parse(src),bin=V.encode(V.compile(src)),mod=V.decode(bin);
 const prepared=V.prepare(bin);const ref=P.execute(tree),r=V.execute(mod);
 for(const k of ["output","traces"])assert.deepEqual(ref[k],r[k]);
 assert.deepEqual(prepared(),r);
 const actions={prepared,ast:()=>P.execute(tree),vm:()=>V.execute(mod),compileEncode:()=>V.encode(V.compile(src)),decodeVerify:()=>V.decode(bin)};
 const times=Object.fromEntries(Object.keys(actions).map(k=>[k,[]]));
 for(let i=-4;i<batches;i++){
  const order=Object.keys(actions);
  if(i%2)order.reverse();
  for(const k of order){
   const t=performance.now();
   for(let j=0;j<repetitions;j++)actions[k]();
   if(i>=0)times[k].push((performance.now()-t)/repetitions)
  }
 }
 const data={bytes:bin.length,astSteps:ref.steps,instructions:r.instructions};
 for(const [k,x] of Object.entries(times))data[k]=+x.slice().sort((a,b)=>a-b)[Math.floor(batches/2)].toFixed(5);
 data.preparedOverVm=+(data.prepared/data.vm).toFixed(3);
 data.vmOverAst=+(data.vm/data.ast).toFixed(2);
 report.cases[name]={...data,batchMsPerRun:times};
}
console.log(JSON.stringify(report,null,2));

