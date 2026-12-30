import { Capacitor } from "@capacitor/core";
import { validInternalApi } from "./internal-config";
import api from "@/lib/api";
import axios from "axios";
import authService from "@/features/auth/services/auth.service";
import businessService from "@/features/business/services/business.service";
import { useAuthStore } from "@/features/auth/store/auth.store";
import {
  getOfflineSession,
  useOfflineSessionStore,
} from "@/features/auth/store/offline-session.store";
import {
  entities,
  parsePage,
  parsePush,
  parseRecovery,
  validateChange,
  type Scope,
  type Entity,
  type Change,
  type Cursor,
  type WritableEntity,
  type Operation,
  type JsonObject,
} from "./protocol";
import { nextApproved } from "./financial-draft";
import { assertScope, captureScope, store } from "./store";
export function testWritesEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_ONEHUB_INTERNAL_APK === "true") return false;
  if (process.env.NEXT_PUBLIC_ONEHUB_SYNC_TEST_WRITES !== "true") return false;
  try {
    const url = new URL(process.env.NEXT_PUBLIC_API_URL ?? "");
    return (
      ["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(url.hostname) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}
// Local drafting is safe to enable independently of server submission.
export function internalDraftsEnabled(): boolean {
  return Capacitor.getPlatform() === "android" &&
    process.env.NEXT_PUBLIC_ONEHUB_INTERNAL_APK === "true" &&
    validInternalApi(process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_ONEHUB_INTERNAL_API_URL);
}
export function offlineDraftsEnabled(): boolean {
  return testWritesEnabled() || internalDraftsEnabled();
}
async function verifyOnline(s: Scope) {
  assertScope(s, true);
  const user = await authService.me();
  const business = await businessService.getCurrent();
  assertScope(s, true);
  if (
    user.appLockEnabled ||
    !user.isActive ||
    user.id !== s.userId ||
    user.currentBusiness !== s.businessId ||
    user.role !== "OWNER" ||
    !business ||
    business.id !== s.businessId ||
    business.owner !== s.userId ||
    !business.isActive ||
    business.status !== "ACTIVE"
  )
    throw new Error("Owner workspace verification failed.");
}
let busy = false;
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) throw new Error("Synchronization already running.");
  busy = true;
  try {
    return await fn();
  } finally {
    busy = false;
  }
}
export async function pullWorkspace(
  s: Scope,
  onProgress?: (message: string) => void,
) {
  return exclusive(async () => {
    await verifyOnline(s);
    const results: {
      entity: Entity;
      state: "COMPLETE" | "DENIED" | "FAILED";
      count: number;
    }[] = [];
    for (const e of entities) {
      assertScope(s, true);
      onProgress?.("Downloading " + e);
      const generation = crypto.randomUUID();
      await store.start(s, e, generation);
      let cursor: Cursor | null = null,
        count = 0,
        bytes = 0;
      try {
        for (let pages = 0; ; pages++) {
          if (pages >= 1000) throw new Error("Scan limit exceeded.");
          assertScope(s, true);
          const response = await api.get("/sync/pull", {
            params: {
              businessId: s.businessId,
              entity: e,
              limit: 50,
              ...(cursor ?? {}),
            },
          });
          assertScope(s, true);
          const page = parsePage(response.data.data, s.businessId, e, cursor);
          bytes += new TextEncoder().encode(
            JSON.stringify(page.records),
          ).length;
          if (count + page.records.length > 10000 || bytes > 32 * 1024 * 1024)
            throw new Error(
              "Local scan capacity reached. Previous completed scan preserved.",
            );
          await store.page(s, e, generation, page.records);
          count += page.records.length;
          cursor = page.nextCursor;
          if (!cursor) break;
        }
        await store.finish(s, e, generation, "COMPLETE");
        results.push({ entity: e, state: "COMPLETE", count });
      } catch (error) {
        assertScope(s, true);
        const state =
          axios.isAxiosError(error) && error.response?.status === 403
            ? "DENIED"
            : "FAILED";
        await store.finish(s, e, generation, state);
        results.push({ entity: e, state, count });
        // Authentication failures or network outage must stop the download.
        if (
          axios.isAxiosError(error) &&
          (!error.response || error.response.status === 401)
        )
          throw error;
      }
    }
    return results;
  });
}
export async function stageChange(
  s: Scope,
  entity: WritableEntity,
  operation: Operation,
  data: JsonObject,
): Promise<Change> {
  if (!offlineDraftsEnabled()) throw new Error("Offline draft entry is disabled.");
  const user = useAuthStore.getState().user;
  if (user?.role !== "OWNER" || user.appLockEnabled)
    throw new Error("Owner verification required.");
  if (
    useOfflineSessionStore.getState().mode === "offline" ||
    !navigator.onLine
  ) {
    const session = await getOfflineSession();
    if (
      !session ||
      session.user.id !== s.userId ||
      session.businessId !== s.businessId ||
      session.user.role !== "OWNER"
    )
      throw new Error("Offline session not verified.");
  }
  const change = validateChange({
    id: crypto.randomUUID(),
    entity,
    operation,
    data,
    createdAt: new Date().toISOString(),
  });
  await store.stage(s, change);
  return change;
}
export async function submitOne(s: Scope, id: string, confirmRetry: boolean) {
  return exclusive(async () => {
    if (!testWritesEnabled())
      throw new Error("Local test writes are disabled.");
    await verifyOnline(s);
    let entry = (await store.list(s)).find((x) => x.change.id === id);
    if (!entry || !["DRAFT", "READY", "ATTEMPTED"].includes(entry.state))
      throw new Error("Entry unavailable or requires manual review.");
    const change = entry.change;
    if (entry.state === "DRAFT") {
      await store.transition(s, id, "DRAFT", "READY");
      entry = { ...entry, state: "READY" };
    }
    if (entry.state === "ATTEMPTED" && !confirmRetry)
      throw new Error(
        "Review the ledger before recovering or retrying this request.",
      );
    const request = { businessId: s.businessId, changes: [change] };
    // Persist before any possible push. No mutable IDs or payloads.
    if (entry.state === "READY")
      await store.transition(s, id, "READY", "ATTEMPTED");
    assertScope(s, true);
    const recovered = parseRecovery(
      (await api.post("/sync/recover", request)).data.data,
      s.businessId,
      change,
    );
    assertScope(s, true);
    if (recovered.kind === "committed") {
      await store.transition(
        s,
        id,
        "ATTEMPTED",
        "COMMITTED",
        null,
        recovered.ack,
      );
      return recovered;
    }
    if (recovered.kind === "blocked") {
      await store.transition(s, id, "ATTEMPTED", "BLOCKED", recovered.reason);
      return recovered;
    }
    // NOT_OBSERVED does not establish absence of a financial record. Retry of an
    // attempted request is explicitly authorized by the user, using the same ID.
    assertScope(s, true);
    const pushed = parsePush(
      (await api.post("/sync", request)).data.data,
      change,
    );
    assertScope(s, true);
    if (pushed.kind === "committed")
      await store.transition(s, id, "ATTEMPTED", "COMMITTED", null, pushed.ack);
    else if (pushed.kind === "blocked")
      await store.transition(s, id, "ATTEMPTED", "BLOCKED", pushed.reason);
    else
      await store.transition(
        s,
        id,
        "ATTEMPTED",
        "ATTEMPTED",
        "Server did not acknowledge. Review and recover original request.",
      );
    return pushed;
  });
}
// A separate recovery-only action never pushes or retries an uncertain request.
export async function recoverOne(s: Scope, id: string) {
  return exclusive(async () => {
    if (!testWritesEnabled())
      throw new Error("Local test writes are disabled.");
    await verifyOnline(s);
    const entry = (await store.list(s)).find((x) => x.change.id === id);
    if (!entry || entry.state !== "ATTEMPTED")
      throw new Error("Only attempted requests need recovery.");
    const change = entry.change;
    const result = parseRecovery(
      (
        await api.post("/sync/recover", {
          businessId: s.businessId,
          changes: [change],
        })
      ).data.data,
      s.businessId,
      change,
    );
    assertScope(s, true);
    if (result.kind === "committed")
      await store.transition(s, id, "ATTEMPTED", "COMMITTED", null, result.ack);
    else if (result.kind === "blocked")
      await store.transition(s, id, "ATTEMPTED", "BLOCKED", result.reason);
    // NOT_OBSERVED does not imply absence; remain ATTEMPTED and never push here.
    return result;
  });
}
export async function inspectSnapshot(
  s: Scope,
  e: Entity,
  serverId: string,
  expectedRevision: string,
) {
  await verifyOnline(s);
  const response = await api.post("/sync/inspect", {
    businessId: s.businessId,
    entity: e,
    records: [{ serverId, expectedRevision }],
  });
  assertScope(s, true);
  const data = response.data.data;
  if (
    data?.businessId !== s.businessId ||
    data.entity !== e ||
    data.readOnly !== true ||
    data.authoritativeAbsence !== false ||
    !Array.isArray(data.records) ||
    data.records.length !== 1 ||
    data.records[0]?.serverId !== serverId
  )
    throw new Error("Invalid inspection result.");
  const state = data.records[0].state;
  if (!["MATCH", "STALE", "UNAVAILABLE", "CURRENT"].includes(state))
    throw new Error("Invalid inspection state.");
  return String(state);
}
export async function reconcileStock(s: Scope, serverId: string) {
  await verifyOnline(s);
  const r = await api.get("/sync/inventory/reconciliation", {
    params: { businessId: s.businessId, serverId },
  });
  assertScope(s, true);
  // Server response is displayed only; no inventory mutation.
  const result = r.data.data;
  if (
    !result ||
    result.serverId !== serverId ||
    result.readOnly !== true ||
    !["REVIEW_REQUIRED", "OBSERVED_CHAIN_MATCHES"].includes(result.status) ||
    !Array.isArray(result.issues)
  )
    throw new Error("Invalid inventory evidence.");
  return result as unknown;
}
export async function syncReadOnly() {
  const s = captureScope();
  const rows = await pullWorkspace(s);
  return {
    success: rows.every((r) => r.state === "COMPLETE"),
    syncedCount: rows
      .filter((r) => r.state === "COMPLETE")
      .reduce((a, r) => a + r.count, 0),
    failedCount: rows.filter((r) => r.state !== "COMPLETE").length,
    syncedAt: new Date().toISOString(),
  };
}

// Explicit approval is durable and does not upload anything.
export async function approveOne(s: Scope, id: string) {
  return exclusive(async () => {
    if (!testWritesEnabled())
      throw new Error("Local test writes are disabled.");
    await verifyOnline(s);
    await store.transition(s, id, "DRAFT", "READY");
  });
}
// Recover uncertain requests first, never resend one automatically. Only READY
// requests previously approved by the owner may be submitted.
let batchBusy = false;
export async function processApproved(
  s: Scope,
  stillAllowed: () => boolean = () => true,
) {
  if (batchBusy) throw new Error("Approved queue already running.");
  batchBusy = true;
  try {
    if (!testWritesEnabled())
      throw new Error("Local test writes are disabled.");
    await verifyOnline(s);
    let completed = 0;
    for (let i = 0; i < 20; i++) {
      assertScope(s, true);
      if (!stillAllowed()) return { completed, status: "STOPPED" as const };
      const next = nextApproved(await store.list(s));
      if (!next) return { completed, status: "COMPLETE" as const };
      if (!stillAllowed()) return { completed, status: "STOPPED" as const };
      const result =
        next.action === "RECOVER"
          ? await recoverOne(s, next.id)
          : await submitOne(s, next.id, false);
      if (result.kind !== "committed")
        return { completed, status: "REVIEW" as const };
      completed++;
    }
    return { completed, status: "LIMIT" as const };
  } finally {
    batchBusy = false;
  }
}
