"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const readline=require("node:readline"),{Writable}=require("node:stream");
const {pathToFileURL}=require("node:url");
const ROOT=path.resolve(__dirname,"..");
const BACKUP="D:\\OneHub-Backups\\phase21c-category-before";
const DB="firecracker_management",HOST="cluster0.pxwai6u.mongodb.net";
const PLAN=path.join(BACKUP,"onehub-category-request.json");
const COLLECTIONS="appsetups backups businesses categories customerpayments customers expenses invitations joinrequests notifications products purchases sales securities sessions settings stocktransactions subcategories supplierpayments suppliers users sync_receipts sync_product_guards sync_supplier_guards".split(" ").sort();
const FLAGS="CATEGORY_CREATE TAXONOMY PRODUCT CUSTOMER SUPPLIER PURCHASE SUPPLIER_PAYMENT SALE CUSTOMER_PAYMENT EXPENSE NOTIFICATIONS".split(" ");
class Stop extends Error{}
function need(ok,msg){if(!ok)throw new Stop(msg);}
function canon(v){if(Array.isArray(v))return v.map(canon);if(v&&typeof v==="object")return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])]));return v;}
function key(v){return JSON.stringify(canon(v));}
function hash(v){return crypto.createHash("sha256").update(v).digest("hex");}
const isId=v=>typeof v==="string"&&/^[a-f0-9]{24}$/.test(v);
const isUuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
function validPlan(body){
 if(!body||typeof body!=="object"||!Array.isArray(body.changes))return false;
 const c=body.changes[0];
 return isId(body?.businessId)&&Object.keys(body).length===2&&body.changes.length===1&&
  c&&Object.keys(c).length===5&&isUuid(c.id)&&c.entity==="CATEGORY"&&c.operation==="CREATE"&&
  typeof c.createdAt==="string"&&Number.isFinite(Date.parse(c.createdAt))&&new Date(c.createdAt).toISOString()===c.createdAt&&
  c.data&&Object.keys(c.data).length===3&&typeof c.data.name==="string"&&c.data.name===c.data.name.trim()&&
  c.data.name.length>=2&&c.data.name.length<=100&&c.data.description===""&&c.data.isActive===true;
}
function readFrames(buf,decode){
 const result=[];
 for(let i=0;i<buf.length;){
  need(buf.length-i>=5,"Truncated BSON backup.");
  const n=buf.readInt32LE(i);need(n>=5&&i+n<=buf.length&&buf[i+n-1]===0,"Invalid BSON frame.");
  result.push(decode(buf.subarray(i,i+n)));i+=n;
 }
 return result;
}
function sameMaps(a,b){return a.size===b.size&&[...a].every(([k,v])=>b.get(k)===v);}
function compare(before,after,allowed){
 for(const name of COLLECTIONS){
  const a=before[name],b=after[name];
  need(a&&b&&a.indexes===b.indexes,"Index change detected: "+name);
  const extra=allowed[name];
  if(extra){need(b.docs.has(extra)&&!a.docs.has(extra),"Missing expected new record: "+name);
   const rest=new Map(b.docs);rest.delete(extra);need(sameMaps(a.docs,rest),"Unexpected record change: "+name);
  }else need(sameMaps(a.docs,b.docs),"Unexpected record change: "+name);
 }
}
async function ask(label,hidden=false){
 need(process.stdin.isTTY&&process.stdout.isTTY,"Use interactive Windows CMD.");
 if(hidden)process.stdout.write(label);
 const out=hidden?new Writable({write(_c,_e,cb){cb();}}):process.stdout;
 const rl=readline.createInterface({input:process.stdin,output:out,terminal:true,historySize:0});
 return new Promise((resolve,reject)=>{
  rl.once("SIGINT",()=>{rl.close();reject(new Stop("Cancelled."));});
  rl.question(hidden?"":label,s=>{rl.close();if(hidden)process.stdout.write("\n");resolve(s.trim());});
 });
}
function safeUri(raw){
 let u;try{u=new URL(raw);}catch{throw new Stop("Invalid backend .env URI.");}
 need(u.protocol==="mongodb+srv:"&&u.hostname===HOST&&u.pathname==="/"+DB&&u.username&&u.password&&!u.port&&!u.hash,"Wrong Atlas URI.");
 for(const [k,v] of u.searchParams){
  need(["retryWrites","w","appName","authSource","tls","ssl"].includes(k),"Unreviewed Atlas URI option: "+k);
  if(k==="authSource")need(v==="admin","Unexpected authSource.");
  if(k==="tls"||k==="ssl")need(v==="true","TLS required.");
 }
 return "mongodb+srv://"+u.username+":"+u.password+"@"+HOST+"/"+DB+"?retryWrites=true&w=majority&appName=OneHubPhase21C";
}
function indexSignature(raw){
 return key(raw.map(({ns,key:fields,...rest})=>({fields:Object.entries(fields),options:rest})).sort((a,b)=>String(a.options.name).localeCompare(String(b.options.name))));
}
async function main(){
 need(process.cwd()===ROOT,"Run from backend.");
 need(!fs.existsSync(PLAN),"A category request already exists. Do not rerun or delete it; send prior output for receipt recovery.");
 const mongoose=require("mongoose"),BSON=mongoose.mongo.BSON;
 const env=require("dotenv").parse(fs.readFileSync(path.join(ROOT,".env")));
 const uri=safeUri(env.MONGODB_URI);
 const config=fs.readFileSync(path.join(ROOT,"dist","config","database.js"),"utf8");
 need(/autoIndex\s*:\s*false/.test(config)&&/autoCreate\s*:\s*false/.test(config),"Phase 17 database startup safeguards missing.");
 const dump=path.join(BACKUP,DB);
 need(fs.existsSync(dump),"Fresh BSON backup missing. Follow README first.");
 const names=fs.readdirSync(dump).filter(n=>n.endsWith(".bson")).map(n=>n.slice(0,-5)).sort();
 need(key(names)===key(COLLECTIONS),"Backup collection inventory differs from approved Phase 21A.");
 const token=await ask("Current real owner access token (hidden): ",true);
 need(token.split(".").length===3&&token.length<=8192,"Invalid access token shape.");
 for(const [k,v] of Object.entries(env))if(process.env[k]===undefined)process.env[k]=v;
 process.env.NODE_ENV="production";process.env.MONGODB_URI=uri;
 for(const k of Object.keys(process.env))if(k.startsWith("ONEHUB_SYNC_"))process.env[k]="false";
 for(const f of FLAGS)process.env["ONEHUB_SYNC_"+f+"_ENABLED"]="false";
 mongoose.set("autoIndex",false);mongoose.set("autoCreate",false);
 let server,startedWrite=false;
 try{
  await mongoose.connect(uri,{dbName:DB,autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:12000});
  const db=mongoose.connection.db;need(db?.databaseName===DB,"Wrong live database.");
  // Use identical BSON decoding on both sources; retain BSON numeric types.
  const deserialize=b=>BSON.deserialize(b,{promoteValues:false,promoteLongs:false});
  const docsMap=docs=>{
   const m=new Map();for(const row of docs){
    const id=key(BSON.EJSON.serialize(row._id,{relaxed:false}));
    need(!m.has(id),"Duplicate record identity in snapshot.");
    m.set(id,hash(key(BSON.EJSON.serialize(row,{relaxed:false}))));
   }return m;
  };
  const snap=async()=>{
   const n=(await db.listCollections({},{nameOnly:true}).toArray()).map(x=>x.name).sort();
   need(key(n)===key(COLLECTIONS),"Unexpected live collections.");
   const s={};
   for(const name of COLLECTIONS){
    const coll=db.collection(name),rows=await coll.find({},{raw:true}).toArray();
    need(rows.every(Buffer.isBuffer),"Raw BSON read unsupported; stop.");
    s[name]={docs:docsMap(rows.map(deserialize)),indexes:indexSignature(await coll.listIndexes().toArray())};
   }return s;
  };
  const before=await snap();
  for(const name of COLLECTIONS){
   const raw=fs.readFileSync(path.join(dump,name+".bson"));
   const meta=BSON.EJSON.parse(fs.readFileSync(path.join(dump,name+".metadata.json"),"utf8"));
   need(Array.isArray(meta.indexes),"Backup index metadata missing: "+name);
   need(sameMaps(before[name].docs,docsMap(readFrames(raw,deserialize))),"Backup/live documents differ: "+name);
   need(before[name].indexes===indexSignature(meta.indexes),"Backup/live indexes differ: "+name);
  }
  need(before.sync_receipts.docs.size===0&&before.sync_product_guards.docs.size===0&&before.sync_supplier_guards.docs.size===0,"Expected empty sync collections for first live write only.");
  console.log("[PASS] Fresh dump matches all live documents and indexes (24 collections).");
  const {default:app}=await import(pathToFileURL(path.join(ROOT,"dist","app.js")).href);
  need(mongoose.connection.db===db,"Database connection changed.");
  const express=require("express"),wrap=express();
  const gate=crypto.randomBytes(32).toString("hex");
  let body,allowWrite=false;
  wrap.use((req,res,next)=>{
   if(req.headers["x-onehub-audit"]!==gate||req.headers.authorization!=="Bearer "+token){res.sendStatus(403);return;}
   if(req.method==="GET"&&["/api/v1/auth/me","/api/v1/business/current"].includes(req.originalUrl)){next();return;}
   if(req.method==="POST"&&req.originalUrl==="/api/v1/sync"&&allowWrite){next();return;}
   res.sendStatus(405);
  });
  wrap.use(express.json({limit:"4kb"}));
  wrap.use((req,res,next)=>{
   if(req.method==="POST"&&(!validPlan(req.body)||key(req.body)!==key(body))){res.sendStatus(403);return;}next();
  });
  wrap.use(app);
  await new Promise((resolve,reject)=>{server=wrap.listen(0,"127.0.0.1",resolve);server.once("error",reject);});
  const base="http://127.0.0.1:"+server.address().port+"/api/v1";
  const call=async(route,payload)=>{
   const h={Authorization:"Bearer "+token,"x-onehub-audit":gate};
   const opt={headers:h,signal:AbortSignal.timeout(45000),redirect:"error"};
   if(payload){opt.method="POST";h["Content-Type"]="application/json";opt.body=JSON.stringify(payload);}
   const res=await fetch(base+route,opt);
   need(res.status===200,route+" returned HTTP "+res.status);
   const r=await res.json();need(r.success===true,route+" did not acknowledge success; review original request.");return r.data;
  };
  const me=await call("/auth/me"),biz=await call("/business/current");
  need(isId(me?.id)&&isId(biz?.id),"Current workspace missing.");
  const oid=id=>new mongoose.Types.ObjectId(id);
  const business=await db.collection("businesses").findOne({_id:oid(biz.id),owner:oid(me.id),isActive:true,status:"ACTIVE"});
  need(business,"Active owner workspace required.");
  console.log("Verified owner workspace: "+business.name+" ("+biz.id+")");
  const name=await ask("New category name to keep in this real business: ");
  need(name.length>=2&&name.length<=100,"Category name must be 2–100 characters.");
  need(!(await db.collection("categories").findOne({businessId:oid(biz.id),name})),"Category already exists. Use a genuinely new category.");
  body={businessId:biz.id,changes:[{id:crypto.randomUUID(),entity:"CATEGORY",operation:"CREATE",data:{name,description:"",isActive:true},createdAt:new Date().toISOString()}]};
  need(validPlan(body),"Invalid request.");
  console.log("Only one category and its durable receipt may be created. This category will remain in the ERP.");
  need(await ask("All other writers paused? Type CREATE ONE CATEGORY to approve: ")==="CREATE ONE CATEGORY","No write approved.");
  compare(before,await snap(),{});
  fs.writeFileSync(PLAN,JSON.stringify(body,null,2)+"\n",{flag:"wx"});
  console.log("Original durable request ID: "+body.changes[0].id+" (saved before sending).");
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED="true";allowWrite=true;startedWrite=true;
  const c=body.changes[0];
  function ack(r,status){
   need(r?.success===true&&r.syncedCount===1&&r.failedCount===0&&r.acknowledgements?.length===1,"Unexpected acknowledgement.");
   const a=r.acknowledgements[0];
   need(a.id===c.id&&a.entity==="CATEGORY"&&a.status===status&&isId(a.serverId),"Invalid "+status+" receipt.");return a;
  }
  const a=ack(await call("/sync",body),"APPLIED");
  const receiptKey=hash("onehub-sync-v1\0"+biz.id+"\0"+c.id);
  const cat=await db.collection("categories").findOne({_id:oid(a.serverId),businessId:oid(biz.id),name,createdBy:oid(me.id),isActive:true});
  const receipt=await db.collection("sync_receipts").findOne({_id:receiptKey,changeId:c.id,serverId:a.serverId,businessId:biz.id,actorId:me.id,ownerId:me.id,entity:"CATEGORY",operation:"CREATE"});
  need(cat&&receipt,"Committed category or durable receipt not found in expected business.");
  const ejsonId=x=>key(BSON.EJSON.serialize(x,{relaxed:false}));
  const after=await snap();
  compare(before,after,{categories:ejsonId(oid(a.serverId)),sync_receipts:ejsonId(receiptKey)});
  console.log("[PASS] One category and one receipt created; all previous documents and indexes unchanged.");
  const replay=ack(await call("/sync",body),"REPLAYED");
  need(replay.serverId===a.serverId,"Replay returned different category ID.");
  compare(after,await snap(),{});
  console.log("[PASS] Identical request replayed: no duplicate or record changes.");
  console.log("PHASE 21C1 LIVE CATEGORY SYNC API AND IDEMPOTENCY PASSED.");
  console.log("Native Android offline/restart/reconnect queue acceptance remains pending.");
 }catch(e){if(startedWrite)console.error("WRITE MAY HAVE COMMITTED. Keep original request file; do not create another or rerun.");throw e;}
 finally{
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED="false";
  if(server)await new Promise(r=>server.close(r));
  await mongoose.disconnect();
 }
}
module.exports={validPlan,readFrames,sameMaps,compare,safeUri,COLLECTIONS};
if(require.main===module)main().catch(e=>{console.error("PHASE 21C1 STOPPED: "+(e instanceof Stop?e.message:e?.name??"Unexpected error"));process.exitCode=1;});
