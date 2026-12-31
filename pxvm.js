"use strict";
// Project X VM 1.6.0 • PXB format 1 • both Node and browser.
function PXMachine(P) {
 const {fail,TYPES}=P, arities=P.runtime().arities;
 const OPS="CONST LOAD BIND STORE POP DUP ARRAY RECORD FIELD INDEX NEG NOT BOOL BIN JMP JFALSE JTRUE ENTER LEAVE CALL RETURN ITER SEARCH NEXT SCORE CLOSE FINISH HALT".split(" ");
 const binaries="+ - * / % == != < > <= >= in".split(" ");
 const name=s=>typeof s==="string"&&/^[\p{L}_][\p{L}\p{M}_0-9]*$/u.test(s);
 const okArity=(n,a)=>Array.isArray(a)?n>=a[0]&&n<=a[1]:n===a;
 const scalar=t=>t==="Int"||t==="Float";
 const blank={line:1,col:1};
 function check(ast){
  const funcs=new Map(),globals=new Map();
  for(const f of ast.body)if(f.kind==="fn"){
   if(Object.hasOwn(arities,f.name))fail(f,"重复函数名 "+f.name);
   funcs.set(f.name,f)
  }
  function lookup(t,scope){
   for(let i=scope.length-1;i>=0;--i)if(scope[i].has(t.name))return scope[i].get(t.name);
   fail(t,"未声明变量 "+t.name)
  }
  function assertType(t,want,got){
   if(want&&want!=="Any"&&got!=="Any"&&want!==got)fail(t,"需要 "+want+"，实际为 "+got)
  }
  function number(t,k){if(k!=="Any"&&!scalar(k))fail(t,"需要 Int 或 Float，实际为 "+k)}
  function expr(t,s){
   switch(t.kind){
    case "literal":return t.type;
    case "name":return lookup(t,s);
    case "array":for(const a of t.values)expr(a,s);return "Array";
    case "object":for(const a of t.fields)expr(a.value,s);return "Object";
    case "field":assertType(t,"Object",expr(t.base,s));return "Any";
    case "index":expr(t.base,s);expr(t.key,s);return "Any";
    case "call":{
     const f=funcs.get(t.name),n=t.args.length;
     if(!f&&!Object.hasOwn(arities,t.name))fail(t,"未知函数 "+t.name);
     if(!okArity(n,f?f.params.length:arities[t.name]))fail(t,t.name+" 参数数量错误");
     t.args.forEach((v,i)=>assertType(t,f?.params[i].type,expr(v,s)));
     if(f)return f.result;
     return ({print:"Null",assert:"Null",len:"Int",int:"Int",float:"Float",str:"String",type:"String",keys:"Array",
      sort:"Array",push:"Array",range:"Array",set:"Set",intersect:"Set",difference:"Set",union:"Set",mean:"Float",
      sqrt:"Float",pow:"Float",sin:"Float",cos:"Float",log:"Float",round:"Float"})[t.name]||"Any"
    }
    case "unary":{
     const k=expr(t.arg,s);if(t.op==="!")assertType(t,"Bool",k);else number(t,k);return k
    }
    case "binary":{
     const a=expr(t.left,s);
     if(short(t))return "Bool";
     const b=expr(t.right,s);
     if(["&&","||"].includes(t.op)){assertType(t,"Bool",a);assertType(t,"Bool",b);return "Bool"}
     if(["==","!=","in","<","<=",">",">="].includes(t.op))return "Bool";
     if(t.op==="+"&&(a==="Any"||b==="Any"))return "Any";
     if(t.op==="+"&&a===b&&["Array","String"].includes(a))return a;
     number(t,a);number(t,b);
     if(t.op==="/"||a==="Float"||b==="Float")return "Float";
     return a==="Any"||b==="Any"?"Any":"Int"
    }
   }
  }
  function walk(body,s,ret){
   for(const t of body){
    const current=s.at(-1);
    if(t.kind==="let"||t.kind==="discover"){
     if(current.has(t.name))fail(t,"重复声明 "+t.name);
     if(t.kind==="let"){
      const k=expr(t.value,s);assertType(t,t.type,k);current.set(t.name,t.type||k)
     }else{
      expr(t.values,s);const sub=[...s,new Map([[t.item,"Any"]])];
      if(t.where)assertType(t.where,"Bool",expr(t.where,sub));
      number(t.score,expr(t.score,sub));current.set(t.name,"Object")
     }
    }else if(t.kind==="assign")assertType(t,lookup(t,s),expr(t.value,s));
    else if(t.kind==="return")assertType(t,ret,t.value?expr(t.value,s):"Null");
    else if(t.kind==="expr")expr(t.value,s);
    else if(t.kind==="if"||t.kind==="while"){
     assertType(t.test,"Bool",expr(t.test,s));
     walk(t.yes||t.body,[...s,new Map()],ret);
     if(t.no)walk(t.no,[...s,new Map()],ret)
    }else if(t.kind==="for"){
     expr(t.values,s);walk(t.body,[...s,new Map([[t.name,"Any"]])],ret)
    }
   }
  }
  walk(ast.body,[globals],null);
  for(const f of funcs.values())walk(f.body,[globals,new Map(f.params.map(x=>[x.name,x.type]))],f.result)
 }
 function short(t){
  return t.left.kind==="literal"&&((t.left.value===true&&t.op==="||")||(t.left.value===false&&t.op==="&&"))
 }
 function compile(src){
  try{return compileUnit(src)}
  catch(e){if(e instanceof RangeError)fail(blank,"编译表达式嵌套过深");throw e}
 }
 function compileUnit(src){
  return compileTree(P.parse(src))
 }
 function compileTree(ast){
  check(ast);
  const code=[],funcs=[];
  let level=0,loops=[];
  function emit(t,op,arg=null){
   code.push({op,arg,line:t.line,col:t.col});return code.length-1
  }
  function patch(j){code[j].arg=code.length}
  function expr(t){
   switch(t.kind){
    case "literal":emit(t,"CONST",[t.type,t.value]);break;
    case "name":emit(t,"LOAD",t.name);break;
    case "array":t.values.forEach(expr);emit(t,"ARRAY",t.values.length);break;
    case "object":t.fields.forEach(x=>expr(x.value));emit(t,"RECORD",t.fields.map(x=>x.name));break;
    case "index":expr(t.base);expr(t.key);emit(t,"INDEX");break;
    case "field":expr(t.base);emit(t,"FIELD",t.name);break;
    case "call":t.args.forEach(expr);emit(t,"CALL",[t.name,t.args.length]);break;
    case "unary":expr(t.arg);emit(t,t.op==="!"?"NOT":"NEG");break;
    case "binary":{
     expr(t.left);
     if(short(t))break;
     if(t.op==="&&"||t.op==="||"){
      emit(t,"DUP");const j=emit(t,t.op==="&&"?"JFALSE":"JTRUE");emit(t,"POP");
      expr(t.right);emit(t,"BOOL");patch(j)
     }else{expr(t.right);emit(t,"BIN",t.op)}
     break
    }
    default:fail(t,"无法编译表达式")
   }
  }
  function enter(t){emit(t,"ENTER");level++}
  function leave(t){emit(t,"LEAVE");level--}
  function loop(t){
   const it=t.kind!=="while",search=t.kind==="discover";
   if(it){expr(t.values);emit(t,search?"SEARCH":"ITER",search?[t.name,t.goal]:null)}
   const head=code.length,ctx={head,level,exits:[]};
   if(!it)expr(t.test);
   ctx.exits.push(emit(it?t:t.test,it?"NEXT":"JFALSE"));
   loops.push(ctx);enter(t);
   if(it)emit(t,"BIND",[search?t.item:t.name,"Any"]);
   if(search){
    let skip;
    if(t.where){expr(t.where);skip=emit(t.where,"JFALSE")}
    expr(t.score);emit(t.score,"SCORE");
    if(t.where)patch(skip)
   }else body(t.body);
   leave(t);emit(t,"JMP",head);ctx.exits.forEach(patch);loops.pop();
   if(it)emit(t,search?"FINISH":"CLOSE")
  }
  function body(stmts){
   for(const t of stmts)switch(t.kind){
    case "fn":break;
    case "let":expr(t.value);emit(t,"BIND",[t.name,t.type]);break;
    case "assign":expr(t.value);emit(t,"STORE",t.name);break;
    case "expr":expr(t.value);emit(t,"POP");break;
    case "if":{
     expr(t.test);const j=emit(t.test,"JFALSE");
     enter(t);body(t.yes);leave(t);
     const end=emit(t,"JMP");patch(j);
     if(t.no.length){enter(t);body(t.no);leave(t)}
     patch(end);break
    }
    case "for":case "while":case "discover":loop(t);break;
    case "break":case "continue":{
     const l=loops.at(-1);
     for(let i=l.level;i<level;i++)emit(t,"LEAVE");
     if(t.kind==="break")l.exits.push(emit(t,"JMP"));else emit(t,"JMP",l.head);
     break
    }
    case "return":if(t.value)expr(t.value);else emit(t,"CONST",["Null",null]);emit(t,"RETURN");break;
    default:fail(t,"无法编译语句")
   }
  }
  function unit(t,main){
   const f={name:main?"@main":t.name,entry:code.length,params:main?[]:t.params.map(p=>[p.name,p.type]),
     result:main?"Null":t.result,line:t.line,col:t.col};
   funcs.push(f);body(t.body);
   if(main)emit(t,"HALT");else{emit(t,"CONST",["Null",null]);emit(t,"RETURN")}
   f.end=code.length
  }
  unit({...blank,body:ast.body},true);
  for(const f of ast.body)if(f.kind==="fn")unit(f,false);
  const mod={funcs,code};
  verify(mod);
  return mod
 }


 const valid=(x,m,t=blank)=>{if(!x)fail(t,"PXB "+m)};
 const integer=(x,low,high)=>Number.isInteger(x)&&x>=low&&x<=high;
 const loc=o=>o&&integer(o.line,1,131073)&&integer(o.col,1,131073);
 const pair=a=>Array.isArray(a)&&a.length===2;
 const identifier=a=>name(a)&&a.length<=131072;
 function literal(a){
  if(!pair(a))return false;
  const [k,v]=a;
  return k==="Null"?v===null:k==="Int"?Number.isSafeInteger(v):k==="Float"?Number.isFinite(v):
         k==="Bool"?typeof v==="boolean":k==="String"?typeof v==="string"&&v.length<=20000:false
 }
 function verify(mod){
  const {funcs,code}=mod;
  valid(Array.isArray(funcs)&&integer(funcs.length,1,6000)&&Array.isArray(code)&&integer(code.length,1,100000),"段长度错误");
  const names=new Map();
  let start=0;
  for(const f of funcs){
   valid(loc(f)&&f.entry===start&&integer(f.end,start+1,code.length)&&Array.isArray(f.params)&&TYPES.includes(f.result),"函数表错误");
   valid(start===0?(f.name==="@main"&&f.result==="Null"&&!f.params.length):(identifier(f.name)&&!names.has(f.name)&&!Object.hasOwn(arities,f.name)),"函数名错误");
   valid(f.params.length<=4096&&f.params.every(p=>pair(p)&&identifier(p[0])&&TYPES.includes(p[1]))&&new Set(f.params.map(x=>x[0])).size===f.params.length,"参数表错误");
   names.set(f.name,f);start=f.end
  }
  valid(start===code.length,"代码未完全分段");
  const used=new Set();
  let peak=0;
  for(const f of funcs){
   const main=f.entry===0,from=f.entry,to=f.end;
   for(let i=from;i<to;i++){
    const t=code[i];
    valid(loc(t)&&OPS.includes(t.op),"无效指令 #"+i);
    const {arg:a,op}=t;
    let good=a===null;
    switch(op){
     case "CONST":good=literal(a);break;
     case "BIND":good=pair(a)&&identifier(a[0])&&(a[1]===null||TYPES.includes(a[1]));break;
     case "SEARCH":good=pair(a)&&identifier(a[0])&&["minimize","maximize"].includes(a[1]);break;
     case "FIELD":case "LOAD":case "STORE":good=identifier(a);break;
     case "BIN":good=binaries.includes(a);break;
     case "ARRAY":good=integer(a,0,20000);break;
     case "RECORD":good=Array.isArray(a)&&a.length<=20000&&a.every(identifier)&&new Set(a).size===a.length;break;
     case "JMP":case "JFALSE":case "JTRUE":case "NEXT":good=integer(a,from,to-1);break;
     case "CALL":good=pair(a)&&identifier(a[0])&&integer(a[1],0,4096)&&
       (names.has(a[0])?a[1]===names.get(a[0]).params.length:Object.hasOwn(arities,a[0])&&okArity(a[1],arities[a[0]]));break;
     case "RETURN":good=good&&!main;break;
     case "HALT":good=good&&main;break
    }
    valid(good,"非法操作数 #"+i+" "+op,t)
   }
   valid(code[to-1].op===(main?"HALT":"RETURN"),"缺少结束指令");
   const states=new Map(),q=[];
   function send(pc,h,scope,it){
    valid(pc>=from&&pc<to&&h>=0&&h<=20000&&scope>=0&&scope<=512&&it.length<=128,"非法控制流 #"+pc,code[pc]||blank);
    const key=h+"/"+scope+"/"+it;
    if(states.has(pc)){valid(states.get(pc)===key,"分支合并状态不一致 #"+pc,code[pc]);return}
    peak=Math.max(peak,h);states.set(pc,key);q.push([pc,h,scope,it])
   }
   send(from,0,0,"");
   while(q.length){
    let [pc,h,s,it]=q.pop();used.add(pc);
    const t=code[pc],{op,arg:a}=t;
    function take(n){valid(h>=n,"栈下溢 #"+pc,t);h-=n}
    switch(op){
     case "CONST":case "LOAD":h++;break;
     case "POP":case "STORE":case "BIND":take(1);break;
     case "DUP":take(1);h+=2;break;
     case "FIELD":case "NEG":case "NOT":case "BOOL":take(1);h++;break;
     case "BIN":case "INDEX":take(2);h++;break;
     case "CALL":take(a[1]);h++;break;
     case "ARRAY":take(a);h++;break;
     case "RECORD":take(a.length);h++;break;
     case "ENTER":s++;break;
     case "LEAVE":s--;break;
     case "JMP":send(a,h,s,it);continue;
     case "JFALSE":case "JTRUE":take(1);send(a,h,s,it);break;
     case "ITER":case "SEARCH":take(1);it+=op==="ITER"?"I":"Q";break;
     case "NEXT":valid(it.length,"NEXT 缺少迭代器",t);send(a,h,s,it);h++;break;
     case "CLOSE":case "FINISH":valid(it.endsWith(op==="CLOSE"?"I":"Q"),"迭代类型不匹配",t);it=it.slice(0,-1);break;
     case "SCORE":valid(it.endsWith("Q"),"SCORE 缺少搜索上下文",t);take(1);break;
     case "RETURN":valid(h===1,"返回值栈高度错误",t);continue;
     case "HALT":valid(h===0&&s===0&&!it,"主程序结束时仍有未清理状态",t);continue
    }
    send(pc+1,h,s,it)
   }
  }
  return {functions:funcs.length-1,instructions:code.length,reachable:used.size,peak}
 }
 // Header: PXBC, version 1, zero flags, metadata bytes, instruction count, CRC-32.
 function crc(bytes){
  let v=0xffffffff;
  for(const byte of bytes){v^=byte;for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0)}
  return (v^0xffffffff)>>>0
 }
 function encode(mod){
  verify(mod);
  const pool=[],index=new Map(),refs=[];
  for(const t of mod.code){
   const key=JSON.stringify(t.arg);
   if(!index.has(key)){index.set(key,pool.length);pool.push(t.arg)}
   refs.push(index.get(key))
  }
  const meta=new TextEncoder().encode(JSON.stringify({funcs:mod.funcs,pool}));
  valid(meta.length<=4194304,"元数据过大");
  const bytes=new Uint8Array(20+meta.length+mod.code.length*16),view=new DataView(bytes.buffer);
  const put=(p,n)=>view.setUint32(p,n,true);
  bytes.set([80,88,66,67,1,0,0,0]);put(8,meta.length);put(12,refs.length);bytes.set(meta,20);
  mod.code.forEach((t,i)=>{
   const at=20+meta.length+i*16;
   put(at,OPS.indexOf(t.op));put(at+4,refs[i]);put(at+8,t.line);put(at+12,t.col)
  });
  put(16,crc(bytes.subarray(20)));
  return bytes
 }
 function decode(bytes){
  valid(bytes instanceof Uint8Array&&bytes.length>=20&&bytes.length<=5800000,"文件长度错误");
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),get=p=>view.getUint32(p,true);
  valid(get(0)===0x43425850,"文件标识错误");valid(get(4)===1,"版本或标志不兼容");
  const size=get(8),n=get(12);
  valid(size<=4194304&&n>0&&n<=100000&&20+size+16*n===bytes.length,"段长度错误");
  valid(crc(bytes.subarray(20))===get(16),"CRC 校验失败");
  let meta;
  try{meta=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(20,20+size)))}
  catch{fail(blank,"PXB 元数据损坏")}
  valid(meta&&Array.isArray(meta.pool)&&meta.pool.length<=n,"操作数池错误");
  const code=[],sizes=new Map();
  let expanded=0;
  for(let i=0;i<n;i++){
   const p=20+size+16*i,id=get(p),idx=get(p+4);
   valid(id<OPS.length&&idx<meta.pool.length,"指令或池索引错误 #"+i);
   // Bound repeated references before checking records or printing disassembly.
   if(!sizes.has(idx)){
    try{sizes.set(idx,JSON.stringify(meta.pool[idx]).length)}
    catch{fail(blank,"PXB 操作数嵌套过深")}
   }
   expanded+=sizes.get(idx);
   valid(expanded<=8000000,"展开后的操作数过大");
   code.push({op:OPS[id],arg:meta.pool[idx],line:get(p+8),col:get(p+12)})
  }
  const mod={funcs:meta.funcs,code};
  verify(mod);return mod
 }


 function execute(mod,opt={}){
  verify(mod);return dispatch(mod,opt)
 }
 // Own the decoded data. Do not cache externally mutable modules.
 function prepare(bytes){
  const mod=decode(bytes);
  for(const f of mod.funcs){
   for(const p of f.params)Object.freeze(p);
   Object.freeze(f.params);Object.freeze(f)
  }
  for(const t of mod.code){if(Array.isArray(t.arg))Object.freeze(t.arg);Object.freeze(t)}
  const functions=new Map(mod.funcs.map(f=>[f.name,f]));
  const targets=mod.code.map(t=>t.op==="CALL"?functions.get(t.arg[0]):undefined);
  return (opt={})=>dispatch(mod,opt,targets)
 }
 function popArgs(stack,count){
  if(count===0)return [];
  if(count===1)return [stack.pop()];
  if(count===2){const b=stack.pop();return [stack.pop(),b]}
  return stack.splice(stack.length-count,count)
 }
 function dispatch(mod,opt,targets){
  const rt=P.runtime(opt),{root,child,requireType,find,bind,numeric,num,FloatVal,raw,bounded,tick}=rt;
  const byName=targets?null:new Map(mod.funcs.map(f=>[f.name,f]));
  function frame(fn,env){return {fn,env,pc:fn.entry,stack:[],iters:[]}}
  let f=frame(mod.funcs[0],root),calls=[],ops=0,peak=0,maxDepth=0;
  for(;;){
   const pc=f.pc++,t=mod.code[pc],{op,arg:a}=t,S=f.stack,env=f.env;
   peak=Math.max(peak,S.length);tick(t);ops++;
   if(opt.trace)opt.trace({pc,op,fn:f.fn.name,line:t.line,height:S.length,depth:calls.length});
   switch(op){
    case "HALT":return {...rt.result(),instructions:ops,peak,maxDepth};
    case "CONST":S.push(a[0]==="Float"?new FloatVal(a[1]):bounded(t,a[1]));break;
    case "LOAD":S.push(find(t,env,a).value);break;
    case "STORE":{
     const slot=find(t,env,a);slot.value=requireType(t,S.pop(),slot.kind);break
    }
    case "BIND":{const v=S.pop();bind(t,env,a[0],v,a[1]||rt.type(v));break}
    case "ENTER":f.env=child(env);break;
    case "LEAVE":f.env=env.parent;break;
    case "DUP":S.push(S[S.length-1]);break;
    case "POP":S.pop();break;
    case "ARRAY":S.push(bounded(t,S.splice(S.length-a,a)));break;
    case "RECORD":{
     const values=S.splice(S.length-a.length,a.length);
     S.push(bounded(t,new Map(a.map((k,i)=>[k,values[i]]))));break
    }
    case "INDEX":case "FIELD":{
     const k=op==="FIELD"?a:S.pop(),v=S.pop();
     if(v instanceof Map){
      requireType(t,k,"String");if(!v.has(k))fail(t,"对象没有字段 "+k);S.push(v.get(k))
     }else{
      if(op==="FIELD")fail(t,"只有 Object 支持字段访问");
      requireType(t,k,"Int");
      const xs=typeof v==="string"?Array.from(v):requireType(t,v,"Array");
      if(k<0||k>=xs.length)fail(t,"索引越界 "+k+"，长度为 "+xs.length);
      S.push(xs[k])
     }
     break
    }
    case "NEG":{const v=S.pop();S.push(num(t,-numeric(t,v),v instanceof FloatVal));break}
    case "NOT":S.push(!rt.bool(t,S.pop()));break;
    case "BOOL":rt.bool(t,S[S.length-1]);break;
    case "BIN":{const b=S.pop(),v=S.pop();S.push(rt.bin(t,v,b,a));break}
    case "JMP":f.pc=a;break;
    case "JTRUE":case "JFALSE":if(rt.bool(t,S.pop())===(op==="JTRUE"))f.pc=a;break;
    case "CALL":{
     const k=a[0],n=a[1],fn=targets?targets[pc]:byName.get(k);
     if(!fn){S.push(rt.builtin(t,popArgs(S,n),k));break}
     if(calls.length>=100)fail(t,"递归调用超过 100 层");
     const local=child(root);
     const base=S.length-n;
     for(let i=0;i<n;i++){
      const p=fn.params[i];bind(t,local,p[0],S[base+i],p[1])
     }
     S.length=base;
     calls.push(f);maxDepth=Math.max(maxDepth,calls.length);f=frame(fn,local);break
    }
    case "RETURN":{
     const ret=requireType(f.fn,S.pop(),f.fn.result);
     f=calls.pop();f.stack.push(ret);break
    }
    case "ITER":case "SEARCH":
     f.iters.push({seq:rt.seq(t,S.pop()),at:0,query:a,count:0});break;
    case "NEXT":{
     const r=f.iters[f.iters.length-1];
     if(r.at===r.seq.length)f.pc=a;
     else S.push(r.seq[r.at++]);
     break
    }
    case "SCORE":{
     const r=f.iters[f.iters.length-1],v=S.pop(),x=numeric(t,v);
     valid(r.at>0&&r.at!==r.scored,"重复或越序评分",t);r.scored=r.at;
     if(!r.count||(r.query[1]==="minimize"?x<raw(r.best):x>raw(r.best))){
      r.best=v;r.winner=r.seq[r.at-1]
     }
     r.count++;break
    }
    case "CLOSE":f.iters.pop();break;
    case "FINISH":{
     const r=f.iters.pop(),[name,goal]=r.query,checked=r.seq.length,feasible=r.count;
     if(!feasible)fail(t,"没有符合约束的候选项");
     const obj=bounded(t,new Map([["value",r.winner],["score",r.best],["checked",checked],["feasible",feasible]]));
     bind(t,env,name,obj,"Object");
     if(rt.traces.length<50)rt.traces.push({name,goal,checked,feasible,score:raw(r.best)});
     break
    }
   }
  }
 }
 function disassemble(m){
  verify(m);
  let lines=[];
  for(const f of m.funcs){
   lines.push("["+f.name+"] "+f.params.map(([n,k])=>n+":"+k).join(", ")+" -> "+f.result);
   for(let i=f.entry;i<f.end;i++){
    const t=m.code[i];
    lines.push(String(i).padStart(5,"0")+"  "+(t.line+":"+t.col).padEnd(10)+t.op.padEnd(10)+(t.arg===null?"":JSON.stringify(t.arg)))
   }
  }
  return lines.join("\n")
 }
 return {OPS,prepare,compileTree,compile,verify,encode,decode,execute,disassemble,check,run:(s,o)=>execute(compile(s),o),load:(bytes,o)=>execute(decode(bytes),o)}
}
if(typeof module!=="undefined")module.exports=PXMachine(require("./px-core"));

