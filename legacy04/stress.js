"use strict";
const E=require("./v03")(),{prepare,score,table,save}=require("./search"),{guarded}=require("./confirm");
const fs=require("node:fs");
function stress(folder){
 const {chosen,seed,limit}=JSON.parse(fs.readFileSync(folder+"/lock.json"));
 const rows=[],summary=[];
 for(let rep=1;rep<=10;rep++){
  const batch=[];
  for(const [k,stage] of ["base","shift","switch","server"].entries()){
   const all=E.generate(seed+100+rep*10+k,stage,k<2?100:200).map(prepare);
   const groups={all};
   if(k<2)for(const kind of ["steady","wave","step","spike"])groups[kind]=all.filter(d=>d.k===kind);
   for(const [kind,d] of Object.entries(groups)){
    const a=score(r=>r[4],d),b=score(guarded(chosen),d);
    const gain=1-b.rmse/a.rmse,edge=b.transition?1-b.transition/a.transition:null;
    batch.push({rep,stage,kind,gain,edge,pass:gain>=-limit&&(kind!=="all"||edge>0)})
   }
  }
  rows.push(...batch)
 }
 const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
 for(const row of rows.slice(0,12)){
  const rr=rows.filter(r=>r.stage===row.stage&&r.kind===row.kind);
  summary.push({stage:row.stage,kind:row.kind,avg:mean(rr.map(r=>r.gain)),worst:Math.min(...rr.map(r=>r.gain)),best:Math.max(...rr.map(r=>r.gain)),
       edge:row.edge!==null?mean(rr.map(r=>r.edge)):null,passes:rr.filter(r=>r.pass).length})
 }
 const passes=Array.from({length:10},(_,i)=>rows.filter(r=>r.rep===i+1).every(r=>r.pass)).filter(Boolean).length;
 table(folder+"/repeat.csv",rows);
 save(folder+"/stress.json",{passes,summary,defaultMode:passes===10?"confirm":"baseline"});
 console.log(passes);
 console.table(summary.map(r=>[r.stage,r.kind,(r.avg*100).toFixed(3),(r.worst*100).toFixed(3),r.passes]));
}
if(require.main===module)stress(process.argv[2]);
