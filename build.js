const fs=require("node:fs");
const read=f=>fs.readFileSync(f,"utf8").replace(/^\uFEFF/,"");
const x=[
 ["capacity","产量与预算","在预算内选择产量最高的线路方案。切换到字节码查看 SEARCH 和 CALL 指令。"],
 ["planning","方案选择","给定产能与预算，从四个方案中选出能耗最低的一项。试着把最低产能从 90 改成 80，再运行。"],
 ["recursion","递归与函数","用递归计算阶乘。将 range(1, 7) 改为 range(1, 10) 观察变化。"],
 ["sets","任意行共同元素","逐行确认 7 个元素是否同时存在。重复数字只计算一次，行号从 1 开始。"],
 ["filter","滤波参数搜索","在模拟读数上遍历 100 个平滑参数，再计算另一条模拟序列的误差。"],
 ["primes","质数与循环","试除法自动识别 1 至 33 的质数。"],
 ["geometry","几何优化","40 米围栏，选择能让面积最大的整数边长。"]
].map(([id,title,hint])=>({file:id+".px",title,hint,code:read("examples/"+id+".px")}));
x.push({file:"curve.px",title:"Wasm · 迭代曲线",hint:"每个输入独立计算三轮。修改下方输入，再点击「验证 Wasm」。",code:read("scalar/curve.px"),values:"-10, 0, 10"});
x.push({file:"deviation.px",title:"Wasm · 偏差检测",hint:"示例判断读数相对 100 的偏差是否超过 5%。边界 95 和 105 均返回 false。",code:read("lab/deviation.px"),values:"94.9, 95, 100, 105, 105.1"});
const appTemplate=read("native/boot/app.html");
const sampleApp={bytes:[...fs.readFileSync("lab/deviation.wasm")],argument:"Float",result:"Bool",demo:true,inputs:[94.9,95,100,105,105.1]};
fs.writeFileSync("ProjectX-Deviation-1.6.html",appTemplate.replace("/* PX_MODULE */",()=>JSON.stringify(sampleApp)));
const project=require("./runtime/project").build("project/project.json");
const workshop={bytes:[...project.bytes],files:project.origins.map(x=>[x.file,read("project/"+x.file)]).reverse()};
fs.writeFileSync("ProjectX-Studio-1.6.html",read("studio.template.html").replace("/* APP_TEMPLATE */",()=>JSON.stringify(appTemplate).replace(/</g,"\\u003c")).replace("/* EMITTER */",()=>JSON.stringify(read("native/boot/wasm.px")).replace(/</g,"\\u003c")).replace("/* BRIDGE */",()=>read("pxwasm.js")).replace("/* WORKSHOP */",()=>JSON.stringify(workshop).replace(/</g,"\\u003c")).replace("/* CORE */",()=>read("px-core.js")+"\n"+read("pxvm.js")).replace("/* UI */",()=>read("studio.js")).replace("/* SAMPLES */",()=>JSON.stringify(x).replace(/</g,"\\u003c")));
const S=require("./secure"),manifest="sentry/bundle.json";
const bytes=S.bundle(manifest);
fs.writeFileSync("sentry/review.pxb",bytes);
const engine=read("px-core.js")+"\n"+read("pxvm.js")+'\nself.onmessage=({data})=>{try{const V=PXMachine(ProjectX());self.postMessage(V.load(Uint8Array.from(data.program),{grants:data.grants,steps:200000}))}catch(e){self.postMessage({error:e.message})}}';
const substitutions={SCHEMA:read("sentry/schema.js"),PROGRAM:Array.from(bytes),DEMO:JSON.parse(read("sentry/example.json")),SOURCE:S.link(manifest),ENGINE:engine};
fs.writeFileSync("ProjectX-Sentry-1.6.html",read("sentry/template.html").replace(/\/\* ([A-Z]+) \*\//g,(_,k)=>k==="SCHEMA"?substitutions[k]:JSON.stringify(substitutions[k]).replace(/</g,"\\u003c")));
const manifest8="replay/bundle.json",policy=S.bundle(manifest8);
fs.writeFileSync("replay/policy.pxb",policy);
const core=read("replay/core.js");
const worker=[read("px-core.js"),read("pxvm.js"),core,
 'self.onmessage=({data})=>{try{const V=PXMachine(ProjectX()),exec=V.prepare(Uint8Array.from(data.program));self.postMessage({result:ReplayCore().run(data.events,data.high,exec)})}catch(e){self.postMessage({error:e.message})}}'].join("\n");
const fields={PROGRAM:[...policy],DEMO:JSON.parse(read("replay/demo.json")),SOURCE:S.link(manifest8),ENGINE:worker,HASH:require("node:crypto").createHash("sha256").update(policy).digest("hex")};
fs.writeFileSync("ProjectX-Replay-1.6.html",read("replay/template.html").replace(/\/\* ([A-Z]+) \*\//g,(_,k)=>k==="UI"?read("replay/ui.js"):k==="CORE"?core:JSON.stringify(fields[k]).replace(/</g,"\\u003c")));
const gv=S.bundle("guard/bundle.json"),lv=require("./pxvm").encode(require("./pxvm").compile(read("guard/learn.px")));
fs.writeFileSync("guard/guard.pxb",gv);fs.writeFileSync("guard/learn.pxb",lv);
const guardCore=read("guard/core.js");
const guardEngine=[read("px-core.js"),read("pxvm.js"),guardCore,
 'self.onmessage=({data})=>{try{const V=PXMachine(ProjectX());self.postMessage({result:GuardCore().experiment(data.calls,V.prepare(Uint8Array.from(data.policy)),V.prepare(Uint8Array.from(data.learn)))})}catch(e){self.postMessage({error:e.message})}}'].join("\n");
const guardFields={POLICY:[...gv],LEARN:[...lv],DEMO:JSON.parse(read("guard/demo.json")),ENGINE:guardEngine,HASH:require("node:crypto").createHash("sha256").update(gv).digest("hex"),SOURCE:S.link("guard/bundle.json")+"\n\n"+read("guard/learn.px")};
fs.writeFileSync("ProjectX-Guard-1.6.html",read("guard/template.html").replace(/\/\* ([A-Z]+) \*\//g,(_,k)=>k==="UI"?read("guard/ui.js"):k==="CORE"?guardCore:JSON.stringify(guardFields[k]).replace(/</g,"\\u003c")));
fs.writeFileSync("runtime/runner.js",[read("px-core.js"),read("pxvm.js"),read("runtime/worker.js")].join("\n").replace(/^if\(typeof module!=="undefined"\)module\.exports=.*$/gm,""));

