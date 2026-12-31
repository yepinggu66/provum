function Discovery(){
"use strict";
const names=["ema","prior","v02","slow","raw","median","history","quick"];
const attrs=["jump","span","old","accel","trend","ratio","noise","level","product"];
const kinds=["steady","wave","step","spike"];
function rand(s){
  return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return(s+0.5)/4294967296}
}
function generate(seed,mode,n){
 const u=rand(seed), gauss=()=>Math.sqrt(-2*Math.log(u()))*Math.cos(2*Math.PI*u());
 const output=[], shift=mode==="shift";
 for(const k of (mode==="switch"||mode==="server"?[mode]:kinds)){
  for(let trial=0;trial<n;trial++){
   const start=u()*2*Math.PI,amp=4+6*u(),noise=(.9+1.3*u())*(shift?1.45:1);
   const period=shift?18+Math.floor(u()*15):34+Math.floor(u()*47);
   const base=k==="server"?20+120*u():55+45*u(),offset=Math.floor(u()*4);
   let clean=[],raw=[],events=[];
   for(let i=0;i<(k==="switch"?256:180);i++){
    const t=k==="switch"?kinds[(offset+Math.floor(i/64))%4]:k;
    let v=base;
    if(t==="wave"||t==="spike")v+=amp*Math.sin(start+i*2*Math.PI/period);
    if(t==="step")v+=amp*(Math.floor(i/(shift?15:25))%2?1:-1);
    let x=v+noise*gauss();
    if(t==="spike"&&u()<(shift?.11:.065))x+=(u()<.5?-1:1)*(10+12*u());
    if(t==="server"){
     v=base*(1+.25*Math.sin(start+2*Math.PI*i/period)+(i>=55&&i<94?.7:0));
     x=Math.max(0,Math.round((v+Math.sqrt(v)*gauss())*(u()<.025?(u()<.5?.2:1.9):1)));
    }
    if(i>0&&Math.abs(v-clean[i-1])>6)events.push(i);
    raw.push(x);clean.push(v);
   }
   output.push({k,raw,clean,events,trial})
  }
 }
 return output
}
function med(a,b,c){return Math.max(Math.min(a,b),Math.min(Math.max(a,b),c))}
const avg=(a,b)=>(a+b)/2, fast=(a,b)=>(3*a+b)/4;
function stream(){
 let y,z,state,level,activity=1;
 return function push(x){
  if(!Number.isFinite(x)||Math.abs(x)>1e12)throw Error("invalid reading");
  if(!state){state=names.map(()=>x);y=z=level=x}
  const d=x-y,o=y-z;
  const f=[Math.abs(d),Math.abs(x-z),Math.abs(o),Math.abs(d-o),Math.abs(y-level),Math.abs(d)/Math.max(.3,activity),activity,Math.abs(x-level),d*o];
  const [e,p,v,s]=state;
  state=[avg(x,e),avg(x,med(y,z,p)),fast(avg(fast(med(x,y,z),v),x),med(v,x,y)),fast(s,x),x,med(x,y,z),avg(y,z),fast(x,e)];
  z=y;y=x;level=fast(level,x);activity=.87*activity+.13*Math.abs(d);
  return {f,state};
 }
}
function materialize(series){
 const all=[];
 for(const s of series){
  const push=stream();
  s.raw.forEach((x,i)=>{
   const {f,state}=push(x);
   if(i>=5)all.push({f,state,target:s.clean[i],edge:s.events.some(j=>i>=j&&i<j+3)})
  })
 }
 return all
}
function mix(v,m){return v[m[0]]*m[2]+v[m[1]]*(1-m[2])}
function choose(row,tree){
 let t=tree;
 while(!t.m)t=row.f[t.j]<=t.cut?t.l:t.r;
 return t.m
}
function predict(xs,tree){
 const push=stream();
 return xs.map(x=>{const row=push(x);return mix(row.state,choose(row,tree))})
}
const pairs=[];
for(let a=0;a<names.length;a++)for(let b=a;b<names.length;b++)pairs.push([a,b]);
const diag=names.map((_,i)=>pairs.findIndex(([a,b])=>a===i&&b===i));
function stat(){return new Float64Array(pairs.length)}
function add(c,r){
 const a=r.state,y=r.target;
 for(let i=0;i<pairs.length;i++){const [j,k]=pairs[i];c[i]+=(a[j]-y)*(a[k]-y)}
}
function best(c,blend){
 let err=Infinity,m;
 for(let i=0;i<pairs.length;i++){
  const [a,b]=pairs[i];
  if(!blend&&a!==b)continue;
  const A=c[diag[a]],B=c[diag[b]],C=c[i];
  const w=a===b?1:Math.min(1,Math.max(0,(B-C)/Math.max(1e-10,A+B-2*C)));
  const value=A*w*w+B*(1-w)**2+2*C*w*(1-w);
  if(value<err-1e-8){err=value;m=[a,b,w]}
 }
 return {err,m}
}
function fit(rows,features,depth,blend,minLeaf){
 const sum=stat();for(const r of rows)add(sum,r);
 const base=best(sum,blend);
 let loss=base.err*.999,branch;
 if(depth&&rows.length>=minLeaf*2){
  for(const j of features){
   const sorted=rows.slice().sort((a,b)=>a.f[j]-b.f[j]);
   const c=stat(),d=stat();
   for(let i=0;i<sorted.length-minLeaf;i++){
    add(c,sorted[i]);
    if(i+1<minLeaf||i%Math.max(1,Math.floor(rows.length/60))||sorted[i].f[j]===sorted[i+1].f[j])continue;
    for(let p=0;p<c.length;p++)d[p]=sum[p]-c[p];
    const err=best(c,blend).err+best(d,blend).err;
    if(err<loss){loss=err;branch={j,cut:(sorted[i].f[j]+sorted[i+1].f[j])/2}}
   }
  }
 }
 if(!branch)return {m:base.m,n:rows.length};
 const {j,cut}=branch, left=[],right=[];
 for(const r of rows)(r.f[j]<=cut?left:right).push(r);
 return {j,cut,l:fit(left,features,depth-1,blend,minLeaf),r:fit(right,features,depth-1,blend,minLeaf)}
}
function count(t){return t.m?1:count(t.l)+count(t.r)}
function score(rows,tree){
 let total=0,edges=0,n=0;
 for(const r of rows){
  const z=(mix(r.state,choose(r,tree))-r.target)**2;total+=z;
  if(r.edge){edges+=z;n++}
 }
 return {error:Math.sqrt(total/rows.length),transition:n?Math.sqrt(edges/n):null,leaves:count(tree)}
}


function configure(code){
 const limits={seed:[1,9999999],depth:[2,5],leaf:[20,200],transition:[0,1],cost:[0,.05],rounds:[1,4]};
 const cfg={};
 const lines=code.trim().split(/\r?\n/);
 if(lines.shift().trim()!=="discover adaptive")throw Error("首行应为 discover adaptive");
 for(const line of lines){
  if(!line.trim())continue;
  const pair=line.trim().split(/\s+/),k=pair[0],v=Number(pair[1]);
  if(!Object.hasOwn(limits,k)||Object.hasOwn(cfg,k)||pair.length!==2||!(v>=limits[k][0]&&v<=limits[k][1])||(!["transition","cost"].includes(k)&&!Number.isInteger(v)))throw Error("无效参数 "+line);
  cfg[k]=v
 }
 if(Object.keys(cfg).length!==6)throw Error("缺少配置");
 return cfg
}
function train(code){
 const cfg=configure(code),s=cfg.seed;
 const trainRows=materialize(generate(s,"base",10).concat(generate(s+1,"switch",8)));
 const val=materialize(generate(s+2,"base",6).concat(generate(s+3,"switch",6)));
 const u=rand(s+4), history=[],models={},all=attrs.map((_,i)=>i);
 const fitness=r=>r.error+cfg.transition*r.transition+cfg.cost*r.leaves;
 for(const type of ["hard","blend"]){
  let group=[],seen=new Set();
  for(let g=0;g<cfg.rounds;g++){
   const parents=group.slice().sort((a,b)=>a.fitness-b.fitness).slice(0,3);
   for(let i=0;i<5;i++){
    let ff,depth,key,parent="";
    for(let tries=0;tries<200;tries++){
     if(!g&&!tries){
      ff=i===4?[0,1,2,5,8]:all.slice();
      depth=Math.max(1,cfg.depth-i%4);
     }else if(g&&tries<10){
      const p=parents[(i+tries)%parents.length];
      parent=p.id;
      const j=Math.floor(u()*attrs.length);
      ff=all.filter(x=>x===j?!p.ff.includes(x):p.ff.includes(x));
      depth=Math.min(cfg.depth,Math.max(1,p.depth+Math.floor(3*u())-1))
     }else{
      ff=all.filter(()=>u()<.6);depth=1+Math.floor(u()*cfg.depth);parent=""
     }
     key=depth+":"+ff.join(",");
     if(ff.length&&!seen.has(key))break
    }
    if(!ff.length||seen.has(key))throw Error("搜索预算超出");
    seen.add(key);
    const tree=fit(trainRows,ff,depth,type==="blend",cfg.leaf);
    const r=score(val,tree),id=type+"-"+(g*5+i+1);
    const item={id,parent,g:g+1,ff,depth,...r,fitness:fitness(r)};
    history.push(item);group.push({...item,tree});
   }
  }
  const top=group.sort((a,b)=>a.fitness-b.fitness)[0];
  models[type]=top.tree
 }
 models.fixed=fit(trainRows,[],0,true,cfg.leaf);
 models.v02={m:[2,2,1]};models.v01={m:[1,1,1]};models.ema={m:[0,0,1]};
 return {code,cfg,models,history,names,attrs}
}
function test(frozen){
 const {models,cfg}=frozen;
 const results=[];
 for(const [i,stage,n] of [[10,"base",100],[11,"shift",100],[12,"switch",200],[13,"server",200]]){
  const data=generate(cfg.seed+i,stage,n);
  const groups=Object.fromEntries([...new Set(data.map(s=>s.k))].map(k=>[k,data.filter(s=>s.k===k)]));
  if(stage==="base"||stage==="shift")groups.all=data;
  for(const [kind,dx] of Object.entries(groups)){
   const rows=materialize(dx), stats={};
   for(const [a,m] of Object.entries(models))stats[a]=score(rows,m);
   results.push({stage,kind,series:dx.length,stats})
  }
 }
 return results
}
return {names,attrs,train,test,predict,stream,choose,mix,generate,score,configure}
}
if(typeof module!=='undefined') module.exports=Discovery;
