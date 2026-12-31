"use strict";
// Host bridge. Only the bundled Project X emitter runs during compilation.
function PXWasm(P,V,backend,source) {
 const ast=P.parse(source);
 V.verify(V.compileTree(ast));
 const functions=ast.body.map(f=>{
  if(f.kind!=="fn")P.fail(f,"Wasm 只允许函数定义");
  const ops=[];
  function visit(n) {
   let a=n.name||"",b="";
   if(n.kind==="literal"){
    a=n.type;
    if(a==="Bool")b=n.value;
    else if(a==="Float"||a==="Int"){
     const data=new DataView(new ArrayBuffer(8));data.setFloat64(0,n.value,true);
     b=Array.from(new Uint8Array(data.buffer))
    }else P.fail(n,"Wasm 只支持标量")
   }
   if(n.kind==="binary"||n.kind==="unary")a=n.op;
   if(n.kind==="let")b=n.type||"";
   if(n.kind==="call")b=n.args.length;
   ops.push([n.kind,n.line,a,b]);
   switch(n.kind){
    case "name":case "literal":case "break":case "continue":break;
    case "call":n.args.forEach(visit);break;
    case "binary":visit(n.left);visit(n.right);break;
    case "unary":visit(n.arg);break;
    case "if":visit(n.test);block(n.yes);block(n.no||[]);break;
    case "while":visit(n.test);block(n.body);break;
    case "let":case "return":case "assign":case "expr":
     if(!n.value)P.fail(n,"需要返回标量");
     visit(n.value);break;
    default:P.fail(n,"Wasm 不支持 "+n.kind)
   }
  }
  function block(list){list.forEach(visit);ops.push(["end",f.line,"",""])}
  block(f.body);
  return {name:f.name,params:f.params.map(p=>[p.name,p.type]),result:f.result,line:f.line,ops}
 });
 const {output}=V.execute(V.compile(backend),{steps:16000000,grants:{functions}});
 const data=JSON.parse(output[0]);
 if(output.length!==1||!Array.isArray(data)||!data.every(x=>Number.isInteger(x)&&x>=0&&x<=255))throw Error("Wasm 编译输出错误");
 const bytes=Uint8Array.from(data),mod=new WebAssembly.Module(bytes);
 if(WebAssembly.Module.imports(mod).length)throw Error("Wasm 生成器不允许导入宿主函数");
 const k=functions.find(f=>f.name==="kernel");
 return {bytes,mod,argument:k.params[0][1],result:k.result}
}
if(typeof module!=="undefined")module.exports=PXWasm;
