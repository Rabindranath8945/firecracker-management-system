const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = process.argv[2] && path.resolve(process.argv[2]);
const manifest = require("./manifest.json");
const hash = (p) => fs.existsSync(p)
  ? crypto.createHash("sha256").update(fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n")).digest("hex")
  : null;
if (!root || !fs.existsSync(path.join(root,"frontend")) || !fs.existsSync(path.join(root,"backend"))) {
  console.error('Usage: install-phase24.cmd "D:\\firecracker-management-system"'); process.exit(1);
}
const conflicts = [], changes = [];
for (const entry of manifest) {
  const from=path.join(__dirname,entry.path), to=path.join(root,entry.path);
  if(hash(from)!==entry.after){conflicts.push(entry.path+" (package damaged)");continue;}
  const actual=hash(to);
  if(actual===entry.after)continue;
  if(actual!==entry.before)conflicts.push(entry.path);
  else changes.push(entry);
}
if(conflicts.length){
  console.error("INSTALL STOPPED — nothing copied. Locally changed or missing files:\n"+conflicts.join("\n"));
  process.exit(1);
}
if(!changes.length){console.log("Phase 24 already installed.");process.exit(0);}
const backup=path.join(path.dirname(root),"OneHub-Phase24-source-backup-"+Date.now());
fs.mkdirSync(backup,{recursive:true});
for(const entry of changes){
  if(entry.before===null)continue;
  const target=path.join(backup,entry.path);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,entry.path),target);
}
fs.writeFileSync(path.join(backup,"manifest.json"),JSON.stringify(changes,null,2));
const copied=[];
try {
  for(const entry of changes){
    const to=path.join(root,entry.path);
    fs.mkdirSync(path.dirname(to),{recursive:true});
    copied.push(entry);
    fs.copyFileSync(path.join(__dirname,entry.path),to);
    if(hash(to)!==entry.after)throw Error("Copy verification failed: "+entry.path);
  }
} catch(e) {
  for(const entry of copied.reverse()){
    const to=path.join(root,entry.path);
    if(entry.before===null)fs.rmSync(to,{force:true});
    else fs.copyFileSync(path.join(backup,entry.path),to);
  }
  console.error("Installation failed; attempted rollback. Backup:",backup,e); process.exit(1);
}
console.log("PHASE 24 SOURCE PATCH INSTALLED — "+changes.length+" files. Backup: "+backup);
