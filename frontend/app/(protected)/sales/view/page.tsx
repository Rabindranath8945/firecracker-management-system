"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import SalesDetailsPage from "@/features/sales/pages/SaleDetailsPage";

function SalesViewContent() {
  const searchParams = useSearchParams();

  const saleId = searchParams.get("id") ?? "";

  return <SalesDetailsPage saleId={saleId} />;
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">Loading sale...</div>
        </div>
      }
    >
      <SalesViewContent />
    </Suspense>
  );
}
