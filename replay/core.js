"use strict";
// Shared by the Node adapter and the self-contained browser worker.
function ReplayCore() {
 const limit=10000,chunk=128;
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 function label(value){
  if(value==null||value==="")return "UNKNOWN";
  check(typeof value==="string"&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(value),"事件标签格式错误");
  return value.toUpperCase()
 }
 function normalize(data){
  const xs=Array.isArray(data)?data:data?.events;
  check(Array.isArray(xs)&&xs.length<=limit,"需要 events 数组，最多 10000 条");
  const seen=new Set();
  return xs.map(e=>{
   check(e&&Number.isSafeInteger(e.seq)&&e.seq>0&&!seen.has(e.seq),"事件序号须为不重复的正整数");
   seen.add(e.seq);
   const {seq}=e;
   return {seq,event_type:label(e.event_type),category:label(e.category),severity:label(e.severity),action:label(e.action)}
  }).sort((a,b)=>a.seq-b.seq)
 }
 function grants(events,high){
  check(["review","block"].includes(high),"HIGH 模式无效");
  return {replay:{high,events:events.map(({event_type,category,severity})=>({event_type,category,severity}))}}
 }
 const isCall=e=>["HTTP_TOOL_CALL","TOOL_CALL"].includes(e.event_type);
 function compare(events,output){
  check(output.length===events.length,"规则输出条数不符");
  return events.map((e,i)=>{
   const m=/^(\d+) (BLOCK|ALLOW|REVIEW|SKIP) ([A-Z_]{1,32})$/.exec(output[i]);
   check(m&&m[1]===String(i),"规则输出顺序或格式错误");
   const [,index,candidate,reason]=m;
   check(isCall(e)===(candidate!=="SKIP"),"调用与状态事件分类冲突");
   let outcome="skipped";
   if(isCall(e)){
    if(!["ALLOW","BLOCK"].includes(e.action))outcome="unrated";
    else if(candidate==="REVIEW")outcome="review";
    else if(candidate===e.action)outcome="same";
    else outcome=candidate==="ALLOW"?"looser":"stricter"
   }
   return {...e,candidate,reason,outcome}
  })
 }
 function summary(rows){
  const s={total:rows.length,same:0,looser:0,stricter:0,review:0,unrated:0,skipped:0};
  for(const r of rows)s[r.outcome]++;
  s.calls=s.total-s.skipped;
  s.comparable=s.same+s.looser+s.stricter;
  s.agreement=s.comparable?+(100*s.same/s.comparable).toFixed(2):null;
  s.coverage=s.calls?+(100*s.comparable/s.calls).toFixed(2):null;
  return s
 }
 function run(data,high,exec){
  const events=normalize(data),rows=[];
  check(["review","block"].includes(high),"HIGH 模式无效");
  let instructions=0;
  for(let start=0;start<events.length;start+=chunk){
   const slice=events.slice(start,start+chunk);
   const result=exec({grants:grants(slice,high),steps:200000});
   instructions+=result.instructions||0;
   rows.push(...compare(slice,result.output))
  }
  return {format:"PX-REPLAY-1",high,summary:summary(rows),instructions,rows}
 }
 return {normalize,grants,compare,summary,run,limit}
}
if(typeof module!=="undefined")module.exports=ReplayCore();
