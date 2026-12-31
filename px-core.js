"use strict";
/* Project X 1.6. Shared interpreter for Node and the offline editor. */
function ProjectX(){
 const TYPES=["Int","Float","Bool","String","Array","Set","Object","Null","Any"];
 const RESERVED=new Set("fn let return if else for in while true false null discover where minimize maximize break continue".split(" "));
 const prec=new Map(Object.entries({"||":1,"&&":2,"==":3,"!=":3,"<":4,">":4,"<=":4,">=":4,"in":4,"+":5,"-":5,"*":6,"/":6,"%":6}));
 class PXError extends Error{
  constructor(at,msg){super(msg);this.name="PXError";this.at=at}
 }
 function fail(t,m){throw new PXError(t,m)}
 function diagnostic(err,src,file="main.px"){
  const t=err.at||{line:1,col:1},line=src.split(/\r\n?|\n/)[t.line-1]||"";
  const width=Array.from(line.slice(0,t.col-1)).reduce((n,c)=>n+(c==="\t"?4:c.codePointAt(0)>255?2:1),0);
  return file+":"+t.line+":"+t.col+"  "+err.message+"\n"+line.replace(/\t/g,"    ")+"\n"+" ".repeat(width)+"^"
 }
 function lex(src){
  if(src.length>131072)fail({line:1,col:1},"程序超过 128 KiB 字符上限");
  const result=[];
  const re=/[ \t]+|#[^\n]*|\/\/[^\n]*|\n|"(?:[^"\\\n]|\\[^\n])*"|(?:[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)|[\p{L}_][\p{L}\p{M}_0-9]*|->|==|!=|<=|>=|&&|\|\||[.,:;(){}[\]+*%\/!=<>-]/uy;
  const s=src.replace(/\r\n?/g,"\n");
  let i=0,line=1,col=1;
  while(i<s.length){
   re.lastIndex=i;const hit=re.exec(s),at={line,col};
   if(!hit)fail(at,s[i]==='"'?"字符串缺少结束引号":"无法识别的字符 "+s[i]);
   const v=hit[0];i+=v.length;
   if(v==="\n"){line++;col=1;continue}
   col+=v.length;
   if(/^(?:[ \t#]|\/\/)/.test(v))continue;
   const kind=v[0]==='"'?"str":/^[0-9]/.test(v)?"num":/^[\p{L}_]/u.test(v)?"id":"sym";
   result.push({v,kind,...at});
   if(result.length>30000)fail(at,"词法单元超过 30000 个")
  }
  result.push({line,col,v:"<eof>",kind:"end"});
  return result
 }
 function parse(src,options={}){
  const all=lex(src);let i=0,loops=0;
  const now=()=>all[i],is=v=>now().v===v;
  function pop(){if(now().kind==="end")fail(now(),"程序意外结束");return all[i++]}
  function eat(v){if(is(v)){pop();return true}return false}
  function need(v){if(!eat(v))fail(now(),"需要 "+v+"，实际为 "+now().v)}
  function ident(){let t=now();if(t.kind!=="id"||RESERVED.has(t.v))fail(t,"需要非保留字的变量名");return pop().v}
  function annotation(){
   const t=now();if(!TYPES.includes(t.v))fail(t,"未知类型 "+t.v);return pop().v
  }
  function node(k,t,props={}){return {kind:k,line:t.line,col:t.col,...props}}
  function list(end,reader){
   const a=[];
   if(!is(end))do{a.push(reader())}while(eat(",")&&!is(end));
   need(end);return a
  }
  function unique(entries,at){
   if(new Set(entries.map(x=>x.name)).size!==entries.length)fail(at,"参数或字段名称重复");
   return entries
  }
  function expr(min=1){
   let t=now(),a;
   if(eat("(")){a=expr();need(")")}
   else if(eat("["))a=node("array",t,{values:list("]",()=>expr())});
   else if(eat("{"))a=node("object",t,{fields:unique(list("}",()=>{
    let name=ident();need(":");return {name,value:expr()}
   }),t)});
   else if(eat("-")||eat("!"))a=node("unary",t,{op:t.v,arg:expr(7)});
   else if(t.kind==="num"){
    pop();let value=Number(t.v),type=/[.eE]/.test(t.v)?"Float":"Int";
    if(!Number.isFinite(value)||type==="Int"&&!Number.isSafeInteger(value))fail(t,"数字超出可表示范围");
    a=node("literal",t,{type,value})
   }else if(t.kind==="str"){
    pop();let value;try{value=JSON.parse(t.v)}catch{fail(t,"字符串转义无效")}
    a=node("literal",t,{type:"String",value})
   }else if(eat("true")||eat("false")||eat("null"))a=node("literal",t,{type:t.v==="null"?"Null":"Bool",value:t.v==="null"?null:t.v==="true"});
   else if(t.kind==="id"&&!RESERVED.has(t.v))a=node("name",t,{name:ident()});
   else fail(t,"此处需要表达式，实际为 "+t.v);
   while(true){
    t=now();
    if(eat("(")){
     if(options.qualified&&a.kind==="field"&&a.base.kind==="name"){
      a=node("call",a,{alias:a.base.name,name:a.name,args:list(")",()=>expr())});
      continue
     }
     if(a.kind!=="name")fail(t,"此版本只支持按名称调用函数");
     a=node("call",a,{name:a.name,args:list(")",()=>expr())})
    }else if(eat("."))a=node("field",t,{base:a,name:ident()});
    else if(eat("[")){a=node("index",t,{base:a,key:expr()});need("]")}
    else if((prec.get(t.v)||0)>=min){
     pop();a=node("binary",t,{op:t.v,left:a,right:expr(prec.get(t.v)+1)})
    }else break
   }
   return a
  }
  function block(loop=false,inFn=false){
   need("{");let body=[];
   if(loop)loops++;
   while(!is("}")){
    if(is("<eof>"))fail(now(),"代码块缺少 }");
    body.push(stmt(false,inFn))
   }
   if(loop)loops--;need("}");return body
  }
  function end(){
   if(eat(";")||is("}")||is("<eof>")||all[i-1].line<now().line)return;
   fail(now(),"语句之间需要换行或分号")
  }
  function testBranch(t,inFn){
   let test=expr(),yes=block(false,inFn),no=[];
   if(eat("else"))no=eat("if")?[testBranch(all[i-1],inFn)]:block(false,inFn);
   return node("if",t,{test,yes,no})
  }
  function stmt(top,inFn){
   const t=now();let a;
   if(eat("fn")){
    if(!top)fail(t,"函数仅可在顶层声明");
    const name=ident();need("(");
    const params=unique(list(")",()=>({name:ident(),type:eat(":")?annotation():"Any"})),t);
    const result=eat("->")?annotation():"Any";
    return node("fn",t,{name,params,result,body:block(false,true)})
   }
   if(eat("if"))return testBranch(t,inFn);
   if(eat("for")){
    const name=ident();need("in");const values=expr();
    return node("for",t,{name,values,body:block(true,inFn)})
   }
   if(eat("while"))return node("while",t,{test:expr(),body:block(true,inFn)});
   if(eat("let")){
    let name=ident(),type=eat(":")?annotation():null;need("=");
    a=node("let",t,{name,type,value:expr()})
   }else if(eat("discover")){
    const name=ident();need("for");const item=ident();need("in");
    const values=expr(),where=eat("where")?expr():null;
    if(!is("minimize")&&!is("maximize"))fail(now(),"目标需要 minimize 或 maximize");
    const goal=pop().v;
    a=node("discover",t,{name,item,values,where,goal,score:expr()})
   }else if(eat("return")){
    if(!inFn)fail(t,"return 只能在函数中使用");
    a=node("return",t,{value:is("}")||is(";")||now().line>t.line?null:expr()})
   }else if(eat("break")||eat("continue")){
    if(!loops)fail(t,"循环外不能使用 "+t.v);a=node(t.v,t)
   }else if(t.kind==="id"&&all[i+1].v==="="){
    const name=ident();need("=");a=node("assign",t,{name,value:expr()})
   }else a=node("expr",t,{value:expr()});
   end();return a
  }
  const body=[],declared=new Set();
  try{
   while(!is("<eof>")){
    const statement=stmt(true,false);
    if(statement.kind==="fn"){
     if(declared.has(statement.name))fail(statement,"重复函数名 "+statement.name);
     declared.add(statement.name)
    }
    body.push(statement)
   }
  }
  catch(e){if(e instanceof RangeError)fail(now(),"语法嵌套过深");throw e}
  return {kind:"program",body}
 }


 class FloatVal{constructor(n){this.n=n}}
 const raw=x=>x instanceof FloatVal?x.n:x;
 function type(x){
  if(x===null)return "Null";
  if(x instanceof FloatVal)return "Float";
  if(x instanceof Map)return "Object";
  if(x instanceof Set)return "Set";
  if(Array.isArray(x))return "Array";
  return {string:"String",number:"Int",boolean:"Bool"}[typeof x]
 }
 function execute(ast,opt={}){
  const globals=new Map(),functions=new Map(),output=[],traces=[];
  let remaining=opt.steps??500000,initial=remaining,depth=0,written=0,here={line:1,col:1};
  const weights=new WeakMap();
  function tick(t,n=1){here=t;remaining-=n;if(remaining<0)fail(t,"超过执行步数上限")}
  function length(t,n){if(n>20000)fail(t,"容器或字符串长度超过 20000");return n}
  function weight(x){return typeof x==="string"?1+x.length:weights.get(x)||1}
  function bounded(t,v){
   if(typeof v==="string")length(t,v.length);
   if(Array.isArray(v)||v instanceof Set||v instanceof Map){
    length(t,Array.isArray(v)?v.length:v.size);
    let w=1;
    for(const x of v.values()){w+=weight(x);if(w>100000)fail(t,"复合值展开规模过大")}
    weights.set(v,w);tick(t,Math.min(20000,w))
   }
   return v
  }
  function num(t,n,fp=false){
   if(!Number.isFinite(n))fail(t,"没有有限数值结果，请检查参数");
   if(!fp&&!Number.isSafeInteger(n))fail(t,"整数超过安全范围");
   return fp?new FloatVal(n):n
  }
  function numeric(t,x){if(typeof raw(x)!=="number")fail(t,"需要 Int 或 Float，实际为 "+type(x));return raw(x)}
  function requireType(t,x,kind){
   if(kind!=="Any"&&type(x)!==kind)fail(t,"需要 "+kind+"，实际为 "+type(x));
   return x
  }
  function bool(t,x){return requireType(t,x,"Bool")}
  function fmt(x,nested=false,d=0){
   if(d>80)fail(here,"输出嵌套过深");
   const child=a=>fmt(a,true,d+1);
   if(x instanceof FloatVal)return String(x.n);
   if(x instanceof Map)return "{"+[...x].map(([k,v])=>k+": "+child(v)).join(", ")+"}";
   if(x instanceof Set)return "set(["+[...x].map(child).join(", ")+"])";
   if(Array.isArray(x))return "["+x.map(child).join(", ")+"]";
   if(typeof x==="string"&&nested)return JSON.stringify(x);
   return String(x)
  }
  function seq(t,x){
   if(Array.isArray(x))return x;
   if(x instanceof Set||typeof x==="string")return Array.from(x);
   fail(t,"需要 Array、Set 或 String")
  }
  function same(a,b){return raw(a)===raw(b)}
  function scalar(t,v){
   if(!["Int","String","Bool","Null"].includes(type(v)))fail(t,"集合元素须为 Int、String、Bool 或 Null");
   return v
  }
  function bin(t,a,b,op=t.op){
   if(op==="=="||op==="!=")return same(a,b)===(op==="==");
   if(op==="in"){
    if(b instanceof Set)return b.has(scalar(t,a));
    if(b instanceof Map)return b.has(requireType(t,a,"String"));
    if(typeof b==="string")return b.includes(requireType(t,a,"String"));
    requireType(t,b,"Array");tick(t,b.length);return b.some(x=>same(x,a))
   }
   if(op==="+"&&typeof a==="string"&&typeof b==="string")return bounded(t,a+b);
   if(op==="+"&&Array.isArray(a)&&Array.isArray(b))return bounded(t,a.concat(b));
   if(["<","<=",">",">="].includes(op)){
    if(typeof a!=="string"||typeof b!=="string"){numeric(t,a);numeric(t,b)}
    const x=raw(a),y=raw(b);
    return op==="<"?x<y:op==="<="?x<=y:op===">"?x>y:x>=y
   }
   let x=numeric(t,a),y=numeric(t,b);
   if((op==="/"||op==="%")&&y===0)fail(t,"除数不能为零");
   return num(t,op==="+"?x+y:op==="-"?x-y:op==="*"?x*y:op==="/"?x/y:x%y,
    op==="/"||a instanceof FloatVal||b instanceof FloatVal)
  }
  const arities={input:1,print:[0,32],type:1,str:1,float:1,int:1,len:1,range:[1,3],push:2,
   set:1,union:2,intersect:2,difference:2,sort:1,keys:1,abs:1,sqrt:1,pow:2,
   sin:1,cos:1,log:1,round:[1,2],sum:1,min:1,max:1,mean:1,assert:[1,2]};
  // Input values come only from the host's explicit, per-run grants.
  const received=new Map();
  let inputSize=0;
  function fromJSON(t,v,depth=0){
   if(depth>24||++inputSize>20000)fail(t,"输入层级或节点数超过限额");
   tick(t);
   if(v===null||typeof v==="boolean"||typeof v==="string")return bounded(t,v);
   if(typeof v==="number")return num(t,v,!Number.isInteger(v));
   if(Array.isArray(v))return bounded(t,v.map(x=>fromJSON(t,x,depth+1)));
   if(v&&typeof v==="object"&&[Object.prototype,null].includes(Object.getPrototypeOf(v))){
    const result=new Map();
    for(const key of Object.keys(v)){
     if(key.length>128)fail(t,"输入字段名过长");
     result.set(key,fromJSON(t,v[key],depth+1))
    }
    return bounded(t,result)
   }
   fail(t,"输入必须是 JSON 值")
  }
  function builtin(t,args,k=t.name){
   let [a,b,c]=args;
   if(k==="input"){
    requireType(t,a,"String");
    if(!/^[a-z][a-z0-9_.-]{0,63}$/.test(a)||!opt.grants||!Object.hasOwn(opt.grants,a))
     fail(t,"未授权输入 "+a.slice(0,64));
    if(!received.has(a))received.set(a,fromJSON(t,opt.grants[a]));
    return received.get(a)
   }
   if(k==="print"){
    let s=args.map(x=>fmt(x)).join(" ");
    if((written+=s.length+1)>100000)fail(t,"输出超过 100000 字符");
    output.push(s);return null
   }
   if(k==="type")return type(a);
   if(k==="str")return bounded(t,fmt(a));
   if(k==="assert"){
    if(!bool(t,a))fail(t,args.length>1?"断言失败 "+fmt(b):"断言失败");return null
   }
   if(k==="len"){
    if(typeof a==="string")return Array.from(a).length;
    if(a instanceof Set||a instanceof Map)return a.size;
    return requireType(t,a,"Array").length
   }
   if(k==="range"){
    if(args.length===1){b=a;a=0}if(args.length<3)c=1;
    for(const x of [a,b,c])requireType(t,x,"Int");
    if(!c)fail(t,"range 步长不能为零");
    const n=length(t,Math.max(0,Math.ceil((b-a)/c)));
    return bounded(t,Array.from({length:n},(_,i)=>num(t,a+i*c)))
   }
   if(k==="keys")return bounded(t,[...requireType(t,a,"Object").keys()]);
   if(k==="push")return bounded(t,[...requireType(t,a,"Array"),b]);
   if(k==="set")return bounded(t,new Set(seq(t,a).map(x=>scalar(t,x))));
   if(["union","intersect","difference"].includes(k)){
    requireType(t,a,"Set");requireType(t,b,"Set");tick(t,a.size);
    return bounded(t,new Set(k==="union"?[...a,...b]:[...a].filter(x=>b.has(x)===(k==="intersect"))))
   }
   if(k==="sort"){
    let items=[...seq(t,a)];
    if(items.every(x=>typeof x==="string"))items.sort();
    else {items.forEach(x=>numeric(t,x));items.sort((x,y)=>raw(x)-raw(y))}
    return bounded(t,items)
   }
   if(["min","max","mean","sum"].includes(k)){
    const xs=seq(t,a);tick(t,xs.length);
    if(!xs.length&&k!=="sum")fail(t,"空序列无法计算 "+k);
    const values=xs.map(x=>numeric(t,x));
    if(k==="min"||k==="max")return xs[values.indexOf(Math[k](...values))];
    const fp=k==="mean"||xs.some(x=>x instanceof FloatVal);
    const total=values.reduce((x,y)=>fp?x+y:num(t,x+y),0);
    return num(t,k==="mean"?total/xs.length:total,fp)
   }
   const x=numeric(t,a);
   if(k==="float")return num(t,x,true);
   if(k==="int")return num(t,Math.trunc(x));
   if(k==="abs")return num(t,Math.abs(x),a instanceof FloatVal);
   if(k==="pow")return num(t,Math.pow(x,numeric(t,b)),true);
   if(k==="round"){
    let d=args.length===1?0:requireType(t,b,"Int");
    if(d<0||d>12)fail(t,"小数位须在 0 至 12 之间");
    return num(t,Number(x.toFixed(d)),true)
   }
   return num(t,Math[k](x),true)
  }
  const root={map:globals,parent:null};
  const child=p=>({map:new Map(),parent:p});
  function find(t,e,name=t.name){
   for(;e;e=e.parent)if(e.map.has(name))return e.map.get(name);
   fail(t,"未声明变量 "+name)
  }
  function bind(t,e,k,value,kind="Any"){
   if(e.map.has(k))fail(t,"重复声明 "+k);
   e.map.set(k,{value:requireType(t,value,kind),kind})
  }
  function call(t,e){
   const f=functions.get(t.name);
   if(!f&&!Object.hasOwn(arities,t.name))fail(t,"未知函数 "+t.name);
   const ar=f?f.params.length:arities[t.name],n=t.args.length;
   const [lo,hi]=Array.isArray(ar)?ar:[ar,ar];
   if(n<lo||n>hi)fail(t,t.name+" 需要 "+lo+(hi===lo?"":" 至 "+hi)+" 个参数");
   const args=t.args.map(a=>value(a,e));
   if(!f)return builtin(t,args);
   if(++depth>100)fail(t,"递归调用超过 100 层");
   const local=child(root);
   f.params.forEach((p,i)=>bind(t,local,p.name,args[i],p.type));
   const r=block(f.body,local);
   depth--;
   return requireType(f,r?r.value:null,f.result)
  }
  function value(t,e){
   tick(t);
   switch(t.kind){
    case "name":return find(t,e).value;
    case "literal":return t.type==="Float"?new FloatVal(t.value):bounded(t,t.value);
    case "array":return bounded(t,t.values.map(x=>value(x,e)));
    case "object":return bounded(t,new Map(t.fields.map(x=>[x.name,value(x.value,e)])));
    case "call":return call(t,e);
    case "field":case "index":{
     const target=value(t.base,e),key=t.kind==="field"?t.name:value(t.key,e);
     if(target instanceof Map){
      requireType(t,key,"String");if(!target.has(key))fail(t,"对象没有字段 "+key);return target.get(key)
     }
     if(t.kind==="field")fail(t,"只有 Object 支持字段访问");
     const xs=typeof target==="string"?Array.from(target):requireType(t,target,"Array");
     requireType(t,key,"Int");
     if(key<0||key>=xs.length)fail(t,"索引越界 "+key+"，长度为 "+xs.length);return xs[key]
    }
    case "unary":{
     const a=value(t.arg,e);return t.op==="!"?!bool(t,a):num(t,-numeric(t,a),a instanceof FloatVal)
    }
    case "binary":{
     const a=value(t.left,e);
     if(t.op==="&&")return bool(t,a)&&bool(t,value(t.right,e));
     if(t.op==="||")return bool(t,a)||bool(t,value(t.right,e));
     return bin(t,a,value(t.right,e))
    }
   }
   fail(t,"未知表达式")
  }


  function discover(t,e){
   const space=seq(t,value(t.values,e));
   let winner,score,count=0;
   for(const x of space){
    tick(t);
    const scope=child(e);
    bind(t,scope,t.item,x);
    if(t.where&&!bool(t.where,value(t.where,scope)))continue;
    const v=value(t.score,scope);numeric(t.score,v);
    if(count===0||(t.goal==="minimize"?raw(v)<raw(score):raw(v)>raw(score))){
     winner=x;score=v
    }
    count++
   }
   if(!count)fail(t,"没有符合约束的候选项");
   const result=bounded(t,new Map([["value",winner],["score",score],["checked",space.length],["feasible",count]]));
   bind(t,e,t.name,result,"Object");
   if(traces.length<50)traces.push({name:t.name,goal:t.goal,checked:space.length,feasible:count,score:raw(score)})
  }
  function block(nodes,e){
   for(const t of nodes){
    tick(t);
    switch(t.kind){
     case "fn":break;
     case "let":{
      const x=value(t.value,e);bind(t,e,t.name,x,t.type||type(x));break
     }
     case "assign":{
      const slot=find(t,e);
      slot.value=requireType(t,value(t.value,e),slot.kind);break
     }
     case "expr":value(t.value,e);break;
     case "return":return {kind:"return",value:t.value?value(t.value,e):null};
     case "break":case "continue":return {kind:t.kind};
     case "if":{
      const signal=block(bool(t.test,value(t.test,e))?t.yes:t.no,child(e));
      if(signal)return signal;break
     }
     case "while":{
      while(bool(t.test,value(t.test,e))){
       tick(t);let s=block(t.body,child(e));
       if(s?.kind==="return")return s;
       if(s?.kind==="break")break
      }
      break
     }
     case "for":{
      for(const x of seq(t,value(t.values,e))){
       tick(t);let local=child(e);bind(t,local,t.name,x);
       const s=block(t.body,local);
       if(s?.kind==="return")return s;
       if(s?.kind==="break")break
      }
      break
     }
     case "discover":discover(t,e);break;
     default:fail(t,"未知语句")
    }
   }
  }
  // The AST evaluator and PXVM share value semantics and standard functions.
  if(ast===null)return {type,raw,bounded,tick,root,child,find,bind,bool,num,numeric,
   FloatVal,requireType,seq,bin,builtin,arities,traces,
   result:()=>({output,steps:initial-remaining,traces})};
  try{
   for(const t of ast.body)if(t.kind==="fn"){
    if(functions.has(t.name)||Object.hasOwn(arities,t.name))fail(t,"重复函数名 "+t.name);
    functions.set(t.name,t)
   }
   block(ast.body,root)
  }catch(e){if(e instanceof RangeError)fail(here,"计算嵌套过深");throw e}
  return {output,steps:initial-remaining,traces}
 }
 function run(src,opt){return execute(parse(src),opt)}
 return {lex,parse,execute,run,diagnostic,PXError,version:"1.6.0",runtime:opt=>execute(null,opt),TYPES,fail}
}
if(typeof module!=="undefined")module.exports=ProjectX();

