"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import { AutoSnapshotPreference } from "./AutoSnapshotRefresh";
import { Button } from "@/components/ui/button";
import {
  entities,
  master,
  writable,
  object,
  type Entity,
  type Operation,
  type RecordSnapshot,
} from "@/libs/offline/v2/protocol";
import type { SnapshotSummary } from "@/libs/offline/v2/report";
import {
  captureScope,
  assertScope,
  store,
  type Entry,
  type Snapshot,
} from "@/libs/offline/v2/store";
import { draftDocument } from "@/libs/offline/v2/financial-draft";
import {
  approveOne,
  processApproved,
  inspectSnapshot,
  pullWorkspace,
  reconcileStock,
  recoverOne,
  stageChange,
  submitOne,
  testWritesEnabled,
} from "@/libs/offline/v2/engine";

const titles: Record<Entity, string> = {
  CATEGORY: "Categories",
  SUB_CATEGORY: "Subcategories",
  PRODUCT: "Products",
  CUSTOMER: "Customers",
  SUPPLIER: "Suppliers",
  PURCHASE: "Purchases",
  SUPPLIER_PAYMENT: "Supplier payments",
  SALE: "Sales",
  CUSTOMER_PAYMENT: "Customer payments",
  EXPENSE: "Expenses",
  STOCK: "Stock movements",
  SETTINGS: "Settings",
};
function label(r: RecordSnapshot) {
  const f = r.fields;
  return String(
    f.name ??
      f.title ??
      f.saleNo ??
      f.purchaseNo ??
      f.expenseNo ??
      f.referenceNo ??
      r.serverId,
  );
}
function fmt(value: unknown) {
  return value === null
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
}
function Workspace() {
  const mode = useOfflineSessionStore((s) => s.mode);
  const [entity, setEntity] = useState<Entity>("PRODUCT"),
    [offset, setOffset] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [queue, setQueue] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<SnapshotSummary | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [selected, setSelected] = useState<RecordSnapshot | null>(null);
  const [operation, setOperation] = useState<Operation>("CREATE");
  const [payload, setPayload] = useState("{}");
  const [legacyNote, setLegacyNote] = useState("");
  const [recovery, setRecovery] = useState("");
  const lock = useRef(false);
  const key = useAuthStore((s) =>
    JSON.stringify([s.user?.id, s.user?.currentBusiness]),
  );
  const canWrite = testWritesEnabled(),
    online = mode === "online";
  const refresh = useCallback(async () => {
    const s = captureScope();
    const rows = await store.snapshot(s, entity, 50, offset);
    const entries = await store.list(s);
    assertScope(s);
    setSnapshot(rows);
    setQueue(entries);
    setSummary(null);
  }, [entity, offset]);
  useEffect(() => {
    let live = true;
    setSnapshot(null);
    setSummary(null);
    setSelected(null);
    setRecovery("");
    const s = (() => {
      try {
        return captureScope();
      } catch {
        return null;
      }
    })();
    if (!s) return;
    void Promise.all([store.snapshot(s, entity, 50, offset), store.list(s)])
      .then(([r, q]) => {
        if (live) {
          setSnapshot(r);
          setQueue(q);
        }
      })
      .catch(() => {
        if (live) setMessage("Local workspace unavailable.");
      });
    return () => {
      live = false;
    };
  }, [entity, offset, key]);
  useEffect(() => {
    const onRefresh = () => {
      if (!lock.current) void refresh().catch(() => setMessage("Local refresh unavailable."));
    };
    window.addEventListener("onehub:sync2-refresh", onRefresh);
    return () => window.removeEventListener("onehub:sync2-refresh", onRefresh);
  }, [refresh]);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Operation did not complete.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function choose(e: Entity) {
    setEntity(e);
    setOffset(0);
    setSelected(null);
    setOperation("CREATE");
    setPayload("{}");
  }
  function draft(op: Operation) {
    setOperation(op);
    if (op === "CREATE")
      setPayload(
        entity === "CATEGORY"
          ? JSON.stringify(
              { name: "", description: "", isActive: true },
              null,
              2,
            )
          : entity === "EXPENSE"
            ? JSON.stringify(
                {
                  title: "",
                  category: "Miscellaneous",
                  amount: 0,
                  paymentMethod: "CASH",
                  expenseDate: new Date().toISOString().slice(0, 10),
                },
                null,
                2,
              )
            : "{}",
      );
    else if (selected)
      setPayload(
        op === "UPDATE"
          ? JSON.stringify(
              {
                serverId: selected.serverId,
                expectedRevision: selected.revision,
                patch: {},
              },
              null,
              2,
            )
          : JSON.stringify(
              {
                serverId: selected.serverId,
                expectedRevision: selected.revision,
              },
              null,
              2,
            ),
      );
  }
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4 text-card-foreground">
      <div>
        <h2 className="text-xl font-semibold">Offline workspace</h2>
        <p className="text-sm text-muted-foreground">
          Last downloaded server records, scoped to this account and business.
          Unconfirmed drafts are not sales, stock adjustments or payments.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!online || busy}
          onClick={() =>
            void run(async () => {
              const result = await pullWorkspace(captureScope(), setMessage);
              setMessage(
                result
                  .map(
                    (r) =>
                      titles[r.entity] + ": " + r.state + " (" + r.count + ")",
                  )
                  .join(" · "),
              );
            })
          }
        >
          Download workspace
        </Button>
        <Button
          disabled={busy}
          variant="outline"
          onClick={() =>
            void run(async () => {
              setMessage("Local records refreshed.");
            })
          }
        >
          Refresh local
        </Button>
        <Button
          disabled={!online || busy}
          variant="outline"
          onClick={() =>
            void run(async () => {
              const { getDatabase } =
                await import("@/libs/offline/api/database");
              const db = await getDatabase();
              const r = await db.query(
                "SELECT status,COUNT(*) AS n FROM sync_queue GROUP BY status",
              );
              setLegacyNote(
                (r.values ?? [])
                  .map((x) => String(x.status) + ": " + String(x.n))
                  .join(" · ") || "No legacy queue entries.",
              );
            })
          }
        >
          Check legacy queue
        </Button>
      </div>
      <AutoSnapshotPreference />
      {legacyNote && (
        <p className="text-sm text-amber-700">
          {legacyNote} — legacy records are not replayed.
        </p>
      )}
      {message && (
        <p
          role="status"
          className="break-words rounded-xl bg-muted p-3 text-sm"
        >
          {message}
        </p>
      )}
      <label className="block text-sm font-medium">
        Module
        <select
          disabled={busy}
          value={entity}
          onChange={(e) => choose(e.target.value as Entity)}
          className="mt-1 block w-full rounded-lg border bg-background p-2"
        >
          {entities.map((e) => (
            <option key={e} value={e}>
              {titles[e]}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted-foreground">
        {snapshot?.state === "COMPLETE"
          ? snapshot.count +
            " records in last scan · " +
            new Date(snapshot.completedAt ?? "").toLocaleString()
          : "No accessible completed snapshot. Download while online."}
      </p>
      {snapshot?.state === "COMPLETE" && (
        <>
          <p className="text-xs text-muted-foreground">
            Scans are bounded and per-page consistent, not a single
            point-in-time audit. Absence is not deletion.
          </p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void (async () => {
                try {
                  setSummary(await store.summary(captureScope(), entity));
                } catch {
                  setMessage("Snapshot summary unavailable.");
                }
              })()
            }
          >
            Calculate cached summary
          </Button>
          {summary && (
            <p className="rounded-lg bg-muted p-2 text-sm">
              Cached scan: {summary.active} included · {summary.excluded}{" "}
              inactive excluded
              {summary.amountMinor !== null
                ? " · recorded amount ₹" +
                  (summary.amountMinor / 100).toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                  })
                : summary.missingAmounts
                  ? " · incomplete monetary field(s)"
                  : ""}
              . Not a live ledger or audited report.
            </p>
          )}
          <div className="max-h-80 overflow-auto divide-y rounded-lg border">
            {snapshot.records.map((r) => (
              <button
                type="button"
                key={r.serverId}
                className="block w-full p-3 text-left hover:bg-muted"
                onClick={() => {
                  setSelected(r);
                  setRecovery("");
                }}
              >
                <span className="font-medium">{label(r)}</span>
                <span className="block text-xs text-muted-foreground">
                  {r.serverId}
                </span>
                {typeof r.fields.stock === "number" && (
                  <span className="block text-xs">Stock: {r.fields.stock}</span>
                )}
                {typeof r.fields.grandTotal === "number" && (
                  <span className="block text-xs">
                    Total: ₹{r.fields.grandTotal}
                  </span>
                )}
              </button>
            ))}
            {!snapshot.records.length && (
              <p className="p-3 text-sm">No records in this scan.</p>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy || offset === 0}
              onClick={() => setOffset((n) => Math.max(0, n - 50))}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={busy || offset + 50 >= snapshot.count}
              onClick={() => setOffset((n) => n + 50)}
            >
              Next
            </Button>
          </div>
        </>
      )}
      {selected && (
        <div className="rounded-xl border p-3 space-y-2">
          <h3 className="font-semibold">{label(selected)}</h3>
          <dl className="space-y-1 text-sm">
            {Object.entries(selected.fields).map(([k, v]) => (
              <div
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2"
                key={k}
              >
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0 break-words">{fmt(v)}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy || !online}
              onClick={() =>
                void run(async () => {
                  setRecovery(
                    await inspectSnapshot(
                      captureScope(),
                      selected.entity,
                      selected.serverId,
                      selected.revision,
                    ),
                  );
                })
              }
            >
              Inspect server revision
            </Button>
            {selected.entity === "PRODUCT" && (
              <Button
                disabled={busy || !online}
                variant="outline"
                onClick={() =>
                  void run(async () => {
                    setRecovery(
                      JSON.stringify(
                        await reconcileStock(captureScope(), selected.serverId),
                        null,
                        2,
                      ),
                    );
                  })
                }
              >
                Check inventory
              </Button>
            )}
            {canWrite && master(selected.entity) && (
              <>
                <Button variant="outline" onClick={() => draft("UPDATE")}>
                  Draft update
                </Button>
                <Button variant="outline" onClick={() => draft("DELETE")}>
                  Draft deactivation
                </Button>
              </>
            )}
          </div>
          {recovery && (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">
              {recovery}
            </pre>
          )}
        </div>
      )}
      <div className="space-y-2 rounded-xl border p-3">
        <h3 className="font-semibold">
          Durable outbox ({queue.filter((x) => x.state !== "COMMITTED").length}{" "}
          outstanding)
        </h3>
        <p className="text-xs text-muted-foreground">
          Original requests and receipts are retained. Do not re-enter an
          uncertain sale or payment.
        </p>
        {canWrite && online && (
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => {
              if (
                window.confirm(
                  "Recover uncertain receipts and submit only previously approved requests to the LOCAL test backend?",
                )
              )
                void run(async () => {
                  const r = await processApproved(captureScope());
                  setMessage(
                    "Queue: " +
                      r.status +
                      "; confirmed " +
                      r.completed +
                      ". Download current snapshots.",
                  );
                });
            }}
          >
            Process approved queue
          </Button>
        )}
        {!canWrite && process.env.NEXT_PUBLIC_ONEHUB_INTERNAL_APK === "true" && (
          <p className="text-sm">Internal preview: upload is disabled. Retained drafts are not confirmed transactions.</p>
        )}
        {queue.length === 0 && (
          <p className="text-sm">No new-format requests.</p>
        )}
        {queue.map((entry) => (
          <div
            className="space-y-1 border-t pt-2 text-sm"
            key={entry.change.id}
          >
            <p className="font-medium">
              {titles[entry.change.entity]} · {entry.change.operation} ·{" "}
              {entry.state}
            </p>
            <p className="break-all text-xs">{entry.change.id}</p>
            {entry.reason && <p>{entry.reason}</p>}
            {entry.receipt && (
              <p className="break-all">
                Server record: {entry.receipt.serverId}
              </p>
            )}
            {(entry.change.entity === "SALE" ||
              entry.change.entity === "PURCHASE") && (
              <details>
                <summary className="cursor-pointer">
                  Provisional document (not a tax invoice)
                </summary>
                <pre className="whitespace-pre-wrap break-all text-xs">
                  {draftDocument(entry)}
                </pre>
              </details>
            )}
            {canWrite && online && entry.state === "DRAFT" && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => {
                  if (
                    window.confirm(
                      "Approve this exact immutable draft for later LOCAL test submission?",
                    )
                  )
                    void run(async () => {
                      await approveOne(captureScope(), entry.change.id);
                      setMessage(
                        "Approved; not uploaded. READY for controlled sync.",
                      );
                    });
                }}
              >
                Approve for sync
              </Button>
            )}
            <details>
              <summary className="cursor-pointer">Original request</summary>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(entry.change.data, null, 2)}
              </pre>
            </details>
            {canWrite && online && entry.state === "ATTEMPTED" && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  void run(async () => {
                    const result = await recoverOne(
                      captureScope(),
                      entry.change.id,
                    );
                    setMessage(
                      result.kind === "committed"
                        ? "Receipt confirmed; download fresh snapshots."
                        : result.kind === "blocked"
                          ? "Blocked: " + result.reason
                          : "Not observed; original request retained. Nothing was uploaded.",
                    );
                  })
                }
              >
                Check receipt only
              </Button>
            )}
            {canWrite &&
              online &&
              ["DRAFT", "READY", "ATTEMPTED"].includes(entry.state) && (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => {
                    if (
                      window.confirm(
                        entry.state === "ATTEMPTED"
                          ? "Verify the ledger first. Recover and, if not observed, retry the exact original request on your LOCAL test backend?"
                          : "Submit this original draft to your LOCAL test backend?",
                      )
                    )
                      void run(async () => {
                        const result = await submitOne(
                          captureScope(),
                          entry.change.id,
                          entry.state === "ATTEMPTED",
                        );
                        setMessage(
                          result.kind === "committed"
                            ? "Server receipt confirmed. Download fresh snapshots."
                            : result.kind === "blocked"
                              ? "Blocked for manual review: " + result.reason
                              : "Not acknowledged; keep original request.",
                        );
                      });
                  }}
                >
                  {entry.state === "ATTEMPTED"
                    ? "Recover / retry original"
                    : "Submit test draft"}
                </Button>
              )}
          </div>
        ))}
      </div>
      {canWrite && writable(entity) && (
        <div className="space-y-2 rounded-xl border border-amber-300 p-3">
          <h3 className="font-semibold">Local test draft</h3>
          <p className="text-xs text-muted-foreground">
            Developer payload editor for Phase 13 contract testing only. Use
            server IDs and exact expected monetary totals. This does not replace
            normal ERP forms or create a local invoice.
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => draft("CREATE")}
            >
              Create draft
            </Button>
            <span className="self-center text-sm">{operation}</span>
          </div>
          <textarea
            aria-label="Canonical change data"
            className="min-h-40 w-full rounded-lg border bg-background p-2 font-mono text-xs"
            value={payload}
            disabled={busy}
            onChange={(e) => setPayload(e.target.value)}
          />
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const data: unknown = JSON.parse(payload);
                if (!object(data) || !writable(entity))
                  throw new Error("JSON object required.");
                const change = await stageChange(
                  captureScope(),
                  entity,
                  operation,
                  data,
                );
                setMessage("Stored draft " + change.id + "; not submitted.");
                setPayload("{}");
              })
            }
          >
            Save draft to device
          </Button>
        </div>
      )}
    </section>
  );
}
export default function OfflineWorkspace() {
  const user = useAuthStore((s) => s.user);
  const [native, setNative] = useState(false);
  useEffect(() => setNative(Capacitor.isNativePlatform()), []);
  if (!native)
    return (
      <p className="rounded-xl border p-4 text-sm">
        Native Android SQLite is required for offline workspace downloads.
      </p>
    );
  if (user?.role !== "OWNER" || user.appLockEnabled)
    return (
      <p className="rounded-xl border p-4 text-sm">
        Owner verification and an unlocked session are required for this offline
        candidate.
      </p>
    );
  return <Workspace key={JSON.stringify([user.id, user.currentBusiness])} />;
}
