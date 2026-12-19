"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import SupplierDetailsPage from "@/features/suppliers/pages/SupplierDetailsPage";

function SupplierDetailsContent() {
  const searchParams = useSearchParams();

  const supplierId = searchParams.get("id") ?? "";

  return <SupplierDetailsPage supplierId={supplierId} />;
}

export default function SupplierDetailsRoute() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-[50vh] items-center justify-center">
          Loading supplier...
        </main>
      }
    >
      <SupplierDetailsContent />
    </Suspense>
  );
}
