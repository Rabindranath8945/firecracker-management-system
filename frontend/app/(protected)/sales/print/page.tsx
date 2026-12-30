"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAuthStore } from "@/features/auth/store/auth.store";
import SalePrintPage from "./SalePrintPage";

function InvoiceRoute() {
  const params = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const id = (params.get("id") ?? "").toLowerCase();
  return (
    <SalePrintPage
      key={JSON.stringify([id, user?.id, user?.currentBusiness])}
      saleId={params.getAll("id").length === 1 ? id : ""}
    />
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="p-6">Preparing invoice…</div>}>
      <InvoiceRoute />
    </Suspense>
  );
}
