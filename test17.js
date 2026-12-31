"use strict";
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const exe=process.env.PXVM||path.resolve("pxvm.exe");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"px17-"));
function run(args,input,status=0,bin=exe){
 const r=cp.spawnSync(bin,args,{encoding:"utf8",timeout:120000,windowsHide:true,input});
 if(r.error)throw r.error;
 a.equal(r.status,status,(r.stdout+r.stderr).slice(-1200));return r.stdout
}
try{
 const src=path.join(tmp,"测试 17.px");
 const debug=(...actions)=>run(["debug",src],actions.map(([cmd,...lines])=>JSON.stringify({cmd,lines})).join("\n")+"\n").trim().split(/\r?\n/).map(x=>JSON.parse(x));
 fs.writeFileSync(src,"fn twice(x:Int)->Int {\n let n=x*2\n return n\n}\nlet a=3\nlet b=twice(a)\nprint(b)\n");
 const events=debug(["continue",6],["into"],["next"],["out"],["continue",6]);
 a.deepEqual(events.map(x=>x.line||x.event),[6,2,3,6,"done"]);
 a.deepEqual(events[1].stack,["@main","twice"]);
 a.ok(events[2].variables.some(v=>v.Name==="n"&&v.Value==="6"));
 a.deepEqual(events.at(-1).output,["6"]);
 a.deepEqual(debug(["continue",6],["next"],["stop"]).map(x=>x.line||x.event),[6,7,"stopped"]);
 a.deepEqual(debug(["continue",6],["continue",6]).map(x=>x.line||x.event),[6,"done"]);
 a.equal(debug(["into"]).at(-1).event,"stopped");
 run(["debug",src],'{"cmd":"bad"}\n',1);
 fs.writeFileSync(src,"let n=0\nwhile n<3 {\n n=n+1\n}\nprint(n)");
 const loop=debug(...Array.from({length:4},()=>["continue",3]));
 a.deepEqual(loop.slice(0,-1).map(x=>x.variables[0].Value),["0","1","2"]);a.deepEqual(loop.at(-1).output,["3"]);
 fs.writeFileSync(src,"let n=3\nif true {\n let n=7\n print(n)\n}\nprint(n)");
 const scope=debug(["continue",4],["continue",6],["continue"]);
 a.deepEqual(scope.slice(0,-1).map(x=>x.variables.map(v=>v.Value)),[["7"],["3"]]);
 a.deepEqual(scope.flatMap(x=>x.output),["7","3"]);
 const output=path.join(tmp,"curve.html");
 run(["app","scalar/curve.px",output]);run(["app","scalar/curve.px",output],undefined,1);
 const app=JSON.parse(fs.readFileSync(output,"utf8").match(/const app=(\{.*\}),el=/)[1]);
 a.deepEqual(Buffer.from(app.bytes),fs.readFileSync("scalar/curve.wasm"));
 a.equal(app.argument,"Float");a.equal(app.result,"Float");
 a.equal(new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(app.bytes))).exports.kernel(-10),4.125);
 console.log("PASS V1.7 breakpoints, stepping, loop, scope, disconnect, app exports");
 if(process.platform==="win32"&&process.arch==="x64"){
  console.log(run(["--self-test",path.join(tmp,"ide")],undefined,0,path.resolve("ProjectX-Studio.exe")).trim())
 }
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
