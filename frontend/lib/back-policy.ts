const protectedRoots=new Set(["dashboard","products","categories","customers","suppliers","sales","purchases","expenses","accounts","payments","reports","stock","settings","more","users","invoices","import-export"]);
export function isWorkspaceRoute(value:string):boolean{
 if(!value.startsWith("/")||value.startsWith("//")||value.includes("\\")||/[\u0000-\u001f]/.test(value))return false;
 return protectedRoots.has(value.split(/[/?#]/)[1]??"");
}
export function fallbackBack(path:string,verified:boolean):string|null{
 const clean=path.split("?")[0]?.replace(/\/$/,"")??"";
 if(!verified||!isWorkspaceRoute(clean))return clean&&clean!=="/login"?"/":null;
 if(clean==="/dashboard")return null;
 const bits=clean.split("/").filter(Boolean);
 if(bits[0]==="categories")return clean==="/categories"?"/dashboard":"/categories";
 if(bits.length>1)return "/"+bits[0];
 return "/dashboard";
}
