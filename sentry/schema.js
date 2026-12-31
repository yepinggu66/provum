"use strict";
function snapshot(raw,threshold=100){
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const {events,pending,chain_valid}=raw||{};
 check(typeof chain_valid==="boolean","缺少有效账本状态");
 check(Array.isArray(events)&&events.length<=50,"事件窗口无效，最多 50 条");
 check(Array.isArray(pending)&&pending.length<=300,"审批列表无效，最多 300 项");
 check(Number.isInteger(threshold)&&threshold>=1&&threshold<=60000,"阈值须为 1 至 60000 毫秒整数");
 function word(x){check(typeof x==="string"&&/^[A-Za-z_]{1,32}$/.test(x),"状态字段无效");return x.toUpperCase()}
 function label(x){return typeof x==="string"?x.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,"").slice(0,64):"—"}
 const seen=new Set();
 return {chain_valid,threshold,events:events.map(e=>{
  check(Number.isSafeInteger(e.seq)&&e.seq>=0&&!seen.has(e.seq),"事件序号重复或无效");seen.add(e.seq);
  check(Number.isFinite(e.latency_ms)&&e.latency_ms>=0&&e.latency_ms<=1e9,"延迟字段无效");
  return {seq:e.seq,action:word(e.action),tool_name:label(e.tool_name),latency_ms:e.latency_ms}
 }),pending:pending.map(p=>({tool:label(p.tool),severity:word(p.severity||"UNKNOWN")}))}
}
function grantsFor(s){
 return {sentry:{threshold:s.threshold,chain_valid:s.chain_valid,
  events:s.events.map(({action,latency_ms})=>({action,latency_ms})),
  pending:s.pending.map(({severity})=>({severity}))}}
}
function report(lines,s){
 const [status,...fields]=lines[0].split(" ");
 const [total,blocked,redacted,pending,urgent,slow,unknown]=fields.map(Number);
 const order=lines.slice(1).map(Number);
 if(!["CHECK_LEDGER","URGENT","REVIEW","INSPECT","QUIET"].includes(status)||
  fields.length!==7||!fields.every(n=>/^\d+$/.test(n))||total!==s.events.length||
  pending!==s.pending.length||order.length!==pending||new Set(order).size!==pending||
  order.some(i=>!Number.isInteger(i)||i<0||i>=pending))throw Error("规则输出异常");
 return {status,total,blocked,redacted,pending,urgent,slow,unknown,order}
}
if(typeof module!=="undefined")module.exports={snapshot,grantsFor,report};
