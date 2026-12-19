"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { WifiOff } from "lucide-react";

import AppShell from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";

import KPIGrid from "@/features/dashboard/components/KPIGrid";
import SalesChart from "@/features/dashboard/components/SalesChart";
import ExecutiveHero from "@/features/dashboard/components/ExecutiveHero";

import OfflineInitializer from "@/libs/offline/store/OfflineInitializer";

import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

import { useRestoredDashboard } from "@/features/dashboard/hooks/useRestoredDashboard";

/* -------------------------------------------------------------------------- */
/* PROTECTED LAYOUT                                                           */
/* -------------------------------------------------------------------------- */

export default function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();

  const mode = useOfflineSessionStore((state) => state.mode);

  const session = useOfflineSessionStore((state) => state.session);

  const { dashboard, verifiedAt } = useRestoredDashboard();

  /* ------------------------------------------------------------------------ */
  /* WORKSPACE GUARD                                                          */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    if (mode === "unverified" || (mode === "offline" && !session)) {
      router.replace("/");
    }
  }, [mode, session, router]);

  /* ------------------------------------------------------------------------ */
  /* UNVERIFIED SESSION                                                       */
  /* ------------------------------------------------------------------------ */

  if (mode === "unverified") {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* OFFLINE DASHBOARD                                                        */
  /* ------------------------------------------------------------------------ */

  if (mode === "offline") {
    if (!session || !dashboard) {
      return null;
    }

    return (
      <main className="min-h-screen bg-slate-50 p-4">
        <div className="mx-auto max-w-5xl space-y-5">
          {/* Offline Status */}

          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-center gap-2 font-semibold text-amber-700">
              <WifiOff className="h-5 w-5" />
              Offline Mode
            </div>

            <p className="mt-2 text-sm text-amber-700">
              Showing your last verified business data.
            </p>

            {verifiedAt != null && (
              <p className="mt-1 text-xs text-amber-600">
                Last updated: {new Date(verifiedAt).toLocaleString()}
              </p>
            )}
          </div>

          {/* Business Overview */}

          <ExecutiveHero dashboard={dashboard} />

          {/* Key Performance Indicators */}

          <KPIGrid dashboard={dashboard} />

          {/* Sales Chart */}

          <SalesChart dashboard={dashboard} />

          {/* Reconnect */}

          <Button
            className="w-full"
            onClick={() => window.location.replace("/")}
          >
            Reconnect
          </Button>
        </div>
      </main>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* ONLINE WORKSPACE                                                         */
  /* ------------------------------------------------------------------------ */

  if (mode !== "online") {
    return null;
  }

  return (
    <OfflineInitializer>
      <AppShell>{children}</AppShell>
    </OfflineInitializer>
  );
}
