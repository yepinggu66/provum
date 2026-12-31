"use strict";
const $=id=>document.getElementById(id),put=(id,x)=>$(id).textContent=x,core=ReplayCore(),pageSize=30;
const labels={same:"一致",looser:"建议放宽",stricter:"建议收紧",review:"待复核",unrated:"原动作未比较",skipped:"非调用"};
const reasons={NON_CALL:"状态、响应或其他记录",LIMIT:"触发限额或熔断",POLICY:"命中拦截类别",CRITICAL:"严重级别",HIGH:"按 HIGH 选项处理",CLEAN:"低风险且标为 CLEAN",UNCERTAIN:"其他类别或字段不足"};
const names={ALLOW:"放行",BLOCK:"拦截",REVIEW:"复核",SKIP:"—",REDACT:"脱敏"};
const buttons=Array.from(document.querySelectorAll("[data-kind]"));
let active=null,result=null,kind="all",page=0,task=null,timeout,id=0;
put("source",source);
function note(head,body,style=""){put("origin",head);put("desc",body);$("notice").className="note "+style}
function render(){
 const rows=(result?.rows||[]).filter(r=>kind==="all"||kind===r.outcome||kind==="diff"&&["looser","stricter"].includes(r.outcome)||kind==="other"&&["skipped","unrated"].includes(r.outcome));
 const count=Math.ceil(rows.length/pageSize);page=Math.max(0,Math.min(page,count-1));
 put("rows","");$("grid").scrollTop=0;
 for(const r of rows.slice(page*pageSize,(page+1)*pageSize)){
  const tr=document.createElement("tr");
  const values=["#"+r.seq,r.category,r.severity,names[r.action]||r.action,names[r.candidate],labels[r.outcome],reasons[r.reason]||r.reason];
  values.forEach((value,i)=>{
   const cell=document.createElement("td");
   if(i===5){const tag=document.createElement("span");tag.className="badge "+r.outcome;tag.textContent=value;cell.append(tag)}
   else cell.textContent=value;
   tr.append(cell)
  });
  $("rows").append(tr)
 }
 if(result&&!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=7;td.textContent="没有符合此筛选条件的记录";tr.append(td);$("rows").append(tr)}
 put("count","当前筛选 "+rows.length+" 条");put("page",count?(page+1)+" / "+count:"—");$("prev").disabled=!page;$("next").disabled=page+1>=count;
 for(const b of buttons)b.className=kind===b.dataset.kind?"on":""
}
function clear(){
 id++;clearTimeout(timeout);task?.terminate();task=null;result=null;
 for(const k of ["looser","stricter","review","agreement"])put(k,"—");
 for(const k of ["ratio","stats","coverage","track"])put(k,"");
 $("export").disabled=true;render();return id
}
function fail(msg){clear();active=null;note("未完成",msg,"error")}
function show(r){
 result=r;const s=r.summary;
 note(active.label,s.total+" 条记录 · "+s.calls+" 条工具调用 · "+s.skipped+" 条非调用 · "+s.unrated+" 条原动作不可比",active.local?"local":"");
 for(const k of ["looser","stricter","review"])put(k,s[k]);
 put("agreement",s.agreement===null?"—":s.agreement+"%");
 put("ratio",s.same+" 条一致 / "+s.comparable+" 条可比");
 put("coverage","可比覆盖率 "+(s.coverage===null?"—":s.coverage+"%")+"　·　仅模拟，不修改原策略");
 for(const k of ["same","looser","stricter","review","unrated"]){
  if(!s[k])continue;
  const el=document.createElement("div");el.className=k;el.style.width=s[k]*100/s.calls+"%";$("track").append(el)
 }
 put("stats","PXVM 1.1　·　"+r.instructions+" 条指令　·　规则摘要 "+policyID.slice(0,12)+"　·　历史一致率不等于检测准确率");
 $("export").disabled=false;render()
}
function run(){
 if(!active)return;
 const generation=clear();note(active.label,"正在回放…");
 try{
  const url=URL.createObjectURL(new Blob([engine],{type:"text/javascript"}));
  const w=task=new Worker(url);URL.revokeObjectURL(url);
  timeout=setTimeout(()=>fail("回放超时，请缩小窗口。"),10000);
  w.onmessage=({data})=>{
   if(id!==generation||w!==task)return;
   clearTimeout(timeout);w.terminate();task=null;
   if(data.error)fail(data.error);else show(data.result)
  };
  w.onerror=()=>{if(task===w)fail("工作线程启动失败，请使用支持 Worker 的浏览器。")};
  w.postMessage({events:active.events,high:$("high").value,program})
 }catch{fail("无法启动回放。")}
}
function load(data,label,local=false){
 const events=core.normalize(data?.format==="PX-REPLAY-1"?data.rows:data);
 active={label,events,local};page=0;kind="all";run()
}
for(const b of buttons)b.onclick=()=>{kind=b.dataset.kind;page=0;render()};
$("prev").onclick=()=>{page--;render()};$("next").onclick=()=>{page++;render()};
$("high").onchange=run;
$("demo").onclick=()=>load(demo,"模拟样本");
$("import").onclick=()=>$("file").click();
$("file").onchange=async e=>{
 const f=e.target.files[0];e.target.value="";if(!f)return;
 active=null;const g=clear();note("导入","校验事件…");
 try{
  if(f.size>8388608)throw Error("文件超过 8 MiB");
  const data=JSON.parse((await f.text()).replace(/^\uFEFF/,""));
  if(g===id)load(data,"导入快照")
 }catch(err){if(g===id)fail(err instanceof SyntaxError?"JSON 格式错误":err.message)}
};
$("local").onclick=async()=>{
 if(location.origin!=="http://127.0.0.1:18790"){fail("离线页面请导入 JSON，或按下方说明启动本机历史服务。");return}
 active=null;const g=clear();note("本机历史","正在读取…");
 try{
  const r=await fetch("/history",{headers:{"X-PX-Read":"1"},cache:"no-store",signal:AbortSignal.timeout(4500)});
  if(!r.ok)throw Error();const data=await r.json();
  if(g===id)load(data,(data.more?"本机最近 500 条":"本机快照")+" · "+new Date().toLocaleTimeString(),true)
 }catch{if(g===id)fail("读取失败，请检查本机审计库，或使用 Start-Replay.cmd 启动。")}
};
$("export").onclick=()=>{
 if(!result)return;
 const report={origin:active.label,policySHA256:policyID,...result};
 const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));a.download="px-replay-"+Date.now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
};
$("demo").click();
