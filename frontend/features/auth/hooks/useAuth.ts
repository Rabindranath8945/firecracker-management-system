"use client";

import { useRouter } from "next/navigation";

import authService from "../services/auth.service";
import { useAuthStore } from "../store/auth.store";

export function useAuth() {
  const router = useRouter();

  const store = useAuthStore();

  /* -------------------------------------------------------------------------- */
  /*                             Google Login                                   */
  /* -------------------------------------------------------------------------- */

  const loginWithGoogle = async (credential: string) => {
    try {
      store.setLoading(true);

      const result = await authService.googleLogin(credential);

      store.setUser(result.user);

      store.setAccessToken(result.accessToken);

      store.setRefreshToken(result.refreshToken);

      /* Let the splash bootstrap handle workspace initialization */

      router.replace("/");
    } catch (error) {
      console.error("Google login failed:", error);

      throw error;
    } finally {
      store.setLoading(false);
    }
  };

  /* -------------------------------------------------------------------------- */
  /*                                 Logout                                     */
  /* -------------------------------------------------------------------------- */

  const logout = async () => {
    try {
      await authService.logout();
    } finally {
      store.logout();

      router.replace("/login");
    }
  };

  return {
    loginWithGoogle,
    logout,
  };
}
