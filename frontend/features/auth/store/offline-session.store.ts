import { create } from "zustand";

import type { User } from "../types/auth.types";

import type { DashboardSummary } from "@/features/dashboard/types/dashboard.type";

const STORAGE_KEY = "onehub_offline_session_v1";

/* Require periodic online verification */

const MAX_OFFLINE_AGE = 7 * 24 * 60 * 60 * 1000;

interface OfflineSession {
  user: User;

  businessId: string;

  dashboard: DashboardSummary;

  verifiedAt: number;

  sessionFingerprint: string;
}

interface OfflineSessionState {
  mode: "unverified" | "online" | "offline";

  session: OfflineSession | null;

  setOnline: () => void;

  setOffline: (session: OfflineSession) => void;

  reset: () => void;
}

/* -------------------------------------------------------------------------- */
/* Workspace Session                                                           */
/* -------------------------------------------------------------------------- */

export const useOfflineSessionStore = create<OfflineSessionState>((set) => ({
  mode: "unverified",

  session: null,

  setOnline: () =>
    set({
      mode: "online",
      session: null,
    }),

  setOffline: (session) =>
    set({
      mode: "offline",
      session,
    }),

  reset: () =>
    set({
      mode: "unverified",
      session: null,
    }),
}));

/* -------------------------------------------------------------------------- */
/* Session Fingerprint                                                         */
/* -------------------------------------------------------------------------- */

async function fingerprint(token: string) {
  const bytes = new TextEncoder().encode(token);

  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/* -------------------------------------------------------------------------- */
/* Save Verified Session                                                       */
/* -------------------------------------------------------------------------- */

export async function saveOfflineSession(
  user: User,
  dashboard: DashboardSummary,
  verifiedBusinessId: string,
) {
  const refreshToken = localStorage.getItem("refreshToken");

  if (
    !refreshToken ||
    !user.isActive ||
    !user.currentBusiness ||
    user.currentBusiness !== verifiedBusinessId
  ) {
    return;
  }

  const sessionFingerprint = await fingerprint(refreshToken);

  if (localStorage.getItem("refreshToken") !== refreshToken) {
    return;
  }

  const session: OfflineSession = {
    user,

    businessId: verifiedBusinessId,

    dashboard,

    verifiedAt: Date.now(),

    sessionFingerprint,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

/* -------------------------------------------------------------------------- */
/* Restore Verified Session                                                    */
/* -------------------------------------------------------------------------- */

export async function getOfflineSession(): Promise<OfflineSession | null> {
  try {
    const value = localStorage.getItem(STORAGE_KEY);

    const refreshToken = localStorage.getItem("refreshToken");

    if (!value || !refreshToken) {
      return null;
    }

    const session = JSON.parse(value) as OfflineSession;

    if (
      !session.user?.id ||
      !session.user.isActive ||
      !session.businessId ||
      !session.dashboard ||
      session.user.currentBusiness !== session.businessId
    ) {
      return null;
    }

    /* Require reconnection periodically */

    const age = Date.now() - session.verifiedAt;

    if (!Number.isFinite(age) || age < 0 || age > MAX_OFFLINE_AGE) {
      return null;
    }

    /* Do not bypass application locking */

    if (session.user.appLockEnabled) {
      return null;
    }

    const currentFingerprint = await fingerprint(refreshToken);

    if (
      currentFingerprint !== session.sessionFingerprint ||
      localStorage.getItem("refreshToken") !== refreshToken
    ) {
      return null;
    }

    return session;
  } catch (error) {
    console.error("Offline session restoration failed:", error);

    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Clear Session                                                               */
/* -------------------------------------------------------------------------- */

export function clearOfflineSession() {
  localStorage.removeItem(STORAGE_KEY);

  useOfflineSessionStore.getState().reset();
}
