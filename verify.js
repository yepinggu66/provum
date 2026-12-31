"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),cp=require("node:child_process"),a=require("node:assert/strict");
const root=__dirname;
function run(args){
 const r=cp.spawnSync(process.execPath,args,{encoding:"utf8",cwd:root,windowsHide:true,timeout:360000});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error((r.stdout+r.stderr).slice(-1400));
 return r.stdout.trim()
}
if(fs.existsSync(path.join(root,"SHA256.json"))){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,"SHA256.json"),"utf8"));
 for(const [name,hash] of Object.entries(manifest)){
  a.ok(!path.isAbsolute(name)&&!name.split(/[\\/]/).includes(".."));
  a.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(root,name))).digest("hex"),hash,name)
 }
 console.log("Files OK",Object.keys(manifest).length)
}
for(const name of ["test.js","test-vm05.js","test06.js","test07.js","test08.js","test09.js","test10.js","test-ui.js"]){
 const info=run([name]);
 console.log("PASS",name,info.match(/pass \d+/i)?.[0]||"")
}
if(process.platform==="win32"&&process.arch==="x64"||process.env.PXVM){console.log(run(["test11.js"]));console.log(run(["test12.js"]));console.log(run(["test13.js"]));console.log(run(["test14.js"]));console.log(run(["test15.js"]));console.log(run(["test16.js"]));console.log(run(["test17.js"]));console.log(run(["test18.js"]))}
else console.log("Native tests skipped. Set PXVM to the absolute path of a local build.");
const example=JSON.parse(run(["px.js","tour"]));
a.ok(example.permissions);a.match(example.output[0],/240/);
console.log("PASS",example.backend,example.output[0])
