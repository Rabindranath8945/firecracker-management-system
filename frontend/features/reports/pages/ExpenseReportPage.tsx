"use client";

import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {ArrowLeft,Download} from "lucide-react";
import {Button} from "@/components/ui/button";
import PageContainer from "@/features/shared/ui/layout/PageContainer";
import {useAuthStore} from "@/features/auth/store/auth.store";
import {saveOrSharePdf} from "@/lib/report-files";
import {reportService,type ExpenseReportResponse} from "../services/report.service";

const money=(v:number)=>v.toLocaleString("en-IN",{style:"currency",currency:"INR"});
export default function ExpenseReportPage(){
 const router=useRouter();
 const identity=useAuthStore(s=>JSON.stringify([s.user?.id,s.user?.currentBusiness]));
 const [from,setFrom]=useState(""),[to,setTo]=useState("");
 const [rows,setRows]=useState<ExpenseReportResponse[]>([]);
 const [loaded,setLoaded]=useState(false),[error,setError]=useState(""),[busy,setBusy]=useState(false),[exporting,setExporting]=useState(false);
 const invalid=!!from&&!!to&&from>to;
 useEffect(()=>{
  let live=true;
  setRows([]);setLoaded(false);setError("");setBusy(false);
  if(invalid)return;
  setBusy(true);
  void reportService.getExpenseReport(from||undefined,to||undefined).then(data=>{
   const u=useAuthStore.getState().user;
   if(!live||JSON.stringify([u?.id,u?.currentBusiness])!==identity)return;
   if(!Array.isArray(data)||data.some(x=>typeof x.amount!=="number"||!Number.isFinite(x.amount)||x.amount<0))throw new Error("Invalid expense report.");
   setRows(data);setLoaded(true);
  }).catch(()=>{if(live)setError("Unable to load expense report.");}).finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[identity,from,to,invalid]);
 async function save(){
  setExporting(true);setError("");
  try{
   const blob=await reportService.exportExpensePdf(from||undefined,to||undefined);
   const u=useAuthStore.getState().user;
   if(JSON.stringify([u?.id,u?.currentBusiness])!==identity)throw new Error("Workspace changed.");
   await saveOrSharePdf(blob,"expense-report.pdf");
  }catch{setError("Unable to export expense report.");}finally{setExporting(false);}
 }
 return <PageContainer className="space-y-4 pb-10">
  <Button variant="outline" onClick={()=>router.push("/reports")}><ArrowLeft className="mr-2 h-4 w-4"/>Reports</Button>
  <h1 className="text-2xl font-bold">Expense report</h1>
  <section className="space-y-3 rounded-2xl border bg-card p-4">
   <div className="grid grid-cols-2 gap-2">
    <label className="text-sm">From<input type="date" className="block w-full rounded border bg-background p-2" value={from} onChange={e=>setFrom(e.target.value)}/></label>
    <label className="text-sm">To<input type="date" className="block w-full rounded border bg-background p-2" value={to} onChange={e=>setTo(e.target.value)}/></label>
   </div>
   {invalid&&<p role="alert" className="text-sm text-red-600">End date must be on or after start date.</p>}
   <Button disabled={invalid||busy||exporting||!loaded} onClick={()=>void save()}><Download className="mr-2 h-4 w-4"/> {exporting?"Preparing…":"Download / share PDF"}</Button>
   {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
   {busy&&<p>Loading expenses…</p>}
   {loaded&&<div><p className="text-sm text-muted-foreground">Recorded expenses · {rows.length} records</p><p className="text-2xl font-bold">{money(rows.reduce((sum,r)=>sum+r.amount,0))}</p></div>}
  </section>
  {loaded&&<div className="divide-y rounded-2xl border bg-card">{rows.map((r,i)=><div className="flex items-start justify-between gap-3 p-3" key={r.id+"-"+i}><div><p className="font-medium">{r.category}</p><p className="text-xs text-muted-foreground">{r.expenseNo} · {new Date(r.date).toLocaleDateString("en-IN")}</p></div><span className="font-semibold">{money(r.amount)}</span></div>)}{rows.length===0&&<p className="p-3">No expenses in this date range.</p>}</div>}
 </PageContainer>;
}
