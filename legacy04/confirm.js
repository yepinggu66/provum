"use strict";
// Follow-up after observing the step/spike tradeoff. Fresh calibration and test seeds.
const {score,prepare,save,table}=require("./search");
const E=require("./v03")(),L=require("./expressions")(),M=require("./frozen03.json");
const fs=require("node:fs");
function choose(g,x,y,z){return Math.abs(y-z)>=g.jump && Math.abs(x-y)<=g.agree && (y-z)*(x-z)>0}
function guarded(g){
 const fn=L.compile(L.parse(g.formula));
 return row=>choose(g,row[0],row[1],row[2])?fn(row):row[4]
}
function candidateSet(memory){
 const lib=new Map();
 function add(t){
  if(L.size(t)<=9&&L.depth(t)<=6&&!lib.has(L.exact(t)))lib.set(L.exact(t),L.show(t))
 }
 for(const s of memory.formulas)add(L.parse(s));
 for(const a of ["x","y","b","v","p"])for(const b of ["x","y","b","v","p"]){
  const x=L.parse(a),y=L.parse(b);
  for(const op of ["fast","avg"])add([op,x,y]);
  add(["med",x,y,["b"]])
 }
 return [...lib.values()]
}
function makeGroups(seed,n){
 const groups={};
 for(const [i,k] of ["base","shift"].entries()){
  const d=E.generate(seed+i,k,n).map(prepare);
  for(const t of ["steady","wave","step","spike"])groups[k+"_"+t]=d.filter(r=>r.k===t);
 }
 groups.switch=E.generate(seed+2,"switch",2*n).map(prepare);
 return groups
}
function base(groups){return Object.fromEntries(Object.entries(groups).map(([k,d])=>[k,score(r=>r[4],d)]))}
function assess(g,groups,ref){
 const values={},edges=[];
 for(const [k,data] of Object.entries(groups)){
  const r=score(guarded(g),data);
  values[k]=1-r.rmse/ref[k].rmse;
  if(r.transition)edges.push(1-r.transition/ref[k].transition)
 }
 const gains=Object.values(values),worst=Math.min(...gains),event=Math.min(...edges);
 return {...g,...values,worst,event,reward:gains.reduce((a,b)=>a+b,0)/gains.length+.25*event-.00015*L.size(L.parse(g.formula))}
}
function plan(dir,out){
 const read=file=>JSON.parse(fs.readFileSync(dir+"/"+file));
 const {cfg}=read("frozen.json"),candidates=candidateSet(read("memory.json"));
 const seed=cfg.seed+10000;
 const groups=makeGroups(seed,8),ref=base(groups);
 const all=[];
 for(const jump of [5,7,9,11,13,15,18])for(const agree of [1,2,3,4,6])for(const formula of candidates)
   all.push(assess({jump,agree,formula},groups,ref));
 all.sort((a,b)=>b.reward-a.reward);
 const top=all.filter(r=>r.worst>=-cfg.tolerance && r.event>0).slice(0,20);
 const val=makeGroups(seed+5,40),ref2=base(val);
 const finalists=top.map(({jump,agree,formula})=>assess({jump,agree,formula},val,ref2)).sort((a,b)=>b.reward-a.reward);
 const best=finalists.find(r=>r.worst>=-cfg.tolerance&&r.event>0&&r.reward>0);
 const chosen=best?{jump:best.jump,agree:best.agree,formula:best.formula}:{jump:0,agree:0,formula:"b"};
 fs.mkdirSync(out);
 table(out+"/hypotheses.csv",all);
 if(finalists.length)table(out+"/validation.csv",finalists);
 save(out+"/lock.json",{chosen,seed,limit:cfg.tolerance,count:all.length,shortlist:finalists.length});
}
function test(dir,out){
 const {chosen,seed,limit}=JSON.parse(fs.readFileSync(out+"/lock.json"));
 const {locked}=JSON.parse(fs.readFileSync(dir+"/frozen.json"));
 const methods={baseline:r=>r[4],v02:r=>r[5],evolve:L.compile(L.parse(locked.evolve)),confirm:guarded(chosen)};
 const rows=[],details=[];
 for(const [i,stage] of ["base","shift","switch","server"].entries()){
  const data=E.generate(seed+10+i,stage,i<2?100:200).map(prepare);
  const groups={all:data};
  if(i<2)for(const k of ["steady","wave","step","spike"])groups[k]=data.filter(d=>d.k===k);
  for(const [kind,d] of Object.entries(groups)){
   const ref=score(methods.baseline,d);
   for(const [arm,fn] of Object.entries(methods)){
    const v=score(fn,d);
    rows.push({stage,kind,arm,...v,gain:1-v.rmse/ref.rmse,edgeGain:v.transition?1-v.transition/ref.transition:null})
   }
  }
  for(const [j,d] of data.entries()){
   const a=score(methods.baseline,[d]),b=score(methods.confirm,[d]);
   details.push({stage,index:j,kind:d.k,baseline:a.rmse,confirm:b.rmse,activated:d.rows.slice(5).filter(r=>choose(chosen,r[0],r[1],r[2])).length})
  }
 }
 const checks=rows.filter(r=>r.arm==="confirm" && (r.gain< -limit || (r.kind==="all"&&r.edgeGain<=0)));
 const pass=checks.length===0&&chosen.formula!=="b";
 table(out+"/scores.csv",rows);table(out+"/paired.csv",details);
 save(out+"/report.json",{rows,pass,checks});
 console.log(chosen,pass);
 console.table(rows.filter(r=>r.arm==="confirm").map(r=>[r.stage,r.kind,(100*r.gain).toFixed(3),r.edgeGain===null?"":(r.edgeGain*100).toFixed(2)]));
}
module.exports={choose,guarded,plan,test};
if(require.main===module){plan(process.argv[2],process.argv[3]);test(process.argv[2],process.argv[3])}
