"use client";

import { useEffect, useState } from "react";

import { Capacitor } from "@capacitor/core";

import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

import { readVerifiedOfflineDashboard } from "@/libs/offline/api/database";

import type { DashboardSummary } from "../types/dashboard.type";

interface DashboardCache {
  userId: string;
  businessId: string;
  savedAt: string;
  dashboard: DashboardSummary;
}

export function useRestoredDashboard() {
  const session = useOfflineSessionStore((state) =>
    state.mode === "offline" ? state.session : null,
  );

  const [result, setResult] = useState<{
    session: typeof session;
    dashboard: DashboardSummary;
  } | null>(null);

  useEffect(() => {
    if (!session || !Capacitor.isNativePlatform()) {
      return;
    }

    let cancelled = false;

    async function restoreDashboard() {
      try {
        const value = await readVerifiedOfflineDashboard();

        if (cancelled || !value || !session) {
          return;
        }

        const cache = JSON.parse(value) as DashboardCache;

        if (
          cache.userId !== session.user.id ||
          cache.businessId !== session.businessId ||
          !cache.dashboard
        ) {
          return;
        }

        /*
         * Do not replace the verified session snapshot
         * with an older or incomplete SQLite snapshot.
         */

        if (
          JSON.stringify(cache.dashboard) !== JSON.stringify(session.dashboard)
        ) {
          return;
        }

        setResult({
          session,
          dashboard: cache.dashboard,
        });
      } catch (error) {
        console.error("Failed to restore SQLite dashboard:", error);
      }
    }

    void restoreDashboard();

    return () => {
      cancelled = true;
    };
  }, [session]);

  const sqliteDashboard =
    result && result.session === session ? result.dashboard : null;

  return {
    dashboard: sqliteDashboard ?? session?.dashboard ?? null,

    isOffline: Boolean(session),

    source: sqliteDashboard ? ("sqlite" as const) : ("session-cache" as const),

    verifiedAt: session?.verifiedAt ?? null,
  };
}
