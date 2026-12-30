"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {createServer} = require("node:http");
const readline = require("node:readline");
const {Writable} = require("node:stream");
const HOST = "cluster0.pxwai6u.mongodb.net";
const DB = "firecracker_management";
const USER = "onehub_phase21_read";
const ROOT = path.resolve(__dirname,"..");
const ENTITIES = {
  CATEGORY:"categories", SUB_CATEGORY:"subcategories", PRODUCT:"products",
  CUSTOMER:"customers", SUPPLIER:"suppliers", PURCHASE:"purchases",
  SUPPLIER_PAYMENT:"supplierpayments", SALE:"sales", CUSTOMER_PAYMENT:"customerpayments",
  EXPENSE:"expenses", STOCK:"stocktransactions", SETTINGS:"settings"
};
const ROUTES = ["/auth/me","/business/current","/business/me","/dashboard",
  "/categories","/sub-categories","/products","/customers","/suppliers",
  "/purchases","/sales","/expenses","/supplier-payments","/settings",
  "/notifications/unread-count","/reports/overview","/reports/sales",
  "/reports/purchase","/reports/customer","/reports/supplier",
  "/reports/expense","/reports/stock","/reports/profit"];
const FLAGS = ["CATEGORY_CREATE","TAXONOMY","PRODUCT","CUSTOMER","SUPPLIER",
  "PURCHASE","SUPPLIER_PAYMENT","SALE","CUSTOMER_PAYMENT","EXPENSE","NOTIFICATIONS"];
class CheckError extends Error {}
function check(ok, message) { if (!ok) throw new CheckError(message); }
function isId(v) { return typeof v==="string" && /^[a-f0-9]{24}$/.test(v); }
function verifiedRoles(status) {
  const u=status?.authInfo?.authenticatedUsers, r=status?.authInfo?.authenticatedUserRoles;
  return Array.isArray(u)&&u.length===1&&u[0].user===USER&&
    Array.isArray(r)&&r.length===1&&r[0].role==="read"&&r[0].db===DB;
}
function permitted(req) {
  if(req.method!=="GET")return false;
  const u=new URL(req.url,"http://127.0.0.1");
  return ["/health","/sync/pull",...ROUTES].includes(u.pathname.replace(/^\/api\/v1(?=\/)/,""))
    && u.pathname.startsWith("/api/v1/");
}
async function secret(label) {
  check(process.stdin.isTTY && process.stdout.isTTY,"Use an interactive Windows CMD terminal.");
  process.stdout.write(label);
  const silent = new Writable({write(_chunk,_enc,cb){cb();}});
  const rl=readline.createInterface({input:process.stdin,output:silent,terminal:true,historySize:0});
  return new Promise((resolve,reject)=>{
    rl.once("SIGINT",()=>{rl.close();reject(new CheckError("Cancelled."));});
    rl.question("",answer=>{rl.close();process.stdout.write("\n");resolve(answer.trim());});
  });
}
async function main() {
  check(process.cwd()===ROOT,"Run from the backend folder.");
  const mongoose=require("mongoose");
  const env=require("dotenv").parse(fs.readFileSync(path.join(ROOT,".env")));
  const dbCode=fs.readFileSync(path.join(ROOT,"dist","config","database.js"),"utf8");
  check(/autoIndex\s*:\s*false/.test(dbCode)&&/autoCreate\s*:\s*false/.test(dbCode),
    "Built database configuration lacks autoIndex:false or autoCreate:false. Restore Phase 17 correction first.");
  check(fs.existsSync(path.join(ROOT,"dist","app.js")),"Build the backend first.");
  const password=await secret("Read-only Atlas user password (hidden): ");
  check(password.length>0,"Read-only password is required.");
  const uri="mongodb+srv://"+USER+":"+encodeURIComponent(password)+"@"+HOST+"/"+DB+"?retryWrites=false&appName=OneHubPhase21B";
  for(const [k,v] of Object.entries(env)) if(process.env[k]===undefined)process.env[k]=v;
  process.env.MONGODB_URI=uri;
  process.env.NODE_ENV="production";
  for(const k of Object.keys(process.env))if(k.startsWith("ONEHUB_SYNC_"))process.env[k]="false";
  for(const k of FLAGS)process.env["ONEHUB_SYNC_"+k+"_ENABLED"]="false";
  mongoose.set("autoIndex",false);mongoose.set("autoCreate",false);
  let server;
  try {
    await mongoose.connect(uri,{dbName:DB,autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:12000});
    const db=mongoose.connection.db;
    check(db?.databaseName===DB,"Unexpected database.");
    const status=await db.admin().command({connectionStatus:1});
    check(verifiedRoles(status),"Account must have only the read role on firecracker_management. No broader roles allowed.");
    console.log("[PASS] Connected to existing Atlas ERP with verified read-only privileges.");
    const names=new Set((await db.listCollections({}, {nameOnly:true}).toArray()).map(c=>c.name));
    for(const n of [...Object.values(ENTITIES),"users","businesses","sessions","sync_receipts","sync_product_guards","sync_supplier_guards"])
      check(names.has(n),"Missing collection: "+n);
    for(const n of ["sync_receipts","sync_product_guards","sync_supplier_guards"])
      check(await db.collection(n).countDocuments()===0,"Unexpected nonempty sync collection: "+n);
    console.log("[PASS] All required collections exist; sync collections remain empty.");
    const {default:app}=await import(pathToFileURL(path.join(ROOT,"dist","app.js")).href);
    check(mongoose.connection.db===db,"Application changed database connection.");
    server=createServer((req,res)=>{
      if(!permitted(req)){res.writeHead(405,{"Content-Type":"application/json"});res.end('{"success":false,"message":"Read-only audit route blocked"}');return;}
      app(req,res);
    });
    await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
    const base="http://127.0.0.1:"+server.address().port+"/api/v1";
    async function request(route,token,expected=200){
      const res=await fetch(base+route,{redirect:"error",signal:AbortSignal.timeout(45000),
        headers:token?{Authorization:"Bearer "+token}:{}});
      check((Array.isArray(expected)?expected:[expected]).includes(res.status),
        route.split("?")[0]+": unexpected HTTP "+res.status);
      if(res.status!==200){await res.body?.cancel();return;}
      check((res.headers.get("cache-control")??"").includes("no-store"),route.split("?")[0]+": missing no-store response header");
      const json=await res.json();check(json.success===true,route.split("?")[0]+": success response required");
      return json;
    }
    await request("/health"); console.log("[PASS] Live health endpoint.");
    for(const route of ROUTES) await request(route,undefined,401);
    await request("/sync/pull?businessId=000000000000000000000001&entity=PRODUCT",undefined,401);
    await request("/auth/me","invalid.test.token",401);
    console.log("[PASS] Protected read endpoints and invalid token rejection.");
    const blocked=await fetch(base+"/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    check(blocked.status===405,"Audit write barrier failed.");await blocked.body?.cancel();
    console.log("[PASS] All non-GET requests blocked by audit wrapper.");
    if(!process.argv.includes("--auth")){
      console.log("PHASE 21B CONNECTIVITY AND AUTH BOUNDARY PASSED — AUTHENTICATED WORKSPACE AND PULL STILL PENDING.");
      return;
    }
    const token=await secret("Current ERP access token (hidden, not Google or refresh token): ");
    check(token.split(".").length===3&&token.length<8192,"Access token format invalid.");
    const me=(await request("/auth/me",token)).data;
    const biz=(await request("/business/current",token)).data;
    check(isId(me?.id)&&isId(biz?.id),"Missing authenticated account/current workspace ID.");
    const oid=v=>new mongoose.Types.ObjectId(v);
    const owner=await db.collection("businesses").findOne({_id:oid(biz.id),owner:oid(me.id),isActive:true,status:"ACTIVE"});
    check(owner,"Use a current active business owner session for this full-module audit.");
    console.log("[PASS] Live session and current business owner verified.");
    for(const route of ROUTES.filter(r=>r!=="/auth/me"&&r!=="/business/current")){
      await request(route,token);console.log("[PASS] "+route);
    }
    for(const [entity,collection] of Object.entries(ENTITIES)){
      const filter=entity==="SETTINGS"?{"users.businessId":owner.businessId,createdBy:oid(me.id),isActive:true}:{businessId:oid(biz.id)};
      const expected=(await db.collection(collection).find(filter,{projection:{_id:1}}).sort({_id:1}).toArray()).map(r=>String(r._id));
      const ids=[];let after,through;
      for(let page=0;;page++){
        check(page<1000,"Pull page safety limit exceeded.");
        const q=new URLSearchParams({businessId:biz.id,entity,limit:"5"});
        if(after){q.set("afterId",after);q.set("throughId",through);}
        const d=(await request("/sync/pull?"+q,token)).data;
        check(d?.businessId===biz.id&&d.entity===entity&&d.authoritativeAbsence===false&&Array.isArray(d.records)&&d.records.length<=5,
          entity+": invalid pull response");
        for(const r of d.records){
          check(r.entity===entity&&isId(r.serverId)&&/^[a-f0-9]{64}$/.test(r.revision)&&r.fields&&typeof r.fields==="object",
            entity+": invalid record contract");
          check(!ids.length||ids.at(-1)<r.serverId,entity+": duplicated or unordered records");ids.push(r.serverId);
          if(entity==="SETTINGS")check(Object.keys(r.fields).every(k=>["business","tax","invoice","numbering","system"].includes(k)),
            "Settings payload contains unapproved sections.");
        }
        if(!d.hasMore){check(d.nextCursor===null,entity+": unexpected final cursor");break;}
        const c=d.nextCursor;
        check(d.records.length>0&&isId(c?.afterId)&&isId(c?.throughId)&&c.afterId===ids.at(-1)&&c.afterId<c.throughId&&(!through||through===c.throughId),
          entity+": invalid continuation cursor");
        after=c.afterId;through=c.throughId;
      }
      check(JSON.stringify(ids)===JSON.stringify(expected),entity+": pull IDs differ from scoped Atlas records");
      console.log("[PASS] "+entity+" snapshot: "+ids.length+" records (matches Atlas workspace).");
    }
    const others=await db.collection("businesses").find({_id:{$ne:oid(biz.id)},owner:{$ne:oid(me.id)},isActive:true,status:"ACTIVE"},{projection:{_id:1}}).toArray();
    check(others.length>0,"No other active owner workspace available for cross-business assertion.");
    for(const other of others) await request("/sync/pull?"+new URLSearchParams({businessId:String(other._id),entity:"PRODUCT"}),token,[403,404]);
    console.log("[PASS] Foreign-business pull rejected.");
    console.log("PHASE 21B AUTHENTICATED OWNER WORKSPACE AND ALL 12 PULL ENTITIES PASSED — READ ONLY.");
    console.log("Repeat with the other owner's active session for full two-workspace acceptance.");
  } finally {
    if(server)await new Promise(r=>server.close(r));
    await mongoose.disconnect();
  }
}
module.exports={verifiedRoles,permitted,ENTITIES,ROUTES};
if(require.main===module)main().catch(e=>{
  console.error("PHASE 21B STOPPED: "+(e instanceof CheckError?e.message:e?.name??"Unexpected error"));
  process.exitCode=1;
});
