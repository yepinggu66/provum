"use strict";
const fs=require("node:fs");
const E=require("./v03")(),M=require("./frozen03.json"),L=require("./expressions")();
const {show,parse,size,depth,exact,compile}=L;
const kinds=["steady","wave","step","spike","switch"];
function rng(seed){let s=seed;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return(s+.5)/4294967296}}
function prepare(s){
 const step=L.stream(E,M), rows=s.raw.map(step),edge=new Set();
 for(const i of s.events)for(let j=0;j<3;j++)edge.add(i+j);
 return {k:s.k,t:s.clean,rows,edge}
}
function trainSet(seed,n){
 return [...E.generate(seed,"base",n),...E.generate(seed+1,"shift",n),...E.generate(seed+2,"switch",n)].map(prepare)
}
function score(fn,data){
 let sum=0,n=0,es=0,en=0;
 for(const {rows,t,edge} of data){
  let p=rows[0][0];
  for(let i=0;i<rows.length;i++){
   const r=rows[i];r[3]=p;p=fn(r);
   if(i<5)continue;
   const d=(p-t[i])**2;
   sum+=d;n++;
   if(edge.has(i)){es+=d;en++}
  }
 }
 return {rmse:Math.sqrt(sum/n),transition:en?Math.sqrt(es/en):null}
}
function assess(t,data,cfg){
 const r=score(compile(t),data);
 return {formula:show(t),nodes:size(t),...r,loss:r.rmse+cfg.transition*(r.transition||0)+cfg.complexity*size(t)}
}
const probe=E.generate(18801,"switch",1)[0].raw.slice(0,96).concat([1,40,-3,1,1,2,20,18,-30]);
function fingerprint(t){
 const step=L.predictor(E,M,show(t));
 return probe.map(x=>Math.round(step(x).output*1e7)).join(",")
}
function parts(t){return [t,...t.slice(1).flatMap(parts)]}
function search(cfg,trial,arm,train,val,memory=[]){
 const u=rng(cfg.seed+trial*120+11);
 const pick=a=>a[Math.floor(u()*a.length)];
 const leaf=()=>[pick(["b","b","x","x","p","y","v","z","s"])];
 const near=()=>pick(["near2","near5","near10"]);
 function fresh(h=3){
  if(!h)return leaf();
  const k=pick(["avg","fast","med",near()]);
  return [k,...Array.from({length:L.arity[k]},()=>u()<.63?leaf():fresh(h-1))]
 }
 function replace(t,v){
  if(t.length===1||u()<.18)return v;
  const i=1+Math.floor(u()*(t.length-1)),a=t.slice();
  a[i]=replace(t[i],v);return a
 }
 const rows=[],rounds=[],reject={shape:0,exact:0,probe:0};
 const seen=new Set(),probed=new Set();
 let elite=[];
 const start=memory.slice(0,Math.floor(cfg.budget/3)).map(parse);
 for(let g=0;g<cfg.rounds;g++){
  let best=Infinity;
  for(let j=0;j<cfg.budget;j++){
   let t,origin,parent="",donor="";
   for(let attempt=0;attempt<10000;attempt++){
    origin="random";parent=donor="";
    if(!g&&!attempt&&j<start.length){t=start[j];origin="memory"}
    else if(!g||arm==="random"||attempt>14||u()<.15)t=fresh();
    else{
     const a=pick(elite);parent=show(a);
     switch(Math.floor(5*u())){
      case 0: t=replace(a,fresh(2));origin="mutate";break;
      case 1:{const b=pick(elite);donor=show(b);t=replace(a,pick(parts(b)));origin="cross";break}
      case 2: t=[near(),leaf(),leaf(),a,pick([leaf(),fresh(1)])];origin="branch";break;
      case 3: t=[near(),leaf(),leaf(),pick([leaf(),fresh(1)]),a];origin="reverse";break;
      default:t=[pick(["avg","fast"]),a,pick([leaf(),fresh(1)])];origin="combine"
     }
    }
    if(!size(t)||size(t)>cfg.max_nodes||depth(t)>6){reject.shape++;continue}
    const key=exact(t);
    if(seen.has(key)){reject.exact++;continue}
    seen.add(key);
    const sig=fingerprint(t);
    if(probed.has(sig)){reject.probe++;continue}
    probed.add(sig);break
   }
   const r=assess(t,train,cfg);
   rows.push({trial,arm,g:g+1,origin,parent,donor,...r});
   if(rows.length!==probed.size)throw Error("candidate budget exhausted");
   best=Math.min(best,r.loss)
  }
  const leaders=rows.slice().sort((a,b)=>a.loss-b.loss).slice(0,10);
  elite=leaders.map(r=>parse(r.formula));
  rounds.push({trial,arm,g:g+1,best,record:leaders[0].loss,formula:leaders[0].formula});
 }
 const finalists=elite.slice(0,6).map(t=>({trial,arm,...assess(t,val,cfg)})).sort((a,b)=>a.loss-b.loss);
 return {rows,rounds,reject,finalists,winner:finalists[0]}
}
function save(path,obj){fs.writeFileSync(path,JSON.stringify(obj,null,2),{flag:"wx"})}
function table(path,rows){
 const keys=Object.keys(rows[0]),csv=[keys.join(","),...rows.map(r=>keys.map(k=>'"'+String(r[k]??"").replaceAll('"','""')+'"').join(","))];
 fs.writeFileSync(path,csv.join("\n")+"\n",{flag:"wx"})
}
function run(program,out,prior){
 const cfg=L.config(fs.readFileSync(program,"utf8"));
 const mem=prior?JSON.parse(fs.readFileSync(prior,"utf8")):null;
 if(mem&&Math.abs(mem.seed-cfg.seed)<5000)throw Error("memory requires a fresh seed at least 5000 away");
 fs.mkdirSync(out);
 const all=[],rounds=[],validation=[],picks=[],rejections=[];
 for(let i=0;i<cfg.trials;i++){
  const base=cfg.seed+120*i,train=trainSet(base,4),val=trainSet(base+5,5);
  const chosen={};
  for(const arm of ["evolve","random"]){
   const s=search(cfg,i,arm,train,val,mem?.formulas||[]);
   all.push(...s.rows);rounds.push(...s.rounds);validation.push(...s.finalists);
   chosen[arm]=s.winner.formula;rejections.push({trial:i,arm,...s.reject});
  }
  picks.push(chosen);
  console.log(i,chosen);
 }
 table(out+"/history.csv",all);table(out+"/generations.csv",rounds);
 table(out+"/validation.csv",validation);table(out+"/reject.csv",rejections);
 const calibration=trainSet(cfg.seed+2000,10),locked={baseline:"b",v02:"v"};
 const ranking=[];
 for(const arm of ["evolve","random"]){
  const rr=picks.map((p,i)=>({arm,trial:i,...assess(parse(p[arm]),calibration,cfg)})).sort((a,b)=>a.loss-b.loss);
  ranking.push(...rr);locked[arm]=rr[0].formula
 }
 const baseline=assess(parse("b"),calibration,cfg);
 const safe=ranking.filter(r=>r.arm==="evolve"&&r.loss<baseline.loss&&r.transition<=baseline.transition*(1+cfg.tolerance));
 locked.guarded=safe.length?safe[0].formula:"b";
 const formulas=[...new Set(ranking.map(r=>r.formula))];
 save(out+"/memory.json",{seed:cfg.seed,formulas,ranking});
 save(out+"/frozen.json",{cfg,picks,locked,calibrationBaseline:baseline});
 return {cfg,locked,picks}
}
module.exports={run,score,prepare,table,save,fingerprint,trainSet,assess};
if(require.main===module)run(...process.argv.slice(2));
