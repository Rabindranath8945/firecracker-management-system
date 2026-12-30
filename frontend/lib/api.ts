import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";

import { useAuthStore } from "@/features/auth/store/auth.store";

/* -------------------------------------------------------------------------- */
/* API Configuration                                                           */
/* -------------------------------------------------------------------------- */

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "https://one-hub-erp.onrender.com/api/v1"
).replace(/\/+$/, "");

const api = axios.create({
  baseURL: API_BASE_URL,

  timeout: 30000,

  withCredentials: true,

  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export interface RefreshResponse {
  success: boolean;

  data: {
    accessToken: string;
    refreshToken: string;
  };
}

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _sessionRefreshToken?: string | null;
  _workspace?: string;
};

/* -------------------------------------------------------------------------- */
/* Request Interceptor                                                         */
/* -------------------------------------------------------------------------- */

api.interceptors.request.use((config) => {
  const request = config as RetryableRequestConfig;

  if (typeof window !== "undefined") {
    const user = useAuthStore.getState().user;
    request._workspace = JSON.stringify([
      user?.id ?? null,
      user?.currentBusiness ?? null,
    ]);
    const token = localStorage.getItem("accessToken");

    request._sessionRefreshToken = localStorage.getItem("refreshToken");

    if (token) {
      request.headers.Authorization = `Bearer ${token}`;
    }
  }

  if (typeof FormData !== "undefined" && request.data instanceof FormData) {
    delete request.headers["Content-Type"];
  }

  return request;
});

/* -------------------------------------------------------------------------- */
/* Shared Refresh Request                                                      */
/* -------------------------------------------------------------------------- */

let refreshState: {
  token: string;
  promise: Promise<string>;
} | null = null;

/* -------------------------------------------------------------------------- */
/* Refresh Authentication                                                      */
/* -------------------------------------------------------------------------- */

export function refreshAccessToken(refreshToken: string): Promise<string> {
  if (refreshState?.token === refreshToken) {
    return refreshState.promise;
  }

  const promise = axios
    .post<RefreshResponse>(
      `${API_BASE_URL}/auth/refresh`,
      { refreshToken },
      {
        timeout: 30000,

        withCredentials: true,

        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      },
    )
    .then((response) => {
      const data = response.data.data;

      if (!data?.accessToken || !data?.refreshToken) {
        throw new Error("Invalid refresh response.");
      }

      /* Prevent restoring a session after account switching */

      if (localStorage.getItem("refreshToken") !== refreshToken) {
        throw new Error("Authentication session changed.");
      }

      const store = useAuthStore.getState();

      store.setAccessToken(data.accessToken);

      store.setRefreshToken(data.refreshToken);

      return data.accessToken;
    })
    .finally(() => {
      if (refreshState?.token === refreshToken) {
        refreshState = null;
      }
    });

  refreshState = {
    token: refreshToken,
    promise,
  };

  return promise;
}

/* -------------------------------------------------------------------------- */
/* Response Interceptor                                                        */
/* -------------------------------------------------------------------------- */

api.interceptors.response.use(
  (response) => {
    const config = response.config as RetryableRequestConfig;
    const user = useAuthStore.getState().user;
    const current = JSON.stringify([
      user?.id ?? null,
      user?.currentBusiness ?? null,
    ]);
    if (config._workspace !== undefined && config._workspace !== current) {
      throw new Error("Business workspace changed. Discarded stale response.");
    }
    return response;
  },

  async (error: AxiosError) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;

    if (
      typeof window === "undefined" ||
      error.response?.status !== 401 ||
      !originalRequest ||
      originalRequest._retry
    ) {
      return Promise.reject(error);
    }

    /* Do not refresh authentication endpoints */

    if (
      /\/auth\/(google|refresh|logout)(\/|\?|$)/.test(originalRequest.url ?? "")
    ) {
      return Promise.reject(error);
    }

    const user = useAuthStore.getState().user;
    if (
      originalRequest._workspace !==
      JSON.stringify([user?.id ?? null, user?.currentBusiness ?? null])
    ) {
      return Promise.reject(
        new Error("Business workspace changed. Retry the request."),
      );
    }
    const refreshToken = localStorage.getItem("refreshToken");

    /* Prevent replaying a request under another account */

    if (originalRequest._sessionRefreshToken !== refreshToken) {
      return Promise.reject(
        new Error("Authentication changed. Retry the request."),
      );
    }

    if (!refreshToken) {
      useAuthStore.getState().logout();

      window.location.replace("/login");

      return Promise.reject(error);
    }

    originalRequest._retry = true;

    let accessToken: string;

    try {
      accessToken = await refreshAccessToken(refreshToken);
    } catch (refreshError) {
      const status = axios.isAxiosError(refreshError)
        ? refreshError.response?.status
        : undefined;

      /* Logout only after confirmed authentication rejection */

      if (
        (status === 401 || status === 403) &&
        localStorage.getItem("refreshToken") === refreshToken
      ) {
        useAuthStore.getState().logout();

        window.location.replace("/login");
      }

      /* Network errors and server errors preserve login */

      return Promise.reject(refreshError);
    }

    if (
      localStorage.getItem("accessToken") !== accessToken ||
      originalRequest._workspace !==
        JSON.stringify([
          useAuthStore.getState().user?.id ?? null,
          useAuthStore.getState().user?.currentBusiness ?? null,
        ])
    ) {
      return Promise.reject(new Error("Authentication session changed."));
    }

    originalRequest.headers.Authorization = `Bearer ${accessToken}`;

    return api(originalRequest);
  },
);

export default api;
