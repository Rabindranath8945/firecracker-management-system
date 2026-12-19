import { getDatabase } from "../api/database";

import { useAuthStore } from "@/features/auth/store/auth.store";

import type { User } from "@/features/auth/types/auth.types";

import type { Business } from "@/features/business/types/business.types";

/* -------------------------------------------------------------------------- */
/* Local Workspace Types                                                       */
/* -------------------------------------------------------------------------- */

export interface LocalWorkspaceSession {
  userId: string;

  email: string;

  role: string;

  currentBusinessId: string;

  appLockEnabled: boolean;

  createdAt: string;

  updatedAt: string;
}

export interface LocalBusiness {
  id: string;

  businessId: string;

  name: string;

  type: string;

  logo: string;

  phone: string;

  email: string;

  address: string;

  status: string;

  isActive: boolean;

  createdAt: string;

  updatedAt: string;
}

/* -------------------------------------------------------------------------- */
/* Verify Workspace Identity                                                   */
/* -------------------------------------------------------------------------- */

function verifyWorkspaceIdentity(user: User, business: Business): void {
  const auth = useAuthStore.getState();

  if (
    !auth.isAuthenticated ||
    !auth.user ||
    !user.isActive ||
    auth.user.id !== user.id ||
    auth.user.currentBusiness !== business.id ||
    user.currentBusiness !== business.id
  ) {
    throw new Error("Unauthorized local workspace operation.");
  }

  if (!business.isActive || business.status !== "ACTIVE") {
    throw new Error("Business is inactive.");
  }
}

/* -------------------------------------------------------------------------- */
/* Save Verified Workspace                                                     */
/* -------------------------------------------------------------------------- */

export async function saveVerifiedWorkspace(
  user: User,
  business: Business,
): Promise<void> {
  verifyWorkspaceIdentity(user, business);

  const db = await getDatabase();

  verifyWorkspaceIdentity(user, business);

  const now = new Date().toISOString();

  /*
   * Both records are saved in one SQLite transaction.
   *
   * No authentication tokens are stored in these tables.
   */

  await db.executeSet(
    [
      /* ------------------------------------------------------------------ */
      /* Save Business                                                      */
      /* ------------------------------------------------------------------ */

      {
        statement: `
          INSERT INTO businesses (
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

          ON CONFLICT(id) DO UPDATE SET
            business_id = excluded.business_id,
            name = excluded.name,
            type = excluded.type,
            logo = excluded.logo,
            phone = excluded.phone,
            email = excluded.email,
            address = excluded.address,
            status = excluded.status,
            is_active = excluded.is_active,
            updated_at = excluded.updated_at
        `,

        values: [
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

          business.createdAt ?? now,

          business.updatedAt ?? now,
        ],
      },

      /* ------------------------------------------------------------------ */
      /* Save App Session                                                   */
      /* ------------------------------------------------------------------ */

      {
        statement: `
          INSERT INTO app_session (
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

          ON CONFLICT(id) DO UPDATE SET
            user_id = excluded.user_id,
            email = excluded.email,
            role = excluded.role,
            current_business_id = excluded.current_business_id,
            app_lock_enabled = excluded.app_lock_enabled,
            updated_at = excluded.updated_at
        `,

        values: [
          user.id,

          user.email,

          user.role,

          business.id,

          user.appLockEnabled ? 1 : 0,

          now,

          now,
        ],
      },
    ],

    true,
  );
}

/* -------------------------------------------------------------------------- */
/* Get Saved App Session                                                       */
/* -------------------------------------------------------------------------- */

export async function getLocalWorkspaceSession(): Promise<LocalWorkspaceSession | null> {
  const db = await getDatabase();

  const result = await db.query(`
    SELECT
      user_id,
      email,
      role,
      current_business_id,
      app_lock_enabled,
      created_at,
      updated_at
    FROM app_session
    WHERE id = 1
    LIMIT 1
  `);

  const row = result.values?.[0];

  if (!row?.user_id || !row?.current_business_id) {
    return null;
  }

  const auth = useAuthStore.getState();

  if (
    row.user_id !== auth.user?.id ||
    row.current_business_id !== auth.user?.currentBusiness
  ) {
    throw new Error(
      "Saved workspace identity does not match the current session.",
    );
  }

  return {
    userId: String(row.user_id),

    email: String(row.email ?? ""),

    role: String(row.role ?? ""),

    currentBusinessId: String(row.current_business_id),

    appLockEnabled: Number(row.app_lock_enabled) === 1,

    createdAt: String(row.created_at),

    updatedAt: String(row.updated_at),
  };
}

/* -------------------------------------------------------------------------- */
/* Get Current Local Business                                                  */
/* -------------------------------------------------------------------------- */

export async function getLocalBusiness(): Promise<LocalBusiness | null> {
  const session = await getLocalWorkspaceSession();

  if (!session) {
    return null;
  }

  const db = await getDatabase();

  const result = await db.query(
    `
      SELECT *
      FROM businesses
      WHERE id = ?
        AND is_active = 1
        AND status = 'ACTIVE'
      LIMIT 1
    `,
    [session.currentBusinessId],
  );

  const row = result.values?.[0];

  if (!row) {
    return null;
  }

  return {
    id: String(row.id),

    businessId: String(row.business_id),

    name: String(row.name),

    type: String(row.type),

    logo: String(row.logo ?? ""),

    phone: String(row.phone ?? ""),

    email: String(row.email ?? ""),

    address: String(row.address ?? ""),

    status: String(row.status),

    isActive: Number(row.is_active) === 1,

    createdAt: String(row.created_at),

    updatedAt: String(row.updated_at),
  };
}
