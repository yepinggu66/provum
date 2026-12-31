"use strict";
const fs=require("node:fs"),a=require("node:assert/strict"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const exe=process.env.PXVM||path.resolve(__dirname,"pxvm.exe");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"px13-"));
function call(args,status=0,app=exe,partial=false){
 const r=cp.spawnSync(app,args,{cwd:__dirname,windowsHide:true,timeout:10000,encoding:"utf8",env:{Path:"",SystemRoot:process.env.SystemRoot||""}});
 if(r.error)throw r.error;
 a.equal(r.status,status,args+" "+r.stderr);
 if(status===1&&!partial)a.equal(r.stdout,"");
 return r
}
try{
 a.match(call(["interpret","examples/sets.px"]).stdout,/\[1, 3, 5\]/);
 const input=path.join(tmp,"test.px");fs.writeFileSync(input,'if false {unknown()} print("ok")');
 a.equal(call(["interpret",input]).stdout.trim(),"ok");a.match(call(["check",input],1).stderr,/未知函数/);
 fs.writeFileSync(input,'print("should not leak")\nprint(1/0)');
 a.match(call(["interpret",input],1).stderr,/2:8.*除数/);
 const report=JSON.parse(call(["compare","lab/signal.px","--input","lab/signal.json"]).stdout);
 a.equal(report.matched,true);a.deepEqual(report.output.slice(-2),["17","10"]);
 a.deepEqual(fs.readFileSync("lab/signal.px"),fs.readFileSync("native/signal.px"));
 const table=JSON.parse(call(["compare","lab/table.px","--csv","lab/table.csv"]).stdout);
 a.deepEqual(table.output,["行数 3 总额 108.5"]);
 const jobs=JSON.parse(call(["batch","lab/jobs.px","lab/jobs.json"]).stdout);
 a.deepEqual(jobs.map(j=>j.output[0]),["线路 10 产量 240","线路 9 产量 210","线路 6 产量 150"]);
 const batch=path.join(tmp,"jobs.json");
 fs.writeFileSync(batch,JSON.stringify([{budget:4700},{},{budget:4230}]));
 const failed=JSON.parse(call(["batch","lab/jobs.px",batch],1,exe,true).stdout);
 a.match(failed[1].error,/未授权/);a.equal(failed[2].index,2);a.deepEqual(failed[2].output,jobs[1].output);
 const out=path.join(tmp,"repair.px");
 call(["repair","lab/repair.txt",out]);
 a.match(fs.readFileSync(out,"utf8"),/中文，保留.*备注；/);
 a.equal(call(["interpret",out]).stdout.trim(),"中文，保留 42");
 call(["repair","lab/repair.txt",out],1);
 if(process.platform==="win32"){
  const isolated=path.join(tmp,"sets.exe");fs.copyFileSync(path.resolve(__dirname,"ProjectX-Sets.exe"),isolated);
  a.match(call([],0,isolated).stdout,/\[1, 3, 5\]/);
 }
 console.log("PASS V1.3 interpreter, dual engine, CSV, batch, repair and packaging checks")
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
