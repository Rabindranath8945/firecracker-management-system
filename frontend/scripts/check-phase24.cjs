const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const root=path.resolve(process.argv[2]||__dirname);
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
async function load(p){
 const js=stripTypeScriptTypes(read(p),{mode:"strip"});
 return import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
}
(async()=>{
 const {affectsDashboard}=await load("frontend/features/dashboard/dashboard-refresh.ts");
 for(const endpoint of ["sales","purchases","customers","suppliers","expenses","products","customer-payments","supplier-payments","sync"])assert.equal(affectsDashboard("post","/"+endpoint),true);
 for(const endpoint of ["/auth/google","/auth/refresh","/health","/reports/overview","/salesfake"])assert.equal(affectsDashboard("post",endpoint),false);
 assert.equal(affectsDashboard("get","/sales"),false);
 const {dashboardPeriod,summarizeDashboardSales}=await load("backend/src/modules/dashboard/helpers/dashboard-period.ts");
 const now=new Date("2026-12-30T16:30:00Z");
 const period=dashboardPeriod(now);
 assert.equal(period.today.toISOString(),"2026-12-29T18:30:00.000Z");
 assert.equal(period.tomorrow.toISOString(),"2026-12-30T18:30:00.000Z");
 const totals=summarizeDashboardSales([{_id:"2026-12-30",sales:4956,profit:1230}],now);
 assert.equal(totals.todaySales,4956);assert.equal(totals.todayProfit,1230);
 const sales=read("backend/src/modules/sales/repositories/sales.repository.ts");
 assert.match(sales,/dashboardPeriod\(\)/);assert.match(sales,/\$subtract: \["\$grandTotal", "\$taxAmount"\]/);assert.match(sales,/\$\$this\.purchasePrice/);
 for(const page of ["SaleDetailsPage","PaymentPage"]){
  const src=read("frontend/features/sales/pages/"+page+".tsx");
  assert.match(src,/\/sales\/print\?id=/);
  assert.doesNotMatch(src,/\/sales\/\$\{[^}]+\}\/(print|share)/);
 }
 const route=read("frontend/app/(protected)/sales/print/page.tsx");
 assert.match(route,/useSearchParams/);assert.match(route,/Suspense/);
 const print=read("frontend/app/(protected)/sales/print/SalePrintPage.tsx");
 assert.match(print,/saveOrSharePdf\(blob, filename/);
 assert.doesNotMatch(print,/window\.open\(pdfUrl/);
 const dashboard=read("frontend/features/dashboard/hooks/useDashboard.ts");
 assert.match(dashboard,/DASHBOARD_DATA_CHANGED/);assert.match(dashboard,/pathname/);
 assert.match(read("frontend/features/dashboard/components/DashboardRefresh.tsx"),/touchmove/);
 assert.doesNotMatch(read("frontend/app/(protected)/layout.tsx"),/window\.location\.replace/);
 assert.doesNotMatch(read("frontend/features/sales/components/hero/SalesHero.tsx"),/24 Orders Today/);
 for(const entry of require("./manifest.json")){
   if(entry.path.endsWith(".ts"))stripTypeScriptTypes(read(entry.path),{mode:"strip"});
 }
 console.log("PHASE 24 DATA INVALIDATION, IST DATE, STATIC ROUTE AND SOURCE CONTRACT CHECKS PASSED — NO DATABASE CONNECTION");
})().catch(e=>{console.error(e);process.exit(1);});
