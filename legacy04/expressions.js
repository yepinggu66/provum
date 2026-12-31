"use strict";
// PX 0.4 expressions. No eval, no external calls from formula text.
function Expressions(){
 const vars=['x','y','z','p','b','v','s'];
 const arity={avg:2,fast:2,med:3,near2:4,near5:4,near10:4};
 const ops=Object.keys(arity);
 function parse(s){
  if(typeof s!=='string'||s.length>640)throw Error("长度超过限制");
  const tok=s.match(/[a-zA-Z0-9_]+|\S/g)||[];
  let i=0;
  function read(depth){
   if(depth>7)throw Error("深度超过 7");
   const k=tok[i++];
   if(vars.includes(k))return [k];
   if(!ops.includes(k)||tok[i++]!=="(")throw Error("未知符号或缺左括号");
   const a=[k];
   for(let j=0;j<arity[k];j++){
    if(j&&tok[i++]!==",")throw Error("参数数量或分隔符错误");
    a.push(read(depth+1));
   }
   if(tok[i++]!==")")throw Error("缺右括号或参数过多");
   return a
  }
  const t=read(0);
  if(i!==tok.length||size(t)>24)throw Error("多余内容或节点过多");
  return t
 }
 function show(t){return t.length===1?t[0]:t[0]+'('+t.slice(1).map(show).join(',')+')'}
 function size(t){return t.length===1?0:1+t.slice(1).reduce((n,a)=>n+size(a),0)}
 function depth(t){return t.length===1?0:1+Math.max(...t.slice(1).map(depth))}
 function exact(t){
  // Linear coefficient map over variables and canonical nonlinear subtrees.
  function key(t){return JSON.stringify([...form(t)].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0))}
  function form([k,a,b,c,d]){
   if(!a)return new Map([[k,1]]);
   if(k==="fast"||k==="avg"){
    let w=k==="fast"?.75:.5;
    const m=new Map();
    for(const [part,f] of [[a,w],[b,1-w]])for(const [atom,n] of form(part))m.set(atom,(m.get(atom)||0)+f*n);
    return m
   }
   if(k==="med"){
    const [u,v,w]=[a,b,c].map(key).sort();
    if(u===v||v===w)return new Map(JSON.parse(v));
    return new Map([[JSON.stringify([k,u,v,w]),1]])
   }
   const [u,v]=[key(a),key(b)].sort(),l=key(c),r=key(d);
   if(u===v||l===r)return new Map(JSON.parse(l));
   return new Map([[JSON.stringify([k,u,v,l,r]),1]])
  }
  return key(t)
 }
 function compile(t){
  if(t.length===1){const i=vars.indexOf(t[0]);return row=>row[i]}
  const k=t[0],[a,b,c,d]=t.slice(1).map(compile);
  if(k==="avg")return row=>(a(row)+b(row))/2;
  if(k==="fast")return row=>(3*a(row)+b(row))/4;
  if(k==="med")return row=>{
   const x=a(row),y=b(row),z=c(row);return Math.max(Math.min(x,y),Math.min(Math.max(x,y),z))
  };
  const limit=Number(k.slice(4));
  return row=>Math.abs(a(row)-b(row))<=limit?c(row):d(row)
 }
 function stream(E,model){
  const step=E.stream();
  let y,z;
  return x=>{
   if(y===undefined)y=z=x;
   const r=step(x),b=E.mix(r.state,E.choose(r,model.models.blend));
   const row=[x,y,z,0,b,r.state[2],r.state[3]];
   z=y;y=x;return row
  }
 }
 function predictor(E,model,s){
  const step=stream(E,model),fn=compile(parse(s));
  let p;
  return x=>{const row=step(x);row[3]=p===undefined?x:p;p=fn(row);return {x,b:row[4],v:row[5],output:p}}
 }
 function config(s){
  const lines=s.trim().split(/\r?\n/);
  if(lines.shift().trim()!=="discover expressions")throw Error("首行应为 discover expressions");
  const limits={seed:[1,100000000],rounds:[2,10],budget:[12,64],trials:[1,10],max_nodes:[3,12],transition:[0,.5],complexity:[0,.1],tolerance:[0,.2]};
  let result={};
  for(let l of lines){
   if(!l.trim()||l.trim().startsWith("#"))continue;
   const [k,v,...extra]=l.trim().split(/\s+/),n=Number(v);
   if(!Object.hasOwn(limits,k)||Object.hasOwn(result,k)||extra.length||!(n>=limits[k][0]&&n<=limits[k][1])||(!['transition','complexity','tolerance'].includes(k)&&!Number.isInteger(n)))throw Error("配置错误 "+l);
   result[k]=n
  }
  if(Object.keys(result).length!==8)throw Error("配置不完整");
  return result
 }
 return {parse,show,size,depth,exact,compile,stream,predictor,config,ops,vars,arity}
}
if(typeof module!=="undefined")module.exports=Expressions;
