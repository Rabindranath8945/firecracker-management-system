"use client";
import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {Bell,CloudOff,Database,UserRound,WifiOff} from "lucide-react";
import {useAuthStore} from "@/features/auth/store/auth.store";
import {captureScope,assertScope,store} from "@/libs/offline/v2/store";
const button="flex h-9 items-center justify-center gap-1 rounded-full border border-white/15 px-2 text-xs text-slate-100";
export default function OfflineHeaderActions(){
 const router=useRouter();
 const user=useAuthStore(s=>s.user);
 const key=JSON.stringify([user?.id,user?.currentBusiness,user?.role]);
 const [count,setCount]=useState<number|null>(null);
 useEffect(()=>{
  let live=true;
  const refresh=async()=>{try{const s=captureScope();const entries=await store.list(s);assertScope(s);if(live)setCount(entries.filter(e=>e.state!=="COMMITTED").length);}catch{if(live)setCount(null);}};
  setCount(null);void refresh();
  const timer=window.setInterval(()=>void refresh(),10000);
  return()=>{live=false;window.clearInterval(timer);};
 },[key]);
 return <>
  <button type="button" className={button+" text-amber-300"} title="Reconnect and verify online" aria-label="Offline status; reconnect" onClick={()=>window.location.replace("/")}><WifiOff className="h-4 w-4"/><span>Offline</span><CloudOff className="h-3 w-3"/></button>
  {user?.role==="OWNER"&&!user.appLockEnabled&&<>
   <button className={button} type="button" aria-label="Offline workspace" title="Offline workspace" onClick={()=>router.push("/settings/offline")}><Database className="h-4 w-4"/></button>
   <button className={button} type="button" aria-label="Local pending requests (not server notifications)" title="Local pending requests" onClick={()=>router.push("/settings/offline")}><Bell className="h-4 w-4"/>{count!==null&&count>0&&<span>{count}</span>}</button>
  </>}
  <details className="relative">
   <summary className={button+" cursor-pointer list-none"} aria-label="Offline account"><UserRound className="h-4 w-4"/></summary>
   <div className="absolute right-0 mt-2 w-56 space-y-2 rounded-xl border bg-card p-3 text-card-foreground shadow-lg"><p className="break-all text-xs">{user?.email}</p><p className="text-xs">{user?.role} · verified cached session</p><p className="text-xs">Reconnect to switch business, sign out or view server notifications.</p><button type="button" onClick={()=>window.location.replace("/")} className="rounded border px-3 py-2 text-sm">Reconnect</button></div>
  </details>
 </>;
}
