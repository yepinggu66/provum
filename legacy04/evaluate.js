"use strict";
const fs=require("node:fs"),E=require("./v03")(),L=require("./expressions")();
const {score,prepare,trainSet,save,table}=require("./search");
const read=path=>JSON.parse(fs.readFileSync(path,"utf8").replace(/^\uFEFF/,""));
const measures=(formula,rows)=>score(L.compile(L.parse(formula)),rows);
const change=(a,b)=>1-a/b;
function plan(dir){
 const {cfg,locked}=read(dir+"/frozen.json");
 const data=trainSet(cfg.seed+2000,10);
 const archive=read(dir+"/memory.json").formulas;
 const groups=Object.fromEntries(["steady","wave","step","spike","switch"].map(k=>[k,data.filter(s=>s.k===k)]));
 const base=measures("b",data);
 const ref=Object.fromEntries(Object.entries(groups).map(([k,d])=>[k,measures("b",d).rmse]));
 const candidates=archive.map(f=>{
  const r=measures(f,data);
  const gains=Object.fromEntries(Object.entries(groups).map(([k,d])=>[k,change(measures(f,d).rmse,ref[k])]));
  return {formula:f,overall:change(r.rmse,base.rmse),edge:change(r.transition,base.transition),gains,
          worst:Math.min(...Object.values(gains)),size:L.size(L.parse(f))}
 });
 const eligible=candidates.filter(r=>r.worst>=-cfg.tolerance&&r.overall>0&&r.edge>0);
 const balanced=eligible.sort((a,b)=>b.edge-a.edge)[0]?.formula||"b";
 const precise=candidates.slice().sort((a,b)=>b.overall-a.overall)[0].formula;
 const targets={baseline:"b",v02:"v",evolve:locked.evolve,random:locked.random,balanced,precise};
 const hypotheses=candidates.map(r=>({formula:r.formula,expect:r.edge>0?"lower_event_error":"no_event_gain",strongest:Object.keys(r.gains).sort((a,b)=>r.gains[b]-r.gains[a])[0],
   eligible:eligible.includes(r),...r}));
 save(dir+"/plan.json",{targets,hypotheses,seed:cfg.seed,tolerance:cfg.tolerance});
}
function test(dir){
 const {targets,hypotheses,seed,tolerance}=read(dir+"/plan.json");
 const {picks}=read(dir+"/frozen.json");
 const results=[],perTrial=[],verdict=[];
 for(const [index,stage,n] of [[0,"base",100],[1,"shift",100],[2,"switch",200],[3,"server",200]]){
  const all=E.generate(seed+4000+index,stage,n).map(prepare);
  const groups={all};
  if(stage==="base"||stage==="shift")for(const k of ["steady","wave","step","spike"])groups[k]=all.filter(s=>s.k===k);
  for(const [kind,data] of Object.entries(groups)){
   const b=measures("b",data);
   for(const [arm,f] of Object.entries(targets)){
    const r=measures(f,data);
    results.push({stage,kind,series:data.length,arm,...r,gain:change(r.rmse,b.rmse),edgeGain:b.transition?change(r.transition,b.transition):null})
   }
  }
  picks.forEach((p,i)=>{
   for(const [arm,f] of Object.entries(p))perTrial.push({stage,trial:i,arm,...measures(f,all)})
  });
  const b=measures("b",all);
  for(const h of hypotheses){
   const r=measures(h.formula,all);
   const gain=change(r.rmse,b.rmse),edgeGain=change(r.transition,b.transition);
   const scene=groups[h.strongest];
   verdict.push({stage,formula:h.formula,expect:h.expect,edgeConfirmed:(edgeGain>0)===(h.expect==="lower_event_error"),
       strongest:h.strongest,sceneGain:scene?change(measures(h.formula,scene).rmse,measures("b",scene).rmse):null,
       gain,edgeGain,pass:gain>=-tolerance&&edgeGain>0})
  }
 }
 const checks={};
 for(const key of ["evolve","random","precise","balanced"]){
  const rows=results.filter(r=>r.arm===key);
  const failures=rows.filter(r=>r.gain< -tolerance || (r.kind==="all"&&!(r.edgeGain>0)));
  checks[key]={pass:!failures.length&&targets[key]!=="b",failures:failures.map(r=>r.stage+"/"+r.kind)}
 }
 table(dir+"/scores.csv",results);table(dir+"/perTrial.csv",perTrial);table(dir+"/hypotheses.csv",verdict);
 save(dir+"/report.json",{results,checks,perTrial,verdict});
 console.log(targets,checks);
 console.table(results.filter(r=>r.kind==="all"&&r.arm!=="v02").map(r=>[r.stage,r.arm,r.rmse.toFixed(4),(r.gain*100).toFixed(2),r.transition.toFixed(4),(r.edgeGain*100).toFixed(2)]));
}
module.exports={plan,test};
if(require.main===module){plan(process.argv[2]);test(process.argv[2])}
