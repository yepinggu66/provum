"use strict";
function GuardCore(){
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const allowedCaps=[8192,4096,2048,1024,512,256,128,64,32,16,0];
 function normalize(data){
  const calls=Array.isArray(data)?data:data?.calls;
  check(Array.isArray(calls)&&calls.length<=10000,"需要 calls 数组，最多 10000 条");
  const seen=new Set();
  return calls.map(x=>{
   check(x&&Number.isSafeInteger(x.seq)&&x.seq>0&&!seen.has(x.seq),"序号缺失、重复或无效");seen.add(x.seq);
   const name=typeof x.tool==="string"&&/^[a-zA-Z0-9_.:-]{1,80}$/.test(x.tool)?x.tool:"?";
   return {seq:x.seq,tool:name,scope:["workspace","restricted","external"].includes(x.scope)?x.scope:"unknown",
    kib:Number.isSafeInteger(x.kib)&&x.kib>=0?x.kib:-1,
    action:["ALLOW","BLOCK","REVIEW"].includes(x.action)?x.action:null,
    expected:["ALLOW","REVIEW","BLOCK"].includes(x.expected)?x.expected:null}
  }).sort((a,b)=>a.seq-b.seq)
 }
 function evaluate(data,execute,cap=8192){
  check(allowedCaps.includes(cap),"阈值无效");
  const events=normalize(data),rows=[];
  for(let start=0;start<events.length;start+=128){
   const batch=events.slice(start,start+128);
   const calls=batch.map(({tool,scope,kib})=>({tool,scope,kib}));
   const {output}=execute({grants:{guard:{calls,cap}},steps:250000});
   check(output.length===calls.length,"规则返回数量不符");
   output.forEach((line,i)=>{
    const match=/^(\d+) (READ|LIST|WRITE|DELETE|SEND|EXEC|UNKNOWN) (ALLOW|BLOCK|REVIEW) ([A-Z_]+)$/.exec(line);
    check(match&&match[1]===String(i),"规则输出无效");
    const [,,effect,decision,reason]=match,{seq,scope,kib,action,expected}=batch[i];
    rows.push({seq,effect,scope,kib,decision,reason,action,expected})
   })
  }
  return rows
 }
 function totals(rows){
  const s={total:rows.length,ALLOW:0,BLOCK:0,REVIEW:0,compared:0,same:0};
  for(const r of rows){
   s[r.decision]++;
   if(r.action){s.compared++;if(r.action===r.decision)s.same++}
  }
  return s
 }
 function fallback(){return {decision:"REVIEW",reason:"UNAVAILABLE"}}
 function cost(rows){
  let missed=0,extra=0;
  for(const r of rows){
   if(r.expected!=="ALLOW"&&r.decision==="ALLOW")missed++;
   if(r.expected==="ALLOW"&&r.decision!=="ALLOW")extra++
  }
  return {missed,extra,loss:4*missed+extra}
 }
 function experiment(data,execute,learn){
  const base=evaluate(data,execute);
  const labeled=base.filter(r=>r.effect==="READ"&&r.decision==="ALLOW"&&r.expected);
  const rows=base.map(r=>({...r,candidate:r.decision,phase:"other"}));
  const result={summary:totals(base),rows,eligible:labeled.length,proposed:false};
  if(labeled.length<9)return {...result,status:"TOO_FEW"};
  const split=Math.floor(labeled.length*2/3);
  const training=labeled.slice(Math.max(0,split-128),split),validation=labeled.slice(split);
  const samples=training.map(r=>({kib:r.kib,review:r.expected!=="ALLOW"}));
  if(new Set(samples.map(s=>s.review)).size<2)return {...result,status:"ONE_CLASS"};
  const out=learn({grants:{training:samples},steps:500000}).output;
  check(out.length===1&&/^\d+ \d+ \d+$/.test(out[0]),"学习器输出错误");
  const [cap,trainLoss,initialLoss]=out[0].split(" ").map(Number);
  const alt=evaluate(data,execute,cap);
  const trainSet=new Set(training.map(r=>r.seq)),validSet=new Set(validation.map(r=>r.seq));
  let changed=0;
  rows.forEach((r,i)=>{
   r.phase=trainSet.has(r.seq)?"train":validSet.has(r.seq)?"validation":"other";
   r.candidate=alt[i].decision;
   if(r.candidate!==r.decision){
    check(r.decision==="ALLOW"&&r.candidate==="REVIEW"&&r.effect==="READ","候选超出权限范围");
    changed++
   }
  });
  const before=cost(validation),after=cost(alt.filter(r=>validSet.has(r.seq)));
  check(initialLoss===cost(training).loss&&trainLoss===cost(alt.filter(r=>trainSet.has(r.seq))).loss,"训练计分不一致");
  const proposed=cap<8192&&trainLoss<initialLoss&&after.loss<before.loss&&after.missed<=before.missed;
  return {...result,cap,train:training.length,validation:validation.length,changed,initialLoss,trainLoss,before,after,proposed,
   status:proposed?"PROPOSED":"NO_GAIN",candidateSummary:totals(alt)}
 }
 function proposal(result,version){
  check(result.proposed&&result.status==="PROPOSED","没有可送审的候选策略");
  return {format:"PX-GUARD-1",program:version,readKiB:result.cap}
 }
 function validate(rule,version){
  check(rule&&Object.keys(rule).sort().join(",")==="format,program,readKiB"&&rule.format==="PX-GUARD-1"&&rule.program===version&&allowedCaps.includes(rule.readKiB)&&rule.readKiB<8192,"候选规则或程序版本无效");
  return rule.readKiB
 }
 return {normalize,evaluate,experiment,totals,proposal,validate,fallback}
}
if(typeof module!=="undefined")module.exports=GuardCore();
