import { Capacitor } from "@capacitor/core";

import { getDatabase } from "../api/database";

import type { User } from "@/features/auth/types/auth.types";
import type { Business } from "@/features/business/types/business.types";

export async function saveLocalSession(user: User, business: Business | null) {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  const db = await getDatabase();

  const now = new Date().toISOString();

  await db.run(
    `
      INSERT OR REPLACE INTO app_session (
        id,
        user_id,
        email,
        role,
        current_business_id,
        app_lock_enabled,
        created_at,
        updated_at
      )
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      user.id,
      user.email,
      user.role,
      user.currentBusiness ?? business?.id ?? null,
      user.appLockEnabled ? 1 : 0,
      now,
      now,
    ],
  );

  if (business) {
    await saveLocalBusiness(business);
  }
}

export async function saveLocalBusiness(business: Business) {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  const db = await getDatabase();

  await db.run(
    `
      INSERT OR REPLACE INTO businesses (
        id,
        business_id,
        name,
        type,
        logo,
        phone,
        email,
        address,
        status,
        is_active,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      business.id,
      business.businessId,
      business.name,
      business.type,
      business.logo ?? "",
      business.phone ?? "",
      business.email ?? "",
      business.address ?? "",
      business.status,
      business.isActive ? 1 : 0,
      business.createdAt,
      business.updatedAt,
    ],
  );
}

export async function getLocalSession() {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  const db = await getDatabase();

  const result = await db.query(
    `
      SELECT *
      FROM app_session
      WHERE id = 1
      LIMIT 1
    `,
  );

  return result.values?.[0] ?? null;
}
