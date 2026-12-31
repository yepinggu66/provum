"use strict";
const path=require("node:path"),os=require("node:os"),core=require("./core");
const defaultDB=path.join(os.homedir(),".mcp-sentry","audit_ledger.db");
function readLedger({file=defaultDB,after=0,limit=core.limit,latest=false}={}){
 if(!Number.isSafeInteger(after)||after<0||!Number.isInteger(limit)||limit<1||limit>core.limit)throw Error("读取范围无效");
 const {DatabaseSync}=require("node:sqlite");
 const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
 try{
  db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=800; BEGIN");
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_events' AND type='table'").get())throw Error("缺少审计表");
  const head=db.prepare("SELECT COALESCE(MAX(seq),0) AS head FROM audit_events").get().head;
  if(after>head)throw Error("事件序号已回退，请检查数据库是否更换");
  const data=db.prepare("SELECT seq,event_type,category,severity,action FROM audit_events WHERE seq>? ORDER BY seq "+(latest?"DESC":"ASC")+" LIMIT ?").all(after,limit+1);
  db.exec("COMMIT");
  return {head,more:data.length>limit,events:core.normalize(data.slice(0,limit))}
 }finally{db.close()}
}
module.exports={readLedger};
