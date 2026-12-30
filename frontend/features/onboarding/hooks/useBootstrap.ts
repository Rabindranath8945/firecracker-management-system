"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import {
  getOfflineSession,
  useOfflineSessionStore,
  clearOfflineSession,
} from "@/features/auth/store/offline-session.store";
import authService from "@/features/auth/services/auth.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import BootstrapService from "@/features/auth/services/bootstrap.service";

type BootstrapStatus = "loading" | "offline" | "error";

export function useBootstrap() {
  const router = useRouter();

  const [status, setStatus] = useState<BootstrapStatus>("loading");

  const [message, setMessage] = useState("");

  const [attempt, setAttempt] = useState(0);

  /* ---------------------------------------------------------------------- */
  /* Bootstrap Application                                                  */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    let mounted = true;

    const restoreOfflineWorkspace = async () => {
      const session = await getOfflineSession();

      if (!session || !mounted) {
        return false;
      }

      useAuthStore.getState().setUser(session.user);

      useOfflineSessionStore.getState().setOffline(session);

      router.replace("/dashboard");

      return true;
    };

    const bootstrap = async () => {
      setStatus("loading");
      setMessage("");

      const store = useAuthStore.getState();
      store.initialize();
      useOfflineSessionStore.getState().reset();

      try {
        const accessToken = localStorage.getItem("accessToken");

        const refreshToken = localStorage.getItem("refreshToken");

        /* No authentication */

        if (!accessToken && !refreshToken) {
          store.logout();

          router.replace("/login");
          return;
        }

        /* No Internet */

        if (!navigator.onLine) {
          const restored = await restoreOfflineWorkspace();

          if (restored) return;

          setStatus("offline");

          setMessage("Connect to the internet to verify your business.");

          return;
        }

        /* Verify authenticated user */

        const user = await authService.me();

        if (!mounted) return;

        store.setUser(user);

        /* Initialize workspace */

        const result = await BootstrapService.initialize(user);

        if (!mounted) return;

        switch (result.type) {
          case "ONBOARDING": {
            const flow = sessionStorage.getItem("auth-flow");

            router.replace(
              flow === "join"
                ? "/join-business/search"
                : "/onboarding?step=business",
            );

            return;
          }

          case "SELECT_BUSINESS":
            router.replace("/business/select");
            return;

          case "DASHBOARD":
            useOfflineSessionStore.getState().setOnline();

            router.replace("/dashboard");
            return;
        }
      } catch (error) {
        if (!mounted) return;

        console.error("Bootstrap failed:", error);

        const responseStatus = axios.isAxiosError(error)
          ? error.response?.status
          : undefined;

        /* Confirmed invalid authentication */

        if (responseStatus === 401) {
          store.logout();

          router.replace("/login");

          return;
        }

        const isTemporaryFailure =
          axios.isAxiosError(error) &&
          (!error.response || error.response.status >= 500);

        if (isTemporaryFailure) {
          const restored = await restoreOfflineWorkspace();

          if (restored) return;
        }

        /* Temporary connectivity failure */

        if (!navigator.onLine) {
          setStatus("offline");

          setMessage(
            "Internet connection is unavailable. Your login has been preserved.",
          );

          return;
        }

        if (responseStatus === 403) {
          clearOfflineSession();

          setStatus("error");

          setMessage("Your workspace access was denied.");

          return;
        }

        /* Server timeout or other temporary error */

        setStatus("error");

        setMessage("Unable to connect to the server. Please try again.");
      } finally {
        if (mounted) store.setLoading(false);
      }
    };

    /* Cancel the initial effect timer during Strict Mode replay */

    const timer = window.setTimeout(() => {
      void bootstrap();
    }, 0);

    return () => {
      mounted = false;

      window.clearTimeout(timer);
    };
  }, [router, attempt]);

  /* ---------------------------------------------------------------------- */
  /* Retry                                                                  */
  /* ---------------------------------------------------------------------- */

  const retry = () => {
    setAttempt((previous) => previous + 1);
  };

  return {
    status,
    message,
    retry,
  };
}
