"use strict";
// Compiled with the VM by build.js. The program is data, never evaluated as JS.
async function worker(){
 const allowed=process.permission;
 if(!allowed||["fs.write","child","worker","addons"].some(k=>allowed.has(k))||allowed.has("fs.read"))throw Error("权限限制未建立");
 let size=0,parts=[];
 for await(const part of process.stdin){size+=part.length;if(size>9000000)throw Error("输入超限");parts.push(part)}
 const {program,grants}=JSON.parse(Buffer.concat(parts).toString("utf8"));
 const v=PXMachine(ProjectX());
 const r=v.load(Buffer.from(program,"base64"),{grants,steps:500000});
 return {output:r.output,instructions:r.instructions,permissions:true,pid:process.pid}
}
worker().then(v=>process.stdout.write(JSON.stringify(v))).catch(e=>{
 process.stdout.write(JSON.stringify({error:String(e.message).slice(0,256),line:e.at?.line||0,col:e.at?.col||0}))
})
