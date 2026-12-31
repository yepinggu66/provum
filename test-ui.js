"use strict";
// Unit tests with in-memory stand-ins for DOM nodes and workers. No browser or live service.
const fs=require("node:fs"),assert=require("node:assert/strict"),vm=require("node:vm");
class NodeStub{
 constructor(){this.style={};this.value="";this.children=[];this.classList={toggle(){}};this.textContent="";this.dataset={}}
 set textContent(v){this.text=String(v);this.children=[]}
 get textContent(){return this.text}
 append(v){this.children.push(v)}
 add(v){if(!this.children.length)this.value=v.value;this.append(v)}
 setSelectionRange(){}
 setAttribute(k,v){this[k]=v}
 click(){return this.onclick()}
}
const source=name=>fs.readFileSync("ProjectX-"+name+"-1.6.html","utf8").split("<script>")[1].split("</script>")[0];
function mount(name){
 const el={},scripts=new Map(),get=id=>el[id]??=new NodeStub();
 const buttons=(name==="Guard"?["all","diff","check","valid"]:name==="Replay"?["all","diff","review","same","other"]:name==="Sentry"?["all","blocked","slow"]:["run","steps","trace","disasm","tokens","ast"]).map(v=>{
  const b=new NodeStub();b.dataset[name==="Guard"?"view":name==="Replay"?"kind":name==="Sentry"?"filter":"mode"]=v;return b
 });
 get("high").value="review";get("threshold").value=100;get("engine").value="vm";
 const document={getElementById:get,createElement:()=>new NodeStub(),querySelectorAll:s=>s.includes("data-")?buttons:[]};
 const runtime={document,location:{origin:"null"},TextEncoder,TextDecoder,setTimeout,clearTimeout,
  Option:class{constructor(t,v){this.value=v}},confirm:()=>true,
  Blob:class{constructor(parts){this.script=parts.join("")}},
  URL:{createObjectURL:b=>{scripts.set(b,b.script);return b},revokeObjectURL:b=>scripts.delete(b)},
  Worker:class{
   constructor(url){this.script=scripts.get(url)}
   terminate(){}
   postMessage(input){
    const self={postMessage:data=>this.onmessage({data})};
    vm.runInNewContext(this.script+"\nconst data=JSON.parse(input);if(data.bytes)data.bytes=Uint8Array.from(Object.values(data.bytes));self.onmessage({data})",{self,input:JSON.stringify(input),TextEncoder,TextDecoder,Uint8Array},{timeout:2500})
   }
  }};
 vm.runInNewContext(source(name),runtime,{timeout:4000});
 return {get,buttons}
}
async function test(){
 const {get,buttons}=mount("Sentry");
 assert.equal(get("total").textContent,"6");
 assert.equal(get("slow").textContent,"2");
 assert.equal(get("queue").children[0].children[2].textContent,"CRITICAL");
 buttons[1].click();assert.equal(get("events").children.length,1);
 get("threshold").value=142;get("threshold").onchange();assert.equal(get("slow").textContent,"1");
 await get("live").click();assert.equal(get("total").textContent,"—");
 get("demo").click();
 await get("upload").onchange({target:{files:[{size:7,text:async()=>"invalid"}]}});
 assert.equal(get("total").textContent,"—");
 assert.match(get("signal").textContent,/快照格式/);
 const ui=mount("Studio").get;
 assert.match(ui("out").textContent,/240/);
 ui("budget").value=4700;ui("tourRun").click();assert.match(ui("tourResult").textContent,/240/);
 ui("budget").value=4230;ui("tourRun").click();assert.match(ui("tourResult").textContent,/210/);
 assert.match(ui("partSource").textContent,/plan.total/);
 ui("src").value='print(input("demo").n)';ui("src").oninput();ui("run").click();
 assert.match(ui("out").textContent,/未授权/);
 ui("dataInput").value='{"demo":{"n":142}}';ui("allowInput").checked=true;ui("allowInput").onchange();ui("compare").click();
 assert.equal(ui("out").textContent,"142");assert.equal(ui("state").textContent,"两种结果一致");
 ui("src").oninput();assert.equal(ui("allowInput").checked,false);
 const replay=mount("Replay"),el=replay.get;
 assert.equal(el("agreement").textContent,"71.43%");
 assert.equal(el("review").textContent,"3");
 replay.buttons[1].click();assert.equal(el("rows").children.length,2);
 el("high").value="block";el("high").onchange();
 assert.equal(el("rows").children.length,3);
 assert.equal(el("review").textContent,"1");
 assert.equal(el("agreement").textContent,"66.67%");
 const upload=async data=>el("file").onchange({target:{files:[{size:10,text:async()=>JSON.stringify(data)}]}});
 await upload(Array.from({length:34},(_,i)=>({seq:i+1,event_type:"TOOL_CALL"})));
 assert.equal(el("agreement").textContent,"—");
 assert.equal(el("rows").children.length,30);el("next").click();
 assert.equal(el("rows").children.length,4);
 await upload([{seq:1},{seq:1}]);assert.equal(el("rows").children.length,0);
 assert.equal(el("export").disabled,true);
 el("demo").click();await el("local").click();assert.equal(el("agreement").textContent,"—");
 const guard=mount("Guard"),g=guard.get;
 assert.equal(g("total").textContent,"18");
 assert.equal(g("ALLOW").textContent,"13");assert.equal(g("loss").textContent,"8 → 0");
 assert.equal(g("proposal").disabled,true);
 g("confirm").checked=true;g("confirm").onchange();assert.equal(g("proposal").disabled,false);
 guard.buttons[1].click();assert.equal(g("rows").children.length,6);
 guard.buttons[3].click();assert.equal(g("rows").children.length,4);
 const select=g("rows").children[0].children[7].children[0];
 select.value="REVIEW";select.onchange();assert.equal(g("confirm").checked,false);
 g("demo").click();g("reject").click();assert.equal(g("badge").textContent,"已拒绝");
 assert.equal(g("proposal").disabled,true);assert.equal(g("confirm").disabled,true);
 await g("history").click();assert.equal(g("total").textContent,"—");
 console.log("PASS Guard, Replay, Sentry and Studio controller tests (mock DOM and worker)")
}
test().catch(e=>{console.error(e.message.slice(-300),e.stack.split("\n").filter(l=>l.includes("at ")).slice(0,4));process.exitCode=1})



