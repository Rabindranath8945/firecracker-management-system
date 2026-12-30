import { create } from "zustand";
import {
  sameVerifiedIdentity,
  validCachedDashboard,
  validOfflineMetadata,
} from "@/libs/offline/v2/screen-contract";

import type { User } from "../types/auth.types";

import type { DashboardSummary } from "@/features/dashboard/types/dashboard.type";

const STORAGE_KEY = "onehub_offline_session_v1";

/* Require periodic online verification */

function storedIdentity(): unknown {
  try {
    return JSON.parse(localStorage.getItem("onehub-user") ?? "null");
  } catch {
    return null;
  }
}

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
    useOfflineSessionStore.getState().mode !== "online" ||
    !sameVerifiedIdentity(user, storedIdentity(), verifiedBusinessId) ||
    !validCachedDashboard(dashboard) ||
    !user.isActive ||
    !user.currentBusiness ||
    user.currentBusiness !== verifiedBusinessId
  ) {
    return;
  }

  const sessionFingerprint = await fingerprint(refreshToken);

  if (
    localStorage.getItem("refreshToken") !== refreshToken ||
    useOfflineSessionStore.getState().mode !== "online" ||
    !sameVerifiedIdentity(user, storedIdentity(), verifiedBusinessId)
  ) {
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

    if (!validOfflineMetadata(session, storedIdentity(), Date.now()))
      return null;

    const currentFingerprint = await fingerprint(refreshToken);

    if (
      currentFingerprint !== session.sessionFingerprint ||
      localStorage.getItem("refreshToken") !== refreshToken ||
      localStorage.getItem(STORAGE_KEY) !== value ||
      !validOfflineMetadata(session, storedIdentity(), Date.now())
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
