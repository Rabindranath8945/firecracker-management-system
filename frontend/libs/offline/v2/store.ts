import { Capacitor } from "@capacitor/core";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { nativeSQLite as sqlite } from "../api/native-connection";
import { useAuthStore } from "@/features/auth/store/auth.store";
import {
  useOfflineSessionStore,
  getOfflineSession,
} from "@/features/auth/store/offline-session.store";
import {
  dbName,
  objectId,
  type Scope,
  type Entity,
  type Change,
  type RecordSnapshot,
  type Ack,
  validateChange,
} from "./protocol";
import { summarize, type SnapshotSummary } from "./report";
import { isTaxonomy, validateTaxonomy, type TaxonomyEntity } from "./taxonomy";
import {
  isModuleWrite,
  requiredSnapshots,
  validateModule,
  type Views,
} from "./module-contract";
import {
  draftSnapshots,
  validateExpected,
  needsFreshStock,
} from "./financial-draft";
import { sameVerifiedIdentity } from "./screen-contract";
import { schema } from "./schema";
let epoch = 0;
useAuthStore.subscribe((next, prev) => {
  if (
    next.user?.id !== prev.user?.id ||
    next.user?.currentBusiness !== prev.user?.currentBusiness ||
    next.isAuthenticated !== prev.isAuthenticated ||
    next.user?.role !== prev.user?.role ||
    next.user?.isActive !== prev.user?.isActive ||
    next.user?.appLockEnabled !== prev.user?.appLockEnabled
  )
    epoch++;
});
useOfflineSessionStore.subscribe((next, prev) => {
  if (next.mode !== prev.mode) epoch++;
});
export type State = "DRAFT" | "READY" | "ATTEMPTED" | "COMMITTED" | "BLOCKED";
export type Entry = {
  change: Change;
  state: State;
  reason: string | null;
  receipt: Ack | null;
};
export type Snapshot = {
  records: RecordSnapshot[];
  completedAt: string | null;
  state: "COMPLETE" | "UNAVAILABLE" | "DENIED";
  count: number;
};
export function captureScope(): Scope {
  const a = useAuthStore.getState(),
    w = useOfflineSessionStore.getState();
  if (
    !a.isAuthenticated ||
    !a.user?.isActive ||
    a.user.role !== "OWNER" ||
    a.user.appLockEnabled ||
    !objectId(a.user.id) ||
    !objectId(a.user.currentBusiness) ||
    w.mode === "unverified"
  )
    throw new Error("Verify your business first.");
  if (
    w.mode === "offline" &&
    (!w.session ||
      !sameVerifiedIdentity(a.user, w.session.user, w.session.businessId))
  )
    throw new Error("Verified offline workspace changed.");
  return { userId: a.user.id, businessId: a.user.currentBusiness, epoch };
}
export function assertScope(s: Scope, online = false) {
  const now = captureScope();
  if (
    now.userId !== s.userId ||
    now.businessId !== s.businessId ||
    now.epoch !== s.epoch
  )
    throw new Error("Workspace changed.");
  if (
    online &&
    (useOfflineSessionStore.getState().mode !== "online" || !navigator.onLine)
  )
    throw new Error("Online verification required.");
}
async function authorized(s: Scope, online: boolean) {
  assertScope(s, online);
  if (
    useOfflineSessionStore.getState().mode === "offline" ||
    !navigator.onLine
  ) {
    const session = await getOfflineSession();
    if (
      !session ||
      session.user.id !== s.userId ||
      session.businessId !== s.businessId ||
      !sameVerifiedIdentity(
        useAuthStore.getState().user,
        session.user,
        s.businessId,
      )
    )
      throw new Error("Offline verification expired.");
  }
  assertScope(s, online);
}
let serial: Promise<unknown> = Promise.resolve();
function useDb<T>(
  s: Scope,
  online: boolean,
  fn: (db: SQLiteDBConnection) => Promise<T>,
): Promise<T> {
  const next = serial.then(async () => {
    if (!Capacitor.isNativePlatform())
      throw new Error("Native SQLite required.");
    await authorized(s, online);
    const name = dbName(s);
    if (
      (!navigator.onLine ||
        useOfflineSessionStore.getState().mode === "offline") &&
      !(await sqlite.isDatabase(name)).result
    )
      throw new Error("No downloaded local workspace database.");
    const exists = await sqlite.isConnection(name, false);
    let db: SQLiteDBConnection | null = null;
    try {
      db = exists.result
        ? await sqlite.retrieveConnection(name, false)
        : await sqlite.createConnection(name, false, "no-encryption", 1, false);
      if (!(await db.isDBOpen()).result) await db.open();
      await authorized(s, online);
      await db.execute(schema, true);
      await db.run(
        "INSERT OR IGNORE INTO sync2_owner(id,user_id,business_id) VALUES(1,?,?)",
        [s.userId, s.businessId],
      );
      const own = (
        await db.query("SELECT user_id,business_id FROM sync2_owner WHERE id=1")
      ).values?.[0];
      if (own?.user_id !== s.userId || own?.business_id !== s.businessId)
        throw new Error("Local database ownership mismatch.");
      await authorized(s, online);
      const result = await fn(db);
      await authorized(s, online);
      return result;
    } finally {
      if (db) await sqlite.closeConnection(name, false);
    }
  });
  serial = next.catch(() => undefined);
  return next;
}
const scoped = (s: Scope) => [s.userId, s.businessId];
async function taxonomyRows(db: SQLiteDBConnection, s: Scope, e: Entity) {
  const row = (
    await db.query(
      "SELECT generation,completed_at,state FROM sync2_scan WHERE user_id=? AND business_id=? AND entity=? AND state IN ('COMPLETE','DENIED') ORDER BY completed_at DESC,rowid DESC LIMIT 1",
      [...scoped(s), e],
    )
  ).values?.[0];
  if (!row || row.state !== "COMPLETE")
    throw new Error(
      "Download a verified " + e + " snapshot before offline use.",
    );
  const result = await db.query(
    "SELECT server_id,revision,fields FROM sync2_record WHERE user_id=? AND business_id=? AND entity=? AND generation=? ORDER BY server_id LIMIT 10001",
    [...scoped(s), e, String(row.generation)],
  );
  if ((result.values ?? []).length > 10000)
    throw new Error("Snapshot exceeds local capacity.");
  return {
    completedAt: String(row.completed_at),
    records: (result.values ?? []).map(
      (r) =>
        ({
          entity: e,
          serverId: String(r.server_id),
          revision: String(r.revision),
          fields: JSON.parse(String(r.fields)),
        }) as RecordSnapshot,
    ),
  };
}
async function entries(db: SQLiteDBConnection, s: Scope): Promise<Entry[]> {
  const r = await db.query(
    "SELECT request,state,receipt,reason FROM sync2_outbox WHERE user_id=? AND business_id=? ORDER BY created_at,id",
    [...scoped(s)],
  );
  return (r.values ?? []).map((x) => ({
    change: validateChange(JSON.parse(String(x.request))),
    state: String(x.state) as State,
    reason: x.reason == null ? null : String(x.reason),
    receipt: x.receipt == null ? null : JSON.parse(String(x.receipt)),
  }));
}
export const store = {
  async moduleViews(s: Scope, list: Entity[]) {
    return useDb(s, false, async (db) => {
      const views: Views = {},
        stamps: Partial<Record<Entity, string>> = {},
        errors: Partial<Record<Entity, string>> = {};
      for (const e of list) {
        try {
          const result = await taxonomyRows(db, s, e);
          views[e] = result.records;
          stamps[e] = result.completedAt;
        } catch (error) {
          errors[e] =
            error instanceof Error ? error.message : "Snapshot unavailable.";
        }
      }
      return { views, stamps, errors };
    });
  },
  async taxonomy(s: Scope, e: TaxonomyEntity) {
    return useDb(s, false, async (db) => {
      const categories = await taxonomyRows(db, s, "CATEGORY");
      const selected =
        e === "CATEGORY"
          ? categories
          : await taxonomyRows(db, s, "SUB_CATEGORY");
      return { categories: categories.records, ...selected };
    });
  },
  async start(s: Scope, e: Entity, g: string) {
    await useDb(s, true, async (db) => {
      await db.run(
        "INSERT INTO sync2_scan(user_id,business_id,entity,generation,state) VALUES(?,?,?,?,'STAGING')",
        [...scoped(s), e, g],
      );
    });
  },
  async page(s: Scope, e: Entity, g: string, rows: RecordSnapshot[]) {
    if (!rows.length) return;
    await useDb(s, true, async (db) => {
      await db.executeSet(
        rows.map((r) => ({
          statement:
            "INSERT INTO sync2_record(user_id,business_id,entity,generation,server_id,revision,fields) VALUES(?,?,?,?,?,?,?)",
          values: [
            ...scoped(s),
            e,
            g,
            r.serverId,
            r.revision,
            JSON.stringify(r.fields),
          ],
        })),
        true,
      );
    });
  },
  async finish(
    s: Scope,
    e: Entity,
    g: string,
    state: "COMPLETE" | "FAILED" | "DENIED",
  ) {
    await useDb(s, true, async (db) => {
      await db.run(
        "UPDATE sync2_scan SET state=?,completed_at=? WHERE user_id=? AND business_id=? AND entity=? AND generation=? AND state='STAGING'",
        [state, new Date().toISOString(), ...scoped(s), e, g],
      );
    });
  },
  async snapshot(
    s: Scope,
    e: Entity,
    limit = 200,
    offset = 0,
  ): Promise<Snapshot> {
    return useDb<Snapshot>(s, false, async (db) => {
      const row = (
        await db.query(
          "SELECT generation,completed_at,state FROM sync2_scan WHERE user_id=? AND business_id=? AND entity=? AND state IN ('COMPLETE','DENIED') ORDER BY completed_at DESC,rowid DESC LIMIT 1",
          [...scoped(s), e],
        )
      ).values?.[0];
      if (!row || row.state === "DENIED")
        return {
          records: [],
          completedAt: null,
          state: row ? "DENIED" : "UNAVAILABLE",
          count: 0,
        };
      // Never infer deletion from absence. Prior generations remain on disk, not merged into current views.
      const params = [...scoped(s), e, String(row.generation)];
      const count = Number(
        (
          await db.query(
            "SELECT COUNT(*) AS n FROM sync2_record WHERE user_id=? AND business_id=? AND entity=? AND generation=?",
            params,
          )
        ).values?.[0]?.n ?? 0,
      );
      const result = await db.query(
        "SELECT server_id,revision,fields FROM sync2_record WHERE user_id=? AND business_id=? AND entity=? AND generation=? ORDER BY server_id LIMIT ? OFFSET ?",
        [...params, Math.max(1, Math.min(limit, 200)), Math.max(0, offset)],
      );
      return {
        state: "COMPLETE",
        completedAt: String(row.completed_at),
        count,
        records: (result.values ?? []).map((r) => ({
          entity: e,
          serverId: String(r.server_id),
          revision: String(r.revision),
          fields: JSON.parse(String(r.fields)),
        })),
      };
    });
  },
  async summary(s: Scope, e: Entity): Promise<SnapshotSummary | null> {
    return useDb(s, false, async (db) => {
      const row = (
        await db.query(
          "SELECT generation,state FROM sync2_scan WHERE user_id=? AND business_id=? AND entity=? AND state IN ('COMPLETE','DENIED') ORDER BY completed_at DESC,rowid DESC LIMIT 1",
          [...scoped(s), e],
        )
      ).values?.[0];
      if (!row || row.state !== "COMPLETE") return null;
      const r = await db.query(
        "SELECT fields FROM sync2_record WHERE user_id=? AND business_id=? AND entity=? AND generation=?",
        [...scoped(s), e, String(row.generation)],
      );
      return summarize(
        e,
        (r.values ?? []).map((x) => JSON.parse(String(x.fields))),
      );
    });
  },
  async stage(s: Scope, c: Change) {
    validateChange(c);
    await useDb(s, false, async (db) => {
      if (isTaxonomy(c.entity)) {
        const categories = await taxonomyRows(db, s, "CATEGORY");
        const children =
          c.entity === "SUB_CATEGORY"
            ? (await taxonomyRows(db, s, "SUB_CATEGORY")).records
            : [];
        validateTaxonomy(c, categories.records, children, await entries(db, s));
      } else if (isModuleWrite(c.entity)) {
        const views: Views = {};
        for (const e of draftSnapshots(c.entity, requiredSnapshots(c.entity))) {
          // Preflight uses the latest complete scoped generation. Missing references fail closed.
          views[e] = (await taxonomyRows(db, s, e)).records;
        }
        validateModule(c, views, await entries(db, s));
        validateExpected(c, views);
        if (c.entity === "SALE") {
          const productScan = await taxonomyRows(db, s, "PRODUCT");
          const latest = (
            await db.query(
              "SELECT MAX(updated_at) AS last_commit FROM sync2_outbox WHERE user_id=? AND business_id=? AND state='COMMITTED' AND entity IN ('SALE','PURCHASE')",
              scoped(s),
            )
          ).values?.[0]?.last_commit;
          if (needsFreshStock(productScan.completedAt, latest))
            throw new Error(
              "Download fresh stock after the last confirmed financial request.",
            );
        }
      }
      await authorized(s, false);
      // One immutable outbox entry, no optimistic stock/financial mutation.
      await db.run(
        "INSERT INTO sync2_outbox(user_id,business_id,id,entity,request,state,created_at,updated_at) VALUES(?,?,?,?,?,'DRAFT',?,?)",
        [
          ...scoped(s),
          c.id,
          c.entity,
          JSON.stringify(c),
          c.createdAt,
          c.createdAt,
        ],
      );
    });
  },
  async list(s: Scope): Promise<Entry[]> {
    return useDb<Entry[]>(s, false, async (db) => {
      const r = await db.query(
        "SELECT request,state,receipt,reason FROM sync2_outbox WHERE user_id=? AND business_id=? ORDER BY created_at,id",
        [...scoped(s)],
      );
      return (r.values ?? []).map((x) => ({
        change: validateChange(JSON.parse(String(x.request))),
        state: String(x.state) as State,
        reason: x.reason == null ? null : String(x.reason),
        receipt: x.receipt == null ? null : JSON.parse(String(x.receipt)),
      }));
    });
  },
  async transition(
    s: Scope,
    id: string,
    from: State,
    to: State,
    reason: string | null = null,
    receipt: Ack | null = null,
  ) {
    const allowed: Record<State, State[]> = {
      DRAFT: ["READY"],
      READY: ["ATTEMPTED"],
      ATTEMPTED: ["ATTEMPTED", "COMMITTED", "BLOCKED"],
      COMMITTED: [],
      BLOCKED: [],
    };
    if (!allowed[from].includes(to))
      throw new Error("Invalid sync state transition.");
    await useDb(s, true, async (db) => {
      const res = await db.run(
        "UPDATE sync2_outbox SET state=?,reason=?,receipt=?,updated_at=? WHERE user_id=? AND business_id=? AND id=? AND state=?",
        [
          to,
          reason,
          receipt ? JSON.stringify(receipt) : null,
          new Date().toISOString(),
          ...scoped(s),
          id,
          from,
        ],
      );
      if (res.changes?.changes !== 1)
        throw new Error("Outbox changed. Reload.");
    });
  },
};
