import type { Entity, JsonObject } from "./protocol";
export type SnapshotSummary = {
  active: number;
  excluded: number;
  amountMinor: number | null;
  missingAmounts: number;
};
// Server-calculated totals only. Do not estimate profit, GST or financial balance.
export function summarize(entity: Entity, rows: JsonObject[]): SnapshotSummary {
  const key =
    entity === "SALE" || entity === "PURCHASE"
      ? "grandTotal"
      : entity === "EXPENSE" ||
          entity === "CUSTOMER_PAYMENT" ||
          entity === "SUPPLIER_PAYMENT"
        ? "amount"
        : null;
  let active = 0,
    excluded = 0,
    amountMinor = key ? 0 : null,
    missingAmounts = 0;
  for (const f of rows) {
    if (f.isActive === false) {
      excluded++;
      continue;
    }
    active++;
    if (!key) continue;
    const a = f[key];
    if (
      typeof a !== "number" ||
      !Number.isFinite(a) ||
      a < 0 ||
      !Number.isSafeInteger(Math.round(a * 100)) ||
      Math.abs(a * 100 - Math.round(a * 100)) > 0.000001
    ) {
      missingAmounts++;
      continue;
    }
    const next = (amountMinor ?? 0) + Math.round(a * 100);
    if (!Number.isSafeInteger(next))
      throw new Error("Amount exceeds safe total.");
    amountMinor = next;
  }
  return {
    active,
    excluded,
    amountMinor: missingAmounts ? null : amountMinor,
    missingAmounts,
  };
}

// Cash tender belongs to the sale itself, not the later customer-payment ledger.
// Missing or inconsistent cash fields are not equivalent to a zero receipt.
export function cashSaleSummary(rows:JsonObject[]):SnapshotSummary {
 let active=0,excluded=0,total=0,missingAmounts=0;
 for(const row of rows){
  if(row.isActive===false){excluded++;continue;}
  active++;
  const payment=row.payment;
  if(!payment||typeof payment!=="object"||Array.isArray(payment)){missingAmounts++;continue;}
  const p=payment as JsonObject,method=p.method,cash=p.cash,grand=row.grandTotal;
  if(!["CASH","MIXED","UPI","CARD","BANK","CREDIT"].includes(String(method))){missingAmounts++;continue;}
  const mixed=method==="CASH"||method==="MIXED";
  if(cash===undefined&&!mixed)continue;
  if(typeof cash!=="number"||!Number.isFinite(cash)||cash<0||!Number.isSafeInteger(Math.round(cash*100))||Math.abs(cash*100-Math.round(cash*100))>0.000001||(!mixed&&cash!==0)||(method==="CASH"&&cash===0&&row.paidAmount!==0)||(typeof grand==="number"&&cash>grand+0.000001)){missingAmounts++;continue;}
  total+=Math.round(cash*100);
  if(!Number.isSafeInteger(total))throw new Error("Cash total exceeds safe range.");
 }
 return {active,excluded,amountMinor:missingAmounts?null:total,missingAmounts};
}
