import { Suspense } from "react";

import SubCategoryEditClient from "./SubCategoryEditClient";

export default function SubCategoryEditRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">
            Loading sub-category...
          </div>
        </div>
      }
    >
      <SubCategoryEditClient />
    </Suspense>
  );
}
