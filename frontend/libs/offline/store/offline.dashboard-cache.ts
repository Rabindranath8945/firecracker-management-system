import { getDatabase } from "../api/database";

import type { DashboardSummary } from "@/features/dashboard/types/dashboard.type";

import { useAuthStore } from "@/features/auth/store/auth.store";

const DASHBOARD_CACHE_KEY = "dashboard-snapshot-v1";

interface DashboardCache {
  userId: string;
  businessId: string;
  savedAt: string;
  dashboard: DashboardSummary;
}

/* -------------------------------------------------------------------------- */
/* SAVE DASHBOARD                                                             */
/* -------------------------------------------------------------------------- */

export async function saveLocalDashboard(
  dashboard: DashboardSummary,
  verifiedBusinessId: string,
): Promise<void> {
  const { user, isAuthenticated } = useAuthStore.getState();

  if (
    !isAuthenticated ||
    !user?.isActive ||
    !user.currentBusiness ||
    user.currentBusiness !== verifiedBusinessId
  ) {
    throw new Error("No verified business workspace.");
  }

  const db = await getDatabase();

  const currentUser = useAuthStore.getState().user;

  if (
    currentUser?.id !== user.id ||
    currentUser.currentBusiness !== verifiedBusinessId
  ) {
    throw new Error("Business workspace changed.");
  }

  const cache: DashboardCache = {
    userId: user.id,

    businessId: verifiedBusinessId,

    savedAt: new Date().toISOString(),

    dashboard,
  };

  await db.run(
    `
      INSERT INTO app_settings (key, value)
      VALUES (?, ?)
      ON CONFLICT(key)
      DO UPDATE SET value = excluded.value
    `,
    [DASHBOARD_CACHE_KEY, JSON.stringify(cache)],
  );
}

/* -------------------------------------------------------------------------- */
/* READ DASHBOARD                                                             */
/* -------------------------------------------------------------------------- */

export async function getLocalDashboard(): Promise<DashboardCache | null> {
  const { user, isAuthenticated } = useAuthStore.getState();

  if (!isAuthenticated || !user?.isActive || !user.currentBusiness) {
    return null;
  }

  const db = await getDatabase();

  const result = await db.query(
    `
      SELECT value
      FROM app_settings
      WHERE key = ?
      LIMIT 1
    `,
    [DASHBOARD_CACHE_KEY],
  );

  const value = result.values?.[0]?.value;

  if (!value) {
    return null;
  }

  try {
    const cache = JSON.parse(String(value)) as DashboardCache;

    const currentUser = useAuthStore.getState().user;

    if (
      !currentUser ||
      cache.userId !== currentUser.id ||
      cache.businessId !== currentUser.currentBusiness ||
      !cache.dashboard
    ) {
      return null;
    }

    return cache;
  } catch {
    return null;
  }
}
