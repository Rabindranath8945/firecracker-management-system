"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import axios from "axios";

import dashboardService from "../services/dashboard.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import {
  getOfflineSession,
  useOfflineSessionStore,
  clearOfflineSession,
} from "@/features/auth/store/offline-session.store";

import { DASHBOARD_DATA_CHANGED } from "../dashboard-refresh";

import type { DashboardSummary } from "../types/dashboard.type";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

type Snapshot = {
  scope: string;
  data: DashboardSummary;
  updatedAt: number;
};

type Flight = {
  scope: string;
  again: boolean;
  promise: Promise<void>;
};

/* -------------------------------------------------------------------------- */
/* Dashboard Hook                                                             */
/* -------------------------------------------------------------------------- */

export function useDashboard() {
  const pathname = usePathname();

  const userId = useAuthStore((state) => state.user?.id);

  const businessId = useAuthStore((state) => state.user?.currentBusiness);

  const authorized = useAuthStore(
    (state) => state.isAuthenticated && state.user?.isActive === true,
  );

  const scope = JSON.stringify([userId, businessId, authorized]);

  /* ------------------------------------------------------------------------ */
  /* State                                                                    */
  /* ------------------------------------------------------------------------ */

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  const [loading, setLoading] = useState(true);

  const [refreshing, setRefreshing] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const [isOffline, setIsOffline] = useState(false);

  const flight = useRef<Flight | null>(null);

  const generation = useRef(0);

  /* ------------------------------------------------------------------------ */
  /* Refresh Dashboard                                                        */
  /* ------------------------------------------------------------------------ */

  const refresh = useCallback(
    (again = false): Promise<void> => {
      if (!authorized || !userId || !businessId) {
        return Promise.resolve();
      }

      /* Prevent concurrent duplicate requests */

      if (flight.current?.scope === scope) {
        if (again) {
          flight.current.again = true;
        }

        return flight.current.promise;
      }

      const epoch = ++generation.current;

      /* Verify request still belongs to current workspace */

      const current = (): boolean => {
        const auth = useAuthStore.getState();

        return (
          generation.current === epoch &&
          auth.isAuthenticated &&
          auth.user?.isActive === true &&
          auth.user.id === userId &&
          auth.user.currentBusiness === businessId
        );
      };

      const task: Flight = {
        scope,
        again: false,
        promise: Promise.resolve(),
      };

      flight.current = task;

      setRefreshing(true);

      task.promise = (async () => {
        do {
          task.again = false;

          if (!current()) {
            break;
          }

          setError(null);

          try {
            /* -------------------------------------------------------------- */
            /* Online Dashboard                                               */
            /* -------------------------------------------------------------- */

            if (!navigator.onLine) {
              throw new Error("Network unavailable.");
            }

            const data = await dashboardService.getDashboard(current);

            if (!current()) {
              break;
            }

            setSnapshot({
              scope,
              data,
              updatedAt: Date.now(),
            });

            setIsOffline(false);
          } catch (err) {
            if (!current()) {
              break;
            }

            const status = axios.isAxiosError(err)
              ? err.response?.status
              : undefined;

            /* -------------------------------------------------------------- */
            /* Authentication Failure                                         */
            /* -------------------------------------------------------------- */

            if (status === 401 || status === 403) {
              setSnapshot(null);

              clearOfflineSession();

              setError("Your business access could not be verified.");

              break;
            }

            /* -------------------------------------------------------------- */
            /* Temporary Connection Failure                                   */
            /* -------------------------------------------------------------- */

            const temporary =
              !navigator.onLine ||
              (axios.isAxiosError(err) &&
                (!err.response || err.response.status >= 500));

            /* -------------------------------------------------------------- */
            /* Restore Verified Offline Dashboard                             */
            /* -------------------------------------------------------------- */

            if (temporary) {
              const session = await getOfflineSession();

              if (!current()) {
                break;
              }

              if (
                session &&
                session.user.id === userId &&
                session.businessId === businessId
              ) {
                setSnapshot((previous) =>
                  previous?.scope === scope &&
                  previous.updatedAt > session.verifiedAt
                    ? previous
                    : {
                        scope,
                        data: session.dashboard,
                        updatedAt: session.verifiedAt,
                      },
                );

                setIsOffline(true);

                if (!navigator.onLine) {
                  useOfflineSessionStore.getState().setOffline(session);
                }
              }
            }

            setError(
              "Refresh failed. Showing the last available verified data, if any.",
            );
          }
        } while (task.again && current());
      })().finally(() => {
        /* Release current request */

        if (flight.current === task) {
          flight.current = null;
        }

        /* Prevent stale requests from changing loading state */

        if (generation.current === epoch) {
          setLoading(false);
          setRefreshing(false);
        }
      });

      return task.promise;
    },
    [scope, userId, businessId, authorized],
  );

  /* ------------------------------------------------------------------------ */
  /* Reset Dashboard When Workspace Changes                                   */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    generation.current += 1;

    flight.current = null;

    setSnapshot(null);
    setLoading(true);
    setRefreshing(false);
    setError(null);
    setIsOffline(false);

    return () => {
      generation.current += 1;

      flight.current = null;
    };
  }, [scope]);

  /* ------------------------------------------------------------------------ */
  /* Initial Load and Dashboard Navigation                                    */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    if (!authorized || !userId || !businessId) {
      setLoading(false);

      return;
    }

    const onDashboard = pathname?.replace(/\/$/, "") === "/dashboard";

    if (snapshot?.scope !== scope || onDashboard) {
      void refresh(true);
    }

    // Snapshot changes must not trigger another API request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, refresh, scope, userId, businessId, authorized]);

  /* ------------------------------------------------------------------------ */
  /* Automatic Refresh Events                                                 */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onDashboard = (): boolean =>
      pathname?.replace(/\/$/, "") === "/dashboard";

    const schedule = () => {
      if (!authorized || !onDashboard()) {
        return;
      }

      clearTimeout(timer);

      timer = setTimeout(() => {
        void refresh(true);
      }, 250);
    };

    const visible = () => {
      if (document.visibilityState === "visible") {
        schedule();
      }
    };

    window.addEventListener(DASHBOARD_DATA_CHANGED, schedule);

    window.addEventListener("online", schedule);

    document.addEventListener("visibilitychange", visible);

    return () => {
      clearTimeout(timer);

      window.removeEventListener(DASHBOARD_DATA_CHANGED, schedule);

      window.removeEventListener("online", schedule);

      document.removeEventListener("visibilitychange", visible);
    };
  }, [pathname, refresh, authorized]);

  /* ------------------------------------------------------------------------ */
  /* Manual Refresh                                                           */
  /* ------------------------------------------------------------------------ */

  const manualRefresh = useCallback(() => refresh(true), [refresh]);

  /* ------------------------------------------------------------------------ */
  /* Verified Workspace Snapshot                                              */
  /* ------------------------------------------------------------------------ */

  const verified = authorized && snapshot?.scope === scope ? snapshot : null;

  /* ------------------------------------------------------------------------ */
  /* Return                                                                   */
  /* ------------------------------------------------------------------------ */

  return {
    dashboard: verified?.data ?? null,

    loading: authorized && loading && !verified,

    refreshing: authorized && refreshing,

    error,

    isOffline,

    updatedAt: verified?.updatedAt ?? null,

    refresh: manualRefresh,
  };
}
