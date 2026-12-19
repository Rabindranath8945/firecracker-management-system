import { Suspense } from "react";

import PurchaseDetailsPage from "./PurchaseDetailsPage";

export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-[50vh] items-center justify-center">
          Loading purchase...
        </main>
      }
    >
      <PurchaseDetailsPage />
    </Suspense>
  );
}
