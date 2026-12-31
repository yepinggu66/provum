"use strict";
function Replay(E,L,M,config){
 const {jump,agree,formula}=config;
 return function run(xs,custom=formula,mode="confirm"){
  if(!["confirm","always"].includes(mode))throw Error("unknown mode");
  const step=L.stream(E,M),op=L.compile(L.parse(custom));
  let p;
  return xs.map((x,i)=>{
   const r=step(x);r[3]=i?p:x;
   const [,y,z,,b,v]=r;
   const fired=mode==="always"||(Math.abs(y-z)>=jump&&Math.abs(x-y)<=agree&&(y-z)*(x-z)>0);
   p=fired?op(r):b;
   return {index:i,reading:x,v02:v,v03:b,v04:p,active:+fired}
  })
 }
}
function parseCSV(text){
 if(text.length>3000000)throw Error("文件超过 3 MB");
 const lines=text.trim().split(/\r?\n/);
 if(lines[0].trim()==="reading")lines.shift();
 if(!lines.length||lines.length>100000)throw Error("请提供 1 至 100000 行读数");
 return lines.map((s,i)=>{
  const x=Number(s);
  if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s.trim())||!Number.isFinite(x)||Math.abs(x)>1e12)throw Error("第 "+(i+1)+" 个读数无效");
  return x
 })
}
function asCSV(data){
 const keys=Object.keys(data[0]);
 return [keys.join(","),...data.map(r=>keys.map(k=>r[k]).join(","))].join("\r\n")+"\r\n"
}
if(typeof module!=="undefined")module.exports={Replay,parseCSV,asCSV};
