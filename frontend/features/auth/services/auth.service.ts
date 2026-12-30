import { refreshAccessToken } from "@/lib/api";
import { useAuthStore } from "../store/auth.store";
import { deviceService } from "@/libs/device";

import { authApi } from "../api/auth.api";

import type { AuthResponse, User } from "../types/auth.types";

class AuthService {
  async googleLogin(credential: string): Promise<AuthResponse> {
    const deviceId = deviceService.getDeviceId();

    const response = await authApi.googleLogin({
      credential,
      deviceId,
    });

    const auth = response.data.data;

    const store = useAuthStore.getState();
    store.setUser(auth.user);
    store.setAccessToken(auth.accessToken);
    store.setRefreshToken(auth.refreshToken);
    return auth;
  }

  async refresh(): Promise<{ accessToken: string; refreshToken: string }> {
    const previous = localStorage.getItem("refreshToken");
    if (!previous) throw new Error("Refresh token missing.");
    const accessToken = await refreshAccessToken(previous);
    const refreshToken = localStorage.getItem("refreshToken");
    if (!refreshToken) throw new Error("Authentication changed.");
    return { accessToken, refreshToken };
  }

  async me(): Promise<User> {
    const response = await authApi.me();

    return response.data.data;
  }

  async logout(): Promise<void> {
    try {
      await authApi.logout();
    } finally {
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
    }
  }
}

export default new AuthService();
