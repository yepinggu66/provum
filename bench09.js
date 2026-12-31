"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),{performance}=require("node:perf_hooks");
const V=require("./pxvm"),G=require("./guard/core"),A=require("./guard/cli");
const bytes=fs.readFileSync("guard/guard.pxb"),mod=V.decode(bytes),ready=V.prepare(bytes);
const sample=require("./guard/demo.json").calls;
const output={node:process.version,platform:process.platform,arch:process.arch,unit:"ms per batch; median of 11 alternating batches after 4 warmups",cases:[]};
const median=arr=>+arr.slice().sort((a,b)=>a-b)[Math.floor(arr.length/2)].toFixed(6);
for(const count of [1,64,128]){
 const calls=Array.from({length:count},(_,i)=>({...sample[i%sample.length],seq:i+1}));
 const check=()=>G.evaluate(calls,opt=>V.execute(mod,opt)),reuse=()=>G.evaluate(calls,ready);
 a.deepEqual(check(),reuse());
 const times={check:[],reuse:[]},rounds=count===1?300:12;
 for(let i=-4;i<11;i++){
  const order=Object.entries({check,reuse});if(i%2)order.reverse();
  for(const [key,fn] of order){
   const t=performance.now();for(let j=0;j<rounds;j++)fn();
   const cost=(performance.now()-t)/rounds;if(i>=0)times[key].push(cost)
  }
 }
 output.cases.push({count,rounds,check:median(times.check),reuse:median(times.reuse),times})
}
async function measure(){
 const lines=sample.map(x=>JSON.stringify(x)+"\n").join("").repeat(50);
 const start=performance.now();let count=0;
 await A.stream([lines],row=>{a.notEqual(row.reason,"UNAVAILABLE");count++});
 output.stream={count,elapsedMs:+(performance.now()-start).toFixed(3)};
 console.log(JSON.stringify(output,null,2))
}
measure().catch(e=>{console.error(e);process.exitCode=1})
