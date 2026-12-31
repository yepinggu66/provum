const fs=require("node:fs");
const text=p=>fs.readFileSync(p,"utf8").replace(/^\uFEFF/,"");
const data=p=>JSON.parse(text(p));
const D={model:data("frozen03.json"),stress:data("followup/stress.json"),follow:data("followup/report.json"),
 lock:data("followup/lock.json"),primary:data("results/report.json").results,frozen:data("results/frozen.json"),
 top:text("followup/validation.csv").trim().split("\n").slice(1,6).map(s=>{
 const v=s.trim().slice(1,-1).split('","');return {jump:v[0],agree:v[1],formula:v[2],worst:+v[12],event:+v[13]}
 })};
const source=["v03.js","expressions.js","replay.js"].map(text).join("\n")+"\nconst D="+JSON.stringify(D).replace(/</g,"\\u003c")+";";
fs.writeFileSync("Discovery04.html",text("template.html").replace("/*INSERT_CORE*/",()=>source));
