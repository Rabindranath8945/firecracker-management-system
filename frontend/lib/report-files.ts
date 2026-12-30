import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export async function saveOrSharePdf(blob:Blob,filename:string):Promise<void> {
 if(!(blob instanceof Blob)||blob.size<5||blob.size>30*1024*1024||await blob.slice(0,5).text()!=="%PDF-")throw new Error("Invalid or oversized PDF response.");
 if(!/^[a-zA-Z0-9_-]+\.pdf$/.test(filename))throw new Error("Invalid report filename.");
 if(Capacitor.isNativePlatform()){
  if(!(await Share.canShare()).value)throw new Error("Native file sharing unavailable.");
  const base64=await new Promise<string>((resolve,reject)=>{
   const r=new FileReader();
   r.onerror=()=>reject(new Error("PDF could not be read."));
   r.onload=()=>{const v=r.result;if(typeof v!=="string"||!v.includes(","))reject(new Error("Cannot encode PDF."));else resolve(v.slice(v.indexOf(",")+1));};
   r.readAsDataURL(blob);
  });
  const path="onehub-reports/"+crypto.randomUUID()+"/"+filename;
  const file=await Filesystem.writeFile({path,directory:Directory.Cache,data:base64,recursive:true});
  // Leave the temporary file in app cache for the receiving app to read.
  // No public-storage access or broad filesystem permissions are needed.
  await Share.share({title:filename,files:[file.uri],dialogTitle:"Save or share report"});
  return;
 }
 const url=URL.createObjectURL(blob);
 const link=document.createElement("a");
 try{link.href=url;link.download=filename;document.body.appendChild(link);link.click();}
 finally{link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
}
