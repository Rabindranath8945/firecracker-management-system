"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import authService from "@/features/auth/services/auth.service";
import businessService from "@/features/business/services/business.service";
import DashboardRefresh from "@/features/dashboard/components/DashboardRefresh";
import { useRouter, usePathname } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { WifiOff } from "lucide-react";

import OfflineShell from "@/components/layout/OfflineShell";
import AppShell from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";

import KPIGrid from "@/features/dashboard/components/KPIGrid";
import SalesChart from "@/features/dashboard/components/SalesChart";
import ExecutiveHero from "@/features/dashboard/components/ExecutiveHero";

import OfflineRouteScreen from "@/features/sync/pages/OfflineRouteScreen";
import { sameVerifiedIdentity } from "@/libs/offline/v2/screen-contract";
import { AutoSnapshotRefresh } from "@/features/sync/pages/AutoSnapshotRefresh";
import OfflineWorkspace from "@/features/sync/pages/OfflineWorkspace";
import {
  getOfflineSession,
  clearOfflineSession,
} from "@/features/auth/store/offline-session.store";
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
  const pathname = usePathname();
  const [native, setNative] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  useEffect(() => {
    const update = () => setDisconnected(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => setNative(Capacitor.isNativePlatform()), []);
  const user = useAuthStore((s) => s.user);
  const authenticated = useAuthStore((s) => s.isAuthenticated);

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

  useEffect(() => {
    let active = true;
    async function check() {
      if (mode === "offline" || (mode === "online" && !navigator.onLine)) {
        const verified = await getOfflineSession();
        if (!active) return;
        if (
          !verified ||
          !sameVerifiedIdentity(
            useAuthStore.getState().user,
            verified.user,
            verified.businessId,
          )
        ) {
          useOfflineSessionStore.getState().reset();
          return;
        }
        if (mode === "online")
          useOfflineSessionStore.getState().setOffline(verified);
      }
    }
    const timer = window.setInterval(() => void check(), 15000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("offline", check);
    void check();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mode]);

  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const reconnectFlight = useRef<Promise<void> | null>(null);
  const currentRoute = useRef(pathname);
  useEffect(() => {
    currentRoute.current = pathname;
  }, [pathname]);

  // Re-verify in place, only from the dashboard; never reload or interrupt an offline form.
  const reconnect = useCallback((): Promise<void> => {
    if (reconnectFlight.current) return reconnectFlight.current;
    if (!navigator.onLine) {
      setReconnectError(
        "No network connection. Last verified data remains available.",
      );
      return Promise.resolve();
    }
    const cached = useOfflineSessionStore.getState().session;
    const auth = useAuthStore.getState();
    if (
      !cached ||
      !auth.isAuthenticated ||
      !sameVerifiedIdentity(auth.user, cached.user, cached.businessId)
    )
      return Promise.resolve();
    if (currentRoute.current?.replace(/\/$/, "") !== "/dashboard") {
      setReconnectError("Open the dashboard to reconnect safely.");
      return Promise.resolve();
    }
    const stillCurrent = () => {
      const state = useOfflineSessionStore.getState();
      const current = useAuthStore.getState();
      return (
        state.mode === "offline" &&
        state.session === cached &&
        current.isAuthenticated &&
        sameVerifiedIdentity(current.user, cached.user, cached.businessId) &&
        currentRoute.current?.replace(/\/$/, "") === "/dashboard"
      );
    };
    setReconnecting(true);
    setReconnectError(null);
    const task = (async () => {
      try {
        const verified = await authService.me();
        if (!stillCurrent()) return;
        if (!sameVerifiedIdentity(verified, cached.user, cached.businessId)) {
          clearOfflineSession();
          router.replace("/");
          return;
        }
        const business = await businessService.getCurrent();
        if (!stillCurrent()) return;
        if (
          !business ||
          business.id !== cached.businessId ||
          business.status !== "ACTIVE" ||
          !business.isActive ||
          business.businessId !== cached.dashboard.business.businessId
        ) {
          clearOfflineSession();
          router.replace("/");
          return;
        }
        useAuthStore.getState().setUser(verified);
        useOfflineSessionStore.getState().setOnline();
        // AppShell mounts and fetches a new dashboard and verified snapshot.
      } catch (err) {
        if (!stillCurrent()) return;
        const status = axios.isAxiosError(err)
          ? err.response?.status
          : undefined;
        if (status === 401 || status === 403) {
          clearOfflineSession();
          router.replace("/");
        } else {
          setReconnectError(
            "Server not reachable. Try Refresh again; your offline data is retained.",
          );
        }
      } finally {
        setReconnecting(false);
        reconnectFlight.current = null;
      }
    })();
    reconnectFlight.current = task;
    return task;
  }, [router]);

  useEffect(() => {
    if (mode !== "offline" || pathname?.replace(/\/$/, "") !== "/dashboard")
      return;
    const online = () => {
      if (navigator.onLine) void reconnect();
    };
    window.addEventListener("online", online);
    const visible = () => {
      if (document.visibilityState === "visible") online();
    };
    document.addEventListener("visibilitychange", visible);
    // Return to the dashboard after an offline form if network already returned.
    online();
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [mode, pathname, reconnect]);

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
    if (
      !session ||
      !dashboard ||
      !authenticated ||
      !sameVerifiedIdentity(user, session.user, session.businessId)
    ) {
      return (
        <main className="p-5">
          <p>Offline workspace not verified.</p>
          <Button
            onClick={() => {
              useOfflineSessionStore.getState().reset();
              router.replace("/");
            }}
          >
            Verify again
          </Button>
        </main>
      );
    }

    const taxonomyAllowed =
      native &&
      user?.role === "OWNER" &&
      user.isActive &&
      !user.appLockEnabled &&
      session.user.id === user.id &&
      session.user.role === "OWNER" &&
      session.businessId === user.currentBusiness;
    const taxonomyRoutes = [
      "/categories",
      "/categories/new",
      "/categories/edit",
      "/categories/sub-category/new",
      "/categories/sub-category/edit",
    ];
    if (
      taxonomyAllowed &&
      taxonomyRoutes.includes((pathname ?? "").replace(/\/$/, ""))
    ) {
      return (
        <OfflineShell dashboard={dashboard}>
          <div
            className="min-h-screen bg-background"
            key={JSON.stringify([session.user.id, session.businessId])}
          >
            <div className="space-y-2 border-b bg-amber-50 p-3 text-amber-900">
              <p className="text-sm font-medium">
                Offline · last downloaded records · changes are drafts only
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() => router.push("/dashboard")}
                >
                  Offline dashboard / queue
                </Button>
                <Button
                  variant="outline"
                  onClick={() => router.push("/categories")}
                >
                  Categories
                </Button>
              </div>
            </div>
            {children}
          </div>
        </OfflineShell>
      );
    }
    const route = (pathname ?? "").replace(/\/$/, "");
    if (taxonomyAllowed && route === "/settings/offline")
      return (
        <OfflineShell dashboard={dashboard}>
          <main className="p-4 space-y-3">
            <Button onClick={() => router.push("/dashboard")}>Dashboard</Button>
            <OfflineWorkspace />
          </main>
        </OfflineShell>
      );
    if (taxonomyAllowed && route !== "/dashboard" && route !== "/more") {
      return (
        <OfflineShell dashboard={dashboard}>
          <div
            key={JSON.stringify([session.user.id, session.businessId, route])}
          >
            <div className="border-b bg-amber-50 p-3 text-sm font-medium text-amber-900">
              Offline · server records and unconfirmed drafts are separate
            </div>
            <OfflineRouteScreen path={route} />
          </div>
        </OfflineShell>
      );
    }
    return (
      <OfflineShell dashboard={dashboard}>
        <main className="min-h-screen bg-slate-50 p-4">
          <DashboardRefresh
            refresh={reconnect}
            busy={reconnecting}
            updatedAt={verifiedAt}
            error={reconnectError}
            offline
          >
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

              {taxonomyAllowed && (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => router.push("/categories")}
                >
                  Categories &amp; Subcategories
                </Button>
              )}
              {taxonomyAllowed && (
                <section className="space-y-2 rounded-xl border bg-card p-3">
                  <h2 className="font-semibold">Offline modules</h2>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(
                      [
                        ["Accounts", "/accounts"],
                        ["Customers", "/customers"],
                        ["Expenses", "/expenses"],
                        ["Payments", "/payments"],
                        ["Products", "/products"],
                        ["Purchases", "/purchases"],
                        ["Reports", "/reports"],
                        ["Sales", "/sales"],
                        ["Settings", "/settings"],
                        ["Stock", "/stock"],
                        ["Suppliers", "/suppliers"],
                      ] as const
                    ).map(([name, path]) => (
                      <Button
                        key={path}
                        variant="outline"
                        onClick={() => router.push(path)}
                      >
                        {name}
                      </Button>
                    ))}
                  </div>
                </section>
              )}
              {taxonomyAllowed && <OfflineWorkspace />}

              {/* Reconnect */}

              <Button
                className="w-full"
                disabled={reconnecting}
                onClick={() => void reconnect()}
              >
                {reconnecting ? "Reconnecting…" : "Reconnect"}
              </Button>
            </div>
          </DashboardRefresh>
        </main>
      </OfflineShell>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* ONLINE WORKSPACE                                                         */
  /* ------------------------------------------------------------------------ */

  if (mode === "online" && (!authenticated || !user?.isActive))
    return (
      <main className="p-5">
        <Button onClick={() => router.replace("/")}>Verify workspace</Button>
      </main>
    );
  if (mode === "online" && disconnected)
    return (
      <main className="p-5 text-sm">
        Verifying offline access. Please wait; no online forms are available.
      </main>
    );
  if (mode !== "online") {
    return null;
  }

  return (
    <OfflineInitializer>
      <AppShell>
        <AutoSnapshotRefresh />
        {process.env.NEXT_PUBLIC_ONEHUB_INTERNAL_APK === "true" && (
          <p
            role="status"
            className="mx-3 my-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"
          >
            Internal APK preview · offline uploads disabled
          </p>
        )}
        {children}
      </AppShell>
    </OfflineInitializer>
  );
}
