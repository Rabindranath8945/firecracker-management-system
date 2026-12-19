"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import axios from "axios";

import dashboardService from "../services/dashboard.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import {
  getOfflineSession,
  useOfflineSessionStore,
  clearOfflineSession,
} from "@/features/auth/store/offline-session.store";

import type { DashboardSummary } from "../types/dashboard.type";

/* -------------------------------------------------------------------------- */
/* Dashboard Hook                                                              */
/* -------------------------------------------------------------------------- */

export function useDashboard() {
  const userId = useAuthStore((state) => state.user?.id);

  const businessId = useAuthStore((state) => state.user?.currentBusiness);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  const [isOffline, setIsOffline] = useState(false);

  const requestIdRef = useRef(0);

  /* ------------------------------------------------------------------------ */
  /* Load Dashboard                                                           */
  /* ------------------------------------------------------------------------ */

  const loadDashboard = useCallback(
    async (showLoading = true) => {
      const requestId = ++requestIdRef.current;

      const isCurrentRequest = () => {
        const currentUser = useAuthStore.getState().user;

        return (
          requestIdRef.current === requestId &&
          currentUser?.id === userId &&
          currentUser?.currentBusiness === businessId
        );
      };

      /* -------------------------------------------------------------------- */
      /* Restore Verified Offline Dashboard                                  */
      /* -------------------------------------------------------------------- */

      const restoreOfflineDashboard = async () => {
        const session = await getOfflineSession();

        if (
          !session ||
          !isCurrentRequest() ||
          session.user.id !== userId ||
          session.businessId !== businessId
        ) {
          return false;
        }

        setDashboard(session.dashboard);

        setIsOffline(true);

        setError(null);

        useOfflineSessionStore.getState().setOffline(session);

        return true;
      };

      try {
        if (showLoading) {
          setLoading(true);
        }

        setError(null);

        /* Verify workspace */

        if (!userId || !businessId) {
          setDashboard(null);

          setError("No authorized business selected.");

          return;
        }

        /* Offline Mode */

        if (!navigator.onLine) {
          const restored = await restoreOfflineDashboard();

          if (!isCurrentRequest()) return;

          if (!restored) {
            setDashboard(null);

            setIsOffline(true);

            setError("No verified offline dashboard is available.");

            useOfflineSessionStore.getState().reset();
          }

          return;
        }

        /* Online Mode */

        const data = await dashboardService.getDashboard();

        if (!isCurrentRequest()) return;

        setDashboard(data);

        setIsOffline(false);

        setError(null);
      } catch (error) {
        if (!isCurrentRequest()) return;

        console.error("Dashboard request failed:", error);

        const responseStatus = axios.isAxiosError(error)
          ? error.response?.status
          : undefined;

        /* Authentication or authorization failure */

        if (responseStatus === 401 || responseStatus === 403) {
          setDashboard(null);

          clearOfflineSession();

          setError("Your business access could not be verified.");

          return;
        }

        /* Temporary network or server failure */

        const isTemporaryFailure =
          !navigator.onLine ||
          (axios.isAxiosError(error) &&
            (!error.response || error.response.status >= 500));

        if (isTemporaryFailure) {
          const restored = await restoreOfflineDashboard();

          if (restored) return;
        }

        if (!isCurrentRequest()) return;

        setDashboard(null);

        setIsOffline(isTemporaryFailure);

        setError("Dashboard is currently unavailable.");
      } finally {
        if (isCurrentRequest()) {
          setLoading(false);
        }
      }
    },
    [userId, businessId],
  );

  /* ------------------------------------------------------------------------ */
  /* Initial Load                                                             */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    setDashboard(null);

    const timer = window.setTimeout(() => {
      void loadDashboard(true);
    }, 0);

    return () => {
      window.clearTimeout(timer);

      requestIdRef.current += 1;
    };
  }, [loadDashboard]);

  /* ------------------------------------------------------------------------ */
  /* Network Events                                                           */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    const handleOffline = () => {
      void loadDashboard(false);
    };

    const handleOnline = () => {
      void loadDashboard(false);
    };

    window.addEventListener("offline", handleOffline);

    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener("offline", handleOffline);

      window.removeEventListener("online", handleOnline);
    };
  }, [loadDashboard]);

  /* ------------------------------------------------------------------------ */
  /* Refresh                                                                  */
  /* ------------------------------------------------------------------------ */

  const refresh = useCallback(() => loadDashboard(false), [loadDashboard]);

  /* ------------------------------------------------------------------------ */
  /* Return                                                                   */
  /* ------------------------------------------------------------------------ */

  return {
    dashboard,

    loading,

    error,

    isOffline,

    refresh,
  };
}
