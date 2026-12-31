"use strict";
const G=GuardCore(),$=id=>document.getElementById(id),put=(id,t)=>$(id).textContent=t;
const views=Array.from(document.querySelectorAll("[data-view]"));
const act={ALLOW:"放行",REVIEW:"复核",BLOCK:"拦截"},effect={READ:"读取",LIST:"列目录",WRITE:"写入",SEND:"发送",EXEC:"执行",DELETE:"删除",UNKNOWN:"未登记"};
const reason={WITHIN_SCOPE:"范围内",RESTRICTED:"受限资源",FORBIDDEN:"禁用操作",EXTERNAL:"外部资源",NO_SCOPE:"缺少范围",UNKNOWN_TOOL:"未登记工具",NO_SIZE:"缺少大小",MAX_SIZE:"超过硬上限",CHANGE:"需确认变更",READ_LIMIT:"超过读取阈值"};
let result=null,data=null,label="",active=null,serial=0,timer,view="all",page=0,rejected=false;
put("code",source);
function state(text,bad=false){put("state",text);$("state").className=bad?"alert":"muted"}
function draw(){
 const rows=(result?.rows||[]).filter(r=>view==="all"||view==="diff"&&r.candidate&&r.candidate!==r.decision||view==="check"&&r.decision==="REVIEW"||view==="valid"&&r.phase==="validation");
 const pages=Math.ceil(rows.length/25);page=Math.max(0,Math.min(pages-1,page));put("rows","");$("grid").scrollTop=0;
 for(const r of rows.slice(page*25,page*25+25)){
  const tr=document.createElement("tr");
  if(r.candidate&&r.candidate!==r.decision)tr.className="changed";
  const cells=["#"+r.seq,effect[r.effect],r.kib<0?"—":r.kib,act[r.action]||"—",act[r.decision],result.cap!=null?act[r.candidate]:"—",reason[r.reason]||r.reason];
  cells.forEach((v,i)=>{const td=document.createElement("td");td.textContent=String(v);td.className=i===4?r.decision:i===5&&result.cap!=null?r.candidate:"";tr.append(td)});
  const cell=document.createElement("td");
  if(data&&r.effect==="READ"&&r.decision==="ALLOW"){
   const s=document.createElement("select");s.setAttribute("aria-label","序号 "+r.seq+" 人工标注");
   for(const k of ["","ALLOW","REVIEW","BLOCK"])s.add(new Option(act[k]||"未标注",k));
   s.value=r.expected||"";
   s.onchange=()=>{data.find(x=>x.seq===r.seq).expected=s.value||null;compute()};
   cell.append(s)
  }else cell.textContent="—";
  tr.append(cell);$("rows").append(tr)
 }
 put("info",rows.length?"当前筛选 "+rows.length+" 条":"无符合项");put("page",pages?(page+1)+" / "+pages:"—");
 $("prev").disabled=!page;$("next").disabled=page+1>=pages;
 for(const b of views)b.className=view===b.dataset.view?"on":""
}
function controls(){
 const ok=!!result?.proposed&&!rejected;
 $("report").disabled=!result;$("confirm").disabled=$("reject").disabled=!ok;
 $("proposal").disabled=!ok||!$("confirm").checked
}
function clear(){
 serial++;active?.terminate();active=null;clearTimeout(timer);result=null;rejected=false;
 $("confirm").checked=false;controls();draw();
 for(const k of ["total","ALLOW","REVIEW","BLOCK","cap","split","miss","extra","loss"])put(k,"—");
 for(const k of ["bar","changes","footer","hint"])put(k,"");
 put("reviewState","下载不会改变网关或启用策略。");put("badge","未启用");return serial
}
function failure(msg){clear();data=null;state(msg,true)}
function display(r){
 result=r;state(label+" · 基线评估完成 · 未接管网关");
 for(const k of ["total","ALLOW","REVIEW","BLOCK"])put(k,r.summary[k]);
 for(const k of ["ALLOW","REVIEW","BLOCK"]){
  if(r.summary[k]){const d=document.createElement("div");d.className=k;d.style.width=100*r.summary[k]/r.summary.total+"%";$("bar").append(d)}
 }
 if(r.cap!=null){
  put("cap","8192 → "+r.cap+" KiB");put("changes",r.changed+" 条由放行转为复核");
  put("split",r.train+" / "+r.validation);
  for(const [id,k] of [["miss","missed"],["extra","extra"],["loss","loss"]])put(id,r.before[k]+" → "+r.after[k])
 }
 put("badge",r.proposed?"等待审核":"无候选");
 put("hint",({HISTORY:"历史记录没有可信资源范围及大小，当前仅显示基线判断。",TOO_FEW:"至少需要 9 条已标注且基线允许的读取样本。",ONE_CLASS:"训练集需要同时包含放行与需复核两类。",PROPOSED:"候选只影响已放行的读取。请先检查「有变化」和「验证集」。",NO_GAIN:"训练或验证未显示足够改善，保留基线。"})[r.status]);
 put("footer","PXVM 1.1 · 规则摘要 "+fingerprint.slice(0,12)+" · "+r.summary.compared+" 条有原决定，"+r.summary.same+" 条与基线一致。");
 draw();controls()
}
function compute(){
 const g=clear();state("正在运行权限规则与阈值学习…");
 try{
  const url=URL.createObjectURL(new Blob([engine],{type:"text/javascript"}));
  const w=active=new Worker(url);URL.revokeObjectURL(url);
  timer=setTimeout(()=>failure("执行超时，停止建议，请人工复核。"),8000);
  w.onmessage=e=>{
   if(g!==serial||active!==w)return;
   clearTimeout(timer);w.terminate();active=null;
   if(e.data.error)failure(e.data.error);else display(e.data.result)
  };
  w.onerror=()=>{if(w===active)failure("规则线程不可用，请人工复核。")};
  w.postMessage({calls:data,policy:program,learn:learner})
 }catch{failure("工作线程无法启动，请使用支持 Worker 的浏览器。")}
}
function download(obj,name){
 const a=document.createElement("a");a.download=name;a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
function load(raw,title){view="all";page=0;label=title;data=G.normalize(raw);compute()}
for(const b of views)b.onclick=()=>{page=0;view=b.dataset.view;draw()};
$("prev").onclick=()=>{page--;draw()};$("next").onclick=()=>{page++;draw()};
$("confirm").onchange=controls;
$("proposal").onclick=()=>{
 if($("proposal").disabled)return;
 download(G.proposal(result,fingerprint),"candidate.json");put("reviewState","已请求下载。文件未签名，尚未启用。")
};
$("reject").onclick=()=>{
 if(!result?.proposed)return;
 rejected=true;$("confirm").checked=false;controls();put("badge","已拒绝");put("reviewState","本次候选已拒绝。重新运行会开始新的评估。")
};
$("report").onclick=()=>{if(result)download({origin:label,program:fingerprint,...result,rejected},"guard-report.json")};
$("demo").onclick=()=>load(demo,"模拟数据");
$("open").onclick=()=>$("upload").click();
$("upload").onchange=async e=>{
 const f=e.target.files[0];e.target.value="";if(!f)return;
 const g=clear();data=null;state("检查输入…");
 try{
  if(f.size>8388608)throw Error("超过 8 MiB");
  const raw=JSON.parse((await f.text()).replace(/^\uFEFF/,""));if(g===serial)load(raw,"本机导入")
 }catch(err){if(g===serial)failure(err instanceof SyntaxError?"JSON 格式错误":err.message)}
};
$("history").onclick=async()=>{
 const g=clear();data=null;page=0;view="all";
 if(location.origin!=="http://127.0.0.1:18790"){failure("当前为离线页面。读取本机记录请按下方说明启动 Start-Guard.cmd。");return}
 state("读取本机审计记录…");
 try{
  const res=await fetch("/calls",{headers:{"X-PX-Read":"1"},cache:"no-store",signal:AbortSignal.timeout(11000)});
  if(!res.ok)throw Error();const r=await res.json();
  if(g===serial){label="本机历史快照 · "+new Date().toLocaleTimeString();display(r)}
 }catch{if(g===serial)failure("读取失败。请确认本机数据库和启动方式。")}
};
$("demo").click();
