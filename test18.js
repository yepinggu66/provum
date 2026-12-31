"use strict";
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const exe=process.env.PXVM||path.resolve("pxvm.exe");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"px18-"));
function run(args,input,status=0){
 const r=cp.spawnSync(exe,args,{encoding:"utf8",timeout:60000,windowsHide:true,input});
 if(r.error)throw r.error;
 a.equal(r.status,status,(r.stdout+r.stderr).slice(-1200));return r.stdout
}
try{
 const project=["debug-project","workspace/meter/project.json"];
 const action=(watches=[],condition="reading > 100",file="measure.px",line=3)=>JSON.stringify({cmd:"continue",points:[{file,line,condition}],watches})+"\n";
 const events=run(project,action(["reading-base","missing","abs(base-reading)"])+'{"cmd":"continue"}\n').trim().split(/\r?\n/).map(x=>JSON.parse(x));
 a.deepEqual(events.map(x=>x.event),["paused","done"]);
 a.equal(events[0].file,"measure.px");a.equal(events[0].line,3);
 a.deepEqual(events.flatMap(x=>x.output),["95 5","100 0","107 7"]);
 a.equal(events[0].watches[0].Value,"7");a.equal(events[0].watches[1].Type,"不可用");a.equal(events[0].watches[2].Value,"7");
 for(const s of ["print(9)","input(1)","offset(1)","reading=0","z".repeat(513)])run(project,action([s]),1);
 for(const condition of ["reading","reading >","missing == 1"])run(project,action([],condition),1);
 run(project,action(Array(13).fill("1")),1);
 run(project,action([],"true","other.px"),1);
 run(project,action([],"true","measure.px",300),1);
 const src=path.join(tmp,"单文件.px");
 fs.writeFileSync(src,"for n in [1,2,3] {\n print(n)\n}\n");
 const single=run(["debug",src],action(["n*3"],"n == 2","",2)).trim().split(/\r?\n/).map(x=>JSON.parse(x));
 a.deepEqual(single[0].output,["1"]);a.equal(single[0].watches[0].Value,"6");
 const layout=JSON.parse(fs.readFileSync("workspace/deviation.layout.json","utf8")),file=path.join(tmp,"layout.json"),html=path.join(tmp,"demo.html");
 const args=["design","workspace/deviation.px",file,html];
 for(const order of [["input","button"],["input","input","button","table"],[...layout.order,"unknown"]]){
  fs.writeFileSync(file,JSON.stringify({...layout,order}));run(args,undefined,1);a.ok(!fs.existsSync(html));
 }
 fs.writeFileSync(file,JSON.stringify({...layout,title:"</script><script>alert(9)</script>"}));
 run(args);run(args,undefined,1);
 const page=fs.readFileSync(html,"utf8");
 a.ok(!page.includes("<script>alert(9)"));a.ok(page.includes("\\u003c/script\\u003e"));
 console.log("PASS V1.8 debugger protocol, project source map, expression limits, layout validation, offline HTML export")
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
