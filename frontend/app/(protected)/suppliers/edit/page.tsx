"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import SupplierEditClient from "./SupplierEditClient";

function SupplierEditContent() {
  const searchParams = useSearchParams();

  const id = searchParams.get("id") ?? "";

  return <SupplierEditClient id={id} />;
}

export default function SupplierEditRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">
            Loading supplier...
          </div>
        </div>
      }
    >
      <SupplierEditContent />
    </Suspense>
  );
}
