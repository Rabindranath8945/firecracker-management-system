"use client";

import { Suspense } from "react";

import ProductDetailsPage from "@/features/products/pages/ProductDetailsPage";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">
            Loading product...
          </div>
        </div>
      }
    >
      <ProductDetailsPage />
    </Suspense>
  );
}
