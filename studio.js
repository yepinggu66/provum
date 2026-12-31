const by=id=>document.getElementById(id),src=by("src"),out=by("out"),menu=by("examples");
let worker=null,alarm=null,saved="",filename="",current="",last=null,binary=null;
function runner(){
 self.onmessage=e=>{
  const P=ProjectX(),V=PXMachine(P),{code,mode,name,bytes,engine,grants}=e.data;
  try{
   if(mode==="wasmTest"||mode==="wasmSave"||mode==="appSave"){
    const {bytes:wasm,mod,argument,result}=PXWasm(P,V,wasmSource,code);
    const summary="WebAssembly · "+wasm.length+" 字节 · 无宿主导入";
    if(mode!=="wasmTest"){self.postMessage({download:wasm,summary,argument,result});return}
    const inputs=e.data.values.trim().split(/[\s,，]+/);
    if(inputs.length>32||inputs.some(x=>!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(x)||!Number.isFinite(+x)||argument==="Int"&&!Number.isSafeInteger(+x)))throw Error("请提供 1 至 32 个 "+argument+" 数值，用逗号或空格分隔。");
    const kernel=new WebAssembly.Instance(mod).exports.kernel,rows=[];
    for(const value of inputs){
     const x=+value;
     let n;
     try{n=kernel(x)}catch{throw Error("输入 "+value+" 触发 Wasm 陷阱。请检查数值范围、除零、循环或递归。")}
     const literal=argument==="Float"?"float("+x.toExponential()+")":String(x);
     const ref=V.run(code+"\nprint(kernel("+literal+"))",{steps:500000}).output[0];
     const answer=result==="Bool"?String(!!n):String(n);
     if(ref!==answer)throw Error("结果不符，输入 "+x+"，PXVM "+ref+"，Wasm "+answer);
     rows.push("  "+String(x).padEnd(14)+"  "+answer)
    }
    self.postMessage({text:"kernel("+argument+") → "+result+"\n\n  输入              返回值\n"+rows.join("\n")+"\n\n"+rows.length+" 组输入与 PXVM 一致",summary});return
   }
   if(mode==="tokens"||mode==="ast"){
    self.postMessage({text:JSON.stringify(mode==="tokens"?P.lex(code):P.parse(code),null,2)});return
   }
   if(!bytes&&engine==="ast"&&(mode==="run"||mode==="trace")){
    self.postMessage({result:P.run(code,{grants})});return
   }
   const m=bytes?V.decode(bytes):V.compile(code);
   const info=V.verify(m);
   const summary=info.instructions+" 条指令 · "+info.functions+" 个函数 · 单帧栈峰值 "+info.peak;
   if(mode==="open"||mode==="disasm"){self.postMessage({text:V.disassemble(m),summary});return}
   if(mode==="check"){self.postMessage({text:(bytes?"字节码结构检查通过":"静态检查和字节码验证通过")+"\n"+summary+"\n\n部分类型和索引在运行时检查。"});return}
   if(mode==="compile"){const data=V.encode(m);V.decode(data);self.postMessage({download:data,summary});return}
   const log=[];
   const r=V.execute(m,mode==="steps"?{grants,trace:a=>{
    if(log.length<1500)log.push(String(a.pc).padStart(5,"0")+" "+a.op.padEnd(8)+"  "+a.height+" / "+a.depth+"  "+a.fn+" @"+a.line)
   }}:{grants});
   if(mode==="steps"){
    self.postMessage({text:"指令地址  操作码    栈高 / 调用深度  函数 @行\n"+log.join("\n")+(r.instructions>log.length?"\n…仅显示前 1500 条":""),
     summary:"实际执行 "+r.instructions+" 条指令"});return
   }
   if(mode==="compare"){
    const ref=P.run(code,{grants});
    if(JSON.stringify([ref.output,ref.traces])!==JSON.stringify([r.output,r.traces]))throw Error("两种执行方式结果不一致");
    r.matched=true
   }
   self.postMessage({result:r})
  }catch(err){
   self.postMessage({error:bytes?name+":"+(err.at?.line||1)+":"+(err.at?.col||1)+"  "+err.message:P.diagnostic(err,code,name)})
  }
 }
}
const script=URL.createObjectURL(new Blob([ProjectX.toString(),"\n",PXMachine.toString(),"\n",PXWasm.toString(),"\nconst wasmSource=",JSON.stringify(wasmSource),";\n(",runner.toString(),")()"],{type:"text/javascript"}));
function state(label,bad=false){by("state").textContent=label;by("state").style.color=bad?"#af3e1c":"#00745f";out.classList.toggle("error",bad)}
function status(){
 const left=src.value.slice(0,src.selectionStart),ls=left.split("\n");
 by("pos").textContent=binary?"PXB · 只读":"行 "+ls.length+" · 列 "+(ls.at(-1).length+1);
 by("file").textContent=filename+(src.value===saved?"":" ●")
}
function sync(){
 by("suggestions").hidden=true;
 const rows=src.value.split("\n").length;
 by("lines").textContent=Array.from({length:rows},(_,i)=>i+1).join("\n");
 by("lines").scrollTop=src.scrollTop;status()
}
function finish(){
 if(worker)worker.terminate();worker=null;clearTimeout(alarm);by("stop").disabled=true
}
function stop(){finish();state("已停止");out.textContent="程序已停止。"}
function tab(k){document.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("active",b.dataset.mode===k))}
function display(r,k){
 if(k==="trace")out.textContent=r.traces.map(t=>t.name+" · "+t.goal+"\n候选 "+t.checked+"　可行 "+t.feasible+"\n最优分数 "+t.score).join("\n\n")||"本次没有执行 discover。";
 else out.textContent=r.output.join("\n")||(!binary&&/\bfn\s+kernel\s*\(/.test(src.value)?"当前程序只定义了函数。点击「验证 Wasm」用上方数值调用 kernel。":"程序已完成，没有打印内容。");
 by("count").textContent=r.instructions?"执行 "+r.instructions+" 条 · 栈峰值 "+r.peak+" · 调用深度 "+r.maxDepth:"解释器计数 "+r.steps;
 state(r.matched?"两种结果一致":"运行完成")
}
function download(data,name){
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([data],{type:typeof data==="string"?"text/plain;charset=utf-8":"application/octet-stream"}));
 a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
}
function start(k){
 if(binary&&["tokens","ast","compile","compare","wasmTest","appSave","wasmSave"].includes(k))return;
 finish();tab(["check","compile","compare","open"].includes(k)?"run":k);by("count").textContent="";
 if(k==="trace"&&last){display(last,k);return}
 state("执行中");out.textContent="";by("stop").disabled=false;
 try{
  let grants={};
  if(by("allowInput").checked&&["run","trace","steps","compare"].includes(k)){
   try{
    const text=by("dataInput").value;if(text.length>65536)throw Error();
    grants=JSON.parse(text);if(!grants||typeof grants!=="object"||Array.isArray(grants))throw Error()
   }catch{finish();state("检查失败",true);out.textContent="授权输入应为不超过 65536 字符的 JSON 对象。";return}
  }
  const w=new Worker(script);worker=w;
  w.onmessage=event=>{
   if(worker!==w)return;
   const {error,text,result,summary,download:bytes}=event.data;finish();
   if(error){state("检查失败",true);out.textContent=error;return}
   if(summary)by("count").textContent=summary;
   if(k==="open"){
    src.value=text;current=saved=src.value;sync();state("已验证");
    out.textContent="文件已加载。左侧显示反汇编，不包含原始注释。\n点击「运行」执行字节码。";return
   }
   if(bytes&&k==="appSave"){
    const demo=src.value===samples.find(s=>s.file==="deviation.px").code.replace(/\r\n?/g,"\n");
    const inputs=demo?[94.9,95,100,105,105.1]:[0];
    const payload={bytes:[...bytes],argument:event.data.argument,result,demo,inputs};
    const html=appTemplate.replace("/* PX_MODULE */",()=>JSON.stringify(payload));
    download(html,filename.replace(/\.(px|txt)$/i,"")+".html");
    state("应用已导出");out.textContent="用浏览器打开 HTML 即可计算。文件使用内置示例输入，不保存你的测试数据。\n"+summary;return
   }
   if(bytes&&k==="wasmSave"){
    download(bytes,filename.replace(/\.(px|txt)$/i,"")+".wasm");
    state("编译成功");out.textContent="已导出 WebAssembly 模块，入口为 kernel。\n"+summary;return
   }
   if(bytes){
    download(bytes,filename.replace(/\.(px|txt)$/i,"")+".pxb");state("编译成功");
    out.textContent="已生成 "+bytes.length+" 字节的 PXB 文件。\n"+summary;return
   }
   if(result){last=result;display(result,k)}
   else{out.textContent=text;state(k==="wasmTest"?"Wasm 验证通过":k==="check"?"检查通过":"解析完成")}
  };
  w.onerror=e=>{if(worker!==w)return;finish();state("执行器出错",true);out.textContent=e.message||"请下载 HTML 后用浏览器打开。"};
  alarm=setTimeout(()=>{if(worker===w){finish();state("执行超时",true);out.textContent="单次运行超过 5 秒。"}},5000);
  w.postMessage({values:by("wasmValues").value,grants,mode:k,code:binary?"":src.value,name:filename,bytes:binary,engine:by("engine").value})
 }catch(err){finish();state("无法启动",true);out.textContent=err.message}
}
function edited(){finish();sync();last=null;out.textContent="代码已修改，运行后查看结果。";by("count").textContent="";state("待运行")}
function allow(){return saved===src.value||confirm("替换当前未保存的代码？")}
function install(name,code,description,auto,bytes=null){
 finish();by("allowInput").checked=false;binary=bytes;src.readOnly=!!bytes;
 for(const k of ["restore","compile","save","engine","compare","wasmTest","appSave","wasmSave","wasmValues"])by(k).disabled=!!bytes;
 for(const b of document.querySelectorAll('[data-mode="ast"],[data-mode="tokens"]'))b.disabled=!!bytes;
 if(bytes)by("engine").value="vm";
 filename=name;src.value=code;src.setSelectionRange(0,0);src.scrollTop=0;src.scrollLeft=0;
 current=src.value;saved=current;last=null;sync();tab("run");by("hint").textContent=description;
 if(binary)start("open");else if(auto)start("run");else{out.textContent="已打开，请检查源代码后手动运行。";by("count").textContent="";state("待运行")}
}
for(const x of samples)menu.add(new Option(x.title,x.file));
let previous=menu.value;
menu.onchange=()=>{if(!allow()){menu.value=previous;return}previous=menu.value;const s=samples.find(x=>x.file===previous);install(s.file,s.code,s.hint,!s.values);if(s.values){by("wasmValues").value=s.values;start("wasmTest")}};
by("restore").onclick=()=>{if(allow())install(filename,current,by("hint").textContent,false)};
by("open").onclick=()=>by("upload").click();
by("upload").onchange=async ev=>{
 const f=ev.target.files[0];ev.target.value="";if(!f)return;
 const isBin=/\.pxb$/i.test(f.name);
 if(f.size>(isBin?5800000:524288)){alert("文件过大");return}
 const bytes=isBin?new Uint8Array(await f.arrayBuffer()):null;
 const text=isBin?"":await f.text();
 if(allow()){menu.selectedIndex=-1;previous="";install(f.name,text,"本地文件 · 打开不会自动执行。",false,bytes)}
};
function save(){if(!binary)download(src.value,filename.replace(/\.(txt|px)$/i,"")+".px")}
by("save").onclick=save;by("compile").onclick=()=>start("compile");by("compare").onclick=()=>start("compare");
by("wasmTest").onclick=()=>start("wasmTest");
by("appSave").onclick=()=>start("appSave");
by("wasmSave").onclick=()=>start("wasmSave");
by("wasmValues").oninput=()=>{finish();by("count").textContent="";out.textContent="输入已修改，点击「验证 Wasm」重新对照。";state("待验证")};
by("engine").onchange=edited;
by("run").onclick=()=>start("run");by("check").onclick=()=>start("check");by("stop").onclick=stop;
document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>start(b.dataset.mode));
by("allowInput").onchange=edited;
function revoke(){by("allowInput").checked=false;edited()}
by("dataInput").oninput=revoke;
src.oninput=revoke;src.onscroll=()=>by("lines").scrollTop=src.scrollTop;src.onclick=status;src.onkeyup=status;
function suggest(){
 const list=by("suggestions");list.hidden=true;list.textContent="";
 if(binary)return;
 const code=src.value,end=src.selectionStart,upto=src.selectionEnd;
 const word=code.slice(0,end).match(/[\p{L}\p{N}_]+$/u)?.[0]||"";
 const names=new Set("print input let fn if else return for in while break continue true false null assert len range push str int float abs sqrt Int Bool Float String Array Object".split(" "));
 for(const hit of code.matchAll(/\b(?:let|fn|for)\s+([\p{L}_][\p{L}\p{N}_]*)/gu))names.add(hit[1]);
 for(const name of [...names].filter(n=>n.startsWith(word)&&n!==word).slice(0,10)){
  const button=document.createElement("button");button.textContent=name;button.type="button";
  button.onclick=()=>{
   list.hidden=true;
   if(binary||src.value!==code)return;
   src.setRangeText(name,end-word.length,upto,"end");src.focus();revoke()
  };list.append(button)
 }
 if(!list.children.length)list.textContent="没有匹配项";
 list.hidden=false
}
by("suggest").onclick=suggest;
src.onkeydown=e=>{if(e.ctrlKey&&e.code==="Space"){e.preventDefault();suggest();return}
 by("suggestions").hidden=true;if(!binary&&e.key==="Tab"){e.preventDefault();src.setRangeText("    ",src.selectionStart,src.selectionEnd,"end");revoke()}};
document.onkeydown=e=>{if(e.key==="Escape")by("suggestions").hidden=true;if(e.ctrlKey||e.metaKey){if(e.key==="Enter"){e.preventDefault();start("run")}else if(e.key.toLowerCase()==="s"){e.preventDefault();save()}}};
menu.onchange();

const parts=by("part"),answer=by("tourResult");
for(const [file] of workshop.files)parts.add(new Option(file,file));
parts.onchange=()=>{by("partSource").textContent=workshop.files.find(x=>x[0]===parts.value)[1]};
parts.onchange();
let demoWorker,deadline,reference;
const nativeStatus=by("nativeStatus");
function clearReference(){reference=null;nativeStatus.textContent=""}
function workshopGrants(budget){
 return {"file.batch":{budget,maxLines:15},"device.system":{platform:"模拟",arch:"PXVM"}}
}
by("nativePxb").onclick=()=>download(Uint8Array.from(workshop.bytes),"workshop.pxb");
by("nativeInput").onclick=()=>{
 if(!reference){nativeStatus.textContent="请先用当前预算模拟运行。";return}
 download(JSON.stringify(workshopGrants(reference.budget)),"workshop.json")
};
by("nativeLoad").onclick=()=>{
 if(!reference){nativeStatus.textContent="请先用当前预算模拟运行。";return}
 by("nativeFile").click()
};
by("nativeFile").onchange=async e=>{
 const file=e.target.files[0],ref=reference;e.target.value="";
 if(!file||!ref)return;
 try{
  if(file.size>262144)throw Error();
  const data=JSON.parse(await file.text());if(reference!==ref)return;
  const fields={output:"输出",traces:"搜索记录",steps:"步数",instructions:"指令数",peak:"栈峰值",maxDepth:"调用深度"};
  const same=(x,y)=>x===y||(x&&y&&typeof x==="object"&&typeof y==="object"&&Array.isArray(x)===Array.isArray(y)&&Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.hasOwn(y,k)&&same(x[k],y[k])));
  const diff=Object.keys(fields).filter(k=>!same(ref.result[k],data[k]));
  nativeStatus.textContent=diff.length?"与当前模拟不一致 · "+diff.map(k=>fields[k]).join("、"):
   "六项结果一致 · 预算 "+ref.budget+" · "+data.instructions+" 条指令 · "+data.steps+" 步"
 }catch{if(reference===ref)nativeStatus.textContent="无法读取结果，请选择原生程序生成的 UTF-8 JSON 文件。"}
};
function stopDemo(){demoWorker?.terminate();demoWorker=null;clearTimeout(deadline)}
by("budget").oninput=()=>{stopDemo();clearReference();answer.textContent=""};
by("tourRun").onclick=()=>{
 stopDemo();clearReference();
 const budget=Number(by("budget").value);
 if(!Number.isSafeInteger(budget)||budget<470||budget>7050){answer.textContent="请输入 470 至 7050 的整数";return}
 answer.textContent="正在执行…";
 try{
  const w=demoWorker=new Worker(script);
  deadline=setTimeout(()=>{stopDemo();answer.textContent="已超时"},5000);
  w.onmessage=e=>{if(w!==demoWorker)return;stopDemo();if(e.data.result)reference={budget,result:e.data.result};answer.textContent=e.data.error||e.data.result.output.join("　")};
  w.onerror=()=>{if(w===demoWorker){stopDemo();answer.textContent="工作线程不可用"}};
  w.postMessage({mode:"run",name:"Workshop",code:"",engine:"vm",bytes:Uint8Array.from(workshop.bytes),
   grants:workshopGrants(budget)})
 }catch{stopDemo();answer.textContent="请检查 Worker 支持"}
};
