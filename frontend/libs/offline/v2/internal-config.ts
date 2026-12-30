// Explicit opt-in. This does not grant permission to upload to the server.
export function validInternalApi(api:string|undefined, configured:string|undefined):boolean {
 if(!api||api!==configured)return false;
 try {
  const u=new URL(api);
  return u.protocol==="https:"&&u.pathname==="/api/v1"&&!u.username&&!u.password&&!u.search&&!u.hash&&u.hostname.includes(".")&&!/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)&&!u.hostname.endsWith(".localhost")&&!u.hostname.endsWith(".local");
 } catch{return false;}
}
