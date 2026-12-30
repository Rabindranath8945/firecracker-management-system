"use client";
import { Suspense, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { resolveScreen } from "@/libs/offline/v2/screen-contract";
import OfflineModules from "./OfflineModules";
function Routed({ path }: { path: string }) {
  const search = useSearchParams();
  const router = useRouter();
  const query = search.toString();
  const screen = useMemo(
    () => resolveScreen(path, new URLSearchParams(query)),
    [path, query],
  );
  if (!screen)
    return (
      <main className="p-5 space-y-3">
        <h1 className="text-lg font-semibold">Online connection required</h1>
        <p>This action cannot safely run from cached data.</p>
        <Button onClick={() => router.replace("/dashboard")}>
          Offline dashboard
        </Button>
      </main>
    );
  return (
    <OfflineModules
      key={JSON.stringify(screen)}
      initial={screen.view}
      initialCreate={screen.intent === "create"}
      screen={screen}
    />
  );
}
export default function OfflineRouteScreen({ path }: { path: string }) {
  return (
    <Suspense fallback={<p className="p-4">Opening cached module…</p>}>
      <Routed path={path} />
    </Suspense>
  );
}
