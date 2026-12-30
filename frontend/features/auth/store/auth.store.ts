import { create } from "zustand";

import type { AuthState, User } from "../types/auth.types";

import { clearOfflineSession } from "./offline-session.store";

/* -------------------------------------------------------------------------- */
/* Storage Keys                                                                */
/* -------------------------------------------------------------------------- */

const STORAGE_KEYS = {
  ACCESS_TOKEN: "accessToken",
  REFRESH_TOKEN: "refreshToken",
  USER: "onehub-user",
} as const;

/* -------------------------------------------------------------------------- */
/* Store Interface                                                             */
/* -------------------------------------------------------------------------- */

interface AuthStore extends AuthState {
  setUser: (user: User | null) => void;

  setAccessToken: (token: string | null) => void;

  setRefreshToken: (token: string | null) => void;

  setLoading: (loading: boolean) => void;

  initialize: () => void;

  logout: () => void;
}

/* -------------------------------------------------------------------------- */
/* Authentication Store                                                        */
/* -------------------------------------------------------------------------- */

export const useAuthStore = create<AuthStore>((set) => ({
  user: null,

  accessToken: null,

  refreshToken: null,

  isAuthenticated: false,

  isLoading: false,

  /* ------------------------------------------------------------------------ */
  /* Set User                                                                 */
  /* ------------------------------------------------------------------------ */

  setUser: (user) => {
    if (typeof window !== "undefined") {
      if (user) {
        /* Detect account changes */

        const storedUser = localStorage.getItem(STORAGE_KEYS.USER);

        if (storedUser) {
          try {
            const previousUser = JSON.parse(storedUser) as User;

            if (
              previousUser.id !== user.id ||
              previousUser.currentBusiness !== user.currentBusiness
            ) {
              clearOfflineSession();

              localStorage.removeItem("erp_dashboard_cache");
            }
          } catch {
            clearOfflineSession();
          }
        }

        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      } else {
        localStorage.removeItem(STORAGE_KEYS.USER);
      }
    }

    set((state) => ({
      user,

      isAuthenticated: Boolean(
        user?.isActive && (state.accessToken || state.refreshToken),
      ),
    }));
  },

  /* ------------------------------------------------------------------------ */
  /* Set Access Token                                                         */
  /* ------------------------------------------------------------------------ */

  setAccessToken: (accessToken) => {
    if (typeof window !== "undefined") {
      if (accessToken) {
        localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, accessToken);
      } else {
        localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
      }
    }

    set((state) => ({
      accessToken,

      isAuthenticated: Boolean(
        state.user?.isActive && (accessToken || state.refreshToken),
      ),
    }));
  },

  /* ------------------------------------------------------------------------ */
  /* Set Refresh Token                                                        */
  /* ------------------------------------------------------------------------ */

  setRefreshToken: (refreshToken) => {
    if (typeof window !== "undefined") {
      if (refreshToken) {
        localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
      } else {
        localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
      }
    }

    set((state) => ({
      refreshToken,

      isAuthenticated: Boolean(
        state.user?.isActive && (state.accessToken || refreshToken),
      ),
    }));
  },

  /* ------------------------------------------------------------------------ */
  /* Set Loading                                                              */
  /* ------------------------------------------------------------------------ */

  setLoading: (isLoading) => {
    set({
      isLoading,
    });
  },

  /* ------------------------------------------------------------------------ */
  /* Initialize Authentication                                                */
  /* ------------------------------------------------------------------------ */

  initialize: () => {
    if (typeof window === "undefined") return;

    const accessToken = localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);

    const refreshToken = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);

    /*
     * Restore credentials first.
     *
     * The bootstrap hook verifies the online session
     * or validates the saved offline session before
     * setting the authenticated user.
     */

    set({
      user: null,

      accessToken,

      refreshToken,

      isAuthenticated: false,

      isLoading: true,
    });
  },

  /* ------------------------------------------------------------------------ */
  /* Logout                                                                   */
  /* ------------------------------------------------------------------------ */

  logout: () => {
    if (typeof window !== "undefined") {
      /* Remove authentication */

      localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);

      localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);

      localStorage.removeItem(STORAGE_KEYS.USER);

      /* Remove cached workspace */

      clearOfflineSession();

      localStorage.removeItem("erp_dashboard_cache");

      localStorage.removeItem("onboarding-completed");

      /* Clear temporary setup data */

      sessionStorage.removeItem("auth-flow");

      sessionStorage.removeItem("business-info");

      sessionStorage.removeItem("business-type");
    }

    set({
      user: null,

      accessToken: null,

      refreshToken: null,

      isAuthenticated: false,

      isLoading: false,
    });
  },
}));
