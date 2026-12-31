"use strict";
const http=require("node:http"),fs=require("node:fs"),{snapshot}=require("./sentry/schema");
const host="127.0.0.1",port=18790;
async function collect(get=fetch){
 async function read(k){
  const r=await get("http://127.0.0.1:18788/sentry/api/"+k,{method:"GET",redirect:"error",signal:AbortSignal.timeout(3500)});
  if(!r.ok)throw Error("服务返回错误");
  let n=0,parts=[];
  for await(const buf of r.body){
   n+=buf.byteLength;if(n>2097152)throw Error("响应过大");
   parts.push(buf)
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"))
 }
 const [ev,pen]=await Promise.all([read("events"),read("pending")]);
 return snapshot({events:ev.events,chain_valid:ev.chain_valid,pending:pen.pending})
}
function handler(fetchData=collect,authority=host+":"+port,history=null,guard=null){
 const lab=fs.readFileSync(require("node:path").join(__dirname,"ProjectX-Guard-1.6.html"));
 const replay=fs.readFileSync(require("node:path").join(__dirname,"ProjectX-Replay-1.6.html"));
 const page=fs.readFileSync(require("node:path").join(__dirname,"ProjectX-Sentry-1.6.html"));
 let inFlight=null,guardFlight=null;
 return async (req,res)=>{
  function send(code,data,type="application/json"){
   res.writeHead(code,{"Cache-Control":"no-store","Content-Type":type+"; charset=utf-8",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Cross-Origin-Resource-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; worker-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
   res.end(data)
  }
  if(req.headers.host!==authority||req.method!=="GET")return send(403,"{}");
  if(req.url==="/")return send(200,page,"text/html");
  if(req.url==="/guard")return send(200,lab,"text/html");
  if(req.url==="/replay")return send(200,replay,"text/html");
  if(req.headers["x-px-read"]!=="1"||
    (req.headers["sec-fetch-site"]&&req.headers["sec-fetch-site"]!=="same-origin"))return send(403,"{}");
  try{
   if(req.url==="/calls"&&guard){
    if(!guardFlight)guardFlight=guard().finally(()=>{guardFlight=null});
    return send(200,JSON.stringify(await guardFlight))
   }
   if(req.url==="/history"&&history)return send(200,JSON.stringify(history()));
   if(req.url!=="/snapshot")return send(403,"{}");
   if(!inFlight)inFlight=fetchData().finally(()=>{inFlight=null});
   send(200,JSON.stringify({...await inFlight,captured_at:new Date().toISOString()}))
  }catch{send(503,'{"error":"unavailable"}')}
 }
}
if(require.main===module){
 const enabled=process.argv[2]==="--history";
 const history=enabled?()=>require("./replay/ledger").readLedger({limit:500,latest:true}):null;
 const guard=process.argv[2]==="--guard"?async()=>{
  const adapter=require("./guard/cli");
  const r=await adapter.isolated(adapter.ledger());
  return {...r,proposed:false,status:"HISTORY",eligible:0}
 }:null;
 http.createServer(handler(collect,host+":"+port,history,guard)).listen(port,host,()=>console.log("http://"+host+":"+port+(guard?"/guard":enabled?"/replay":"/")))
}
module.exports={handler,collect};
