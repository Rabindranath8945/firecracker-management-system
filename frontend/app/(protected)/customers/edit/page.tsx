import { Suspense } from "react";

import CustomerEditClient from "./CustomerEditClient";

export default function CustomerEditRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">
            Loading customer...
          </div>
        </div>
      }
    >
      <CustomerEditClient />
    </Suspense>
  );
}
