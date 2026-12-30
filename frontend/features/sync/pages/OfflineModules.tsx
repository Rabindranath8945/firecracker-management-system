"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  captureScope,
  assertScope,
  store,
  type Entry,
} from "@/libs/offline/v2/store";
import { stageChange, offlineDraftsEnabled } from "@/libs/offline/v2/engine";
import {
  moduleFields,
  itemFields,
  moduleTitles,
  isModuleWrite,
  isMasterModule,
  isInvoice,
  requiredSnapshots,
  prepareModule,
  type Field,
  type ModuleEntity,
  type ModuleWrite,
  type Views,
} from "@/libs/offline/v2/module-contract";
import {
  calculateExpected,
  draftSnapshots,
  pendingSummary,
  draftDocument,
  type Totals,
} from "@/libs/offline/v2/financial-draft";
import {
  selectedRecord,
  cachedPartyBalance,
  partyHistory,
  type Screen,
} from "@/libs/offline/v2/screen-contract";
import OfflineExistingForm from "./OfflineExistingForm";
import { summarize, cashSaleSummary } from "@/libs/offline/v2/report";
import type {
  Entity,
  JsonObject,
  Operation,
  RecordSnapshot,
} from "@/libs/offline/v2/protocol";

type View = ModuleEntity | "ACCOUNTS" | "REPORTS";
const display = (value: unknown) =>
  value == null
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value, null, 2)
      : String(value);
const rowName = (r: RecordSnapshot) =>
  String(
    r.fields.name ??
      r.fields.title ??
      r.fields.productCode ??
      r.fields.purchaseNo ??
      r.fields.saleNo ??
      r.fields.expenseNo ??
      r.fields.referenceNo ??
      r.serverId,
  );
const fieldValue = (value: unknown) =>
  value === null || value === undefined ? "" : String(value);
const financial: ModuleEntity[] = [
  "SALE",
  "PURCHASE",
  "CUSTOMER_PAYMENT",
  "SUPPLIER_PAYMENT",
  "EXPENSE",
];
const viewsList: View[] = [
  "PRODUCT",
  "STOCK",
  "CUSTOMER",
  "SUPPLIER",
  "PURCHASE",
  "SUPPLIER_PAYMENT",
  "SALE",
  "CUSTOMER_PAYMENT",
  "EXPENSE",
  "ACCOUNTS",
  "REPORTS",
  "SETTINGS",
];
const control = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";
function label(v: View) {
  return v === "ACCOUNTS"
    ? "Accounts & ledger"
    : v === "REPORTS"
      ? "Cached reports"
      : moduleTitles[v];
}
function formSeed(e: ModuleWrite, target?: RecordSnapshot): JsonObject {
  const out: JsonObject = {};
  for (const f of moduleFields[e]) {
    const v = target?.fields[f.key];
    if (v !== undefined && (v !== null || f.nullable)) out[f.key] = v;
    else if (!target) {
      if (f.kind === "bool") out[f.key] = true;
      else if (f.kind === "date" && f.required) {
        const d = new Date();
        out[f.key] = [
          d.getFullYear(),
          String(d.getMonth() + 1).padStart(2, "0"),
          String(d.getDate()).padStart(2, "0"),
        ].join("-");
      } else if (f.kind === "select" && f.options?.[0])
        out[f.key] = f.options[0];
      else if (
        (f.kind === "number" || f.kind === "money") &&
        f.min === 0 &&
        f.required
      )
        out[f.key] = 0;
    }
  }
  return out;
}
function FieldInput({
  field: f,
  value,
  set,
  views,
  disabled,
}: {
  field: Field;
  value: unknown;
  set: (value: unknown) => void;
  views: Views;
  disabled: boolean;
}) {
  if (f.kind === "bool")
    return (
      <label className="flex items-center gap-2 rounded border p-2 text-sm">
        <input
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          onChange={(e) => set(e.target.checked)}
        />
        {f.label}
      </label>
    );
  if (f.kind === "ref" || f.kind === "select") {
    const rows = f.ref ? (views[f.ref] ?? []) : [];
    const options =
      f.kind === "ref"
        ? rows
            .filter(
              (x) => x.fields.isActive === true && x.fields.isDeleted !== true,
            )
            .map((x) => [x.serverId, rowName(x)] as const)
        : (f.options ?? []).map((x) => [x, x] as const);
    const current = fieldValue(value),
      known = options.some((o) => o[0] === current);
    return (
      <label className="block text-sm font-medium">
        {f.label}
        {f.required ? " *" : ""}
        <select
          className={control}
          value={current}
          disabled={disabled}
          onChange={(e) =>
            set(e.target.value || (f.nullable ? null : undefined))
          }
        >
          <option value="">{f.required ? "Select…" : "None"}</option>
          {current && !known && (
            <option value={current} disabled>
              {current} (unavailable)
            </option>
          )}
          {options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label className="block text-sm font-medium">
      {f.label}
      {f.required ? " *" : ""}
      <input
        className={control}
        type={
          f.kind === "date"
            ? "date"
            : f.kind === "number" || f.kind === "money"
              ? "number"
              : "text"
        }
        step={
          f.kind === "money" ? "0.01" : f.kind === "number" ? "any" : undefined
        }
        min={f.min}
        max={f.kind === "number" || f.kind === "money" ? f.max : undefined}
        maxLength={f.kind === "text" ? f.max : undefined}
        value={fieldValue(value)}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          set(
            f.kind === "money" || f.kind === "number"
              ? v === ""
                ? undefined
                : Number(v)
              : f.kind === "date"
                ? v || undefined
                : v,
          );
        }}
      />
    </label>
  );
}
function DraftForm({
  entity,
  target,
  operation,
  views,
  screen,
  onClose,
  onSaved,
}: {
  entity: ModuleWrite;
  target: RecordSnapshot | undefined;
  operation: Operation;
  views: Views;
  screen: Screen | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<JsonObject>(() => {
    const seed = formSeed(entity, target);
    if (operation === "CREATE" && screen?.party) {
      if (entity === "CUSTOMER_PAYMENT") {
        seed.customerId = screen.party;
        if (screen.reference) seed.referenceSale = screen.reference;
      }
      if (entity === "SUPPLIER_PAYMENT") {
        seed.supplier = screen.party;
        seed.paymentType = screen.reference
          ? "CURRENT_PURCHASE"
          : "PREVIOUS_DUE";
        if (screen.reference) seed.referencePurchase = screen.reference;
      }
    }
    return seed;
  });
  const [lines, setLines] = useState<JsonObject[]>([{}]);
  const [productSearch, setProductSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  let totals: Totals | null = null,
    calculationError = "";
  if (isInvoice(entity))
    try {
      totals = calculateExpected(entity, { ...values, items: lines }, views);
    } catch (e) {
      calculationError =
        e instanceof Error ? e.message : "Calculation unavailable.";
    }
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false);
  function setField(key: string, value: unknown) {
    setValues((prev) => {
      const n = { ...prev };
      if (value === undefined) delete n[key];
      else n[key] = value;
      if (key === "category") n.subCategory = null;
      return n;
    });
    setConfirmed(false);
  }
  function setLine(index: number, key: string, value: unknown) {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line };
        if (value === undefined) delete next[key];
        else next[key] = value;
        if (key === "product") {
          const product = views.PRODUCT?.find((x) => x.serverId === value);
          if (entity === "SALE") {
            delete next.price;
            if (typeof product?.fields.sellingPrice === "number")
              next.price = product.fields.sellingPrice;
          }
          if (entity === "PURCHASE") {
            delete next.purchasePrice;
            delete next.sellingPrice;
            next.discount = 0;
            if (typeof product?.fields.purchasePrice === "number")
              next.purchasePrice = product.fields.purchasePrice;
            if (typeof product?.fields.sellingPrice === "number")
              next.sellingPrice = product.fields.sellingPrice;
          }
        }
        return next;
      }),
    );
    setConfirmed(false);
  }
  async function save() {
    if (lock.current || !confirmed) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const scope = captureScope();
      let body = Object.fromEntries(
        Object.entries(values).map(([k, v]) => [
          k,
          typeof v === "string" ? v.trim() : v,
        ]),
      );
      if (entity === "PRODUCT") {
        if (typeof body.unit === "string") body.unit = body.unit.toUpperCase();
        if (typeof body.hsnCode === "string")
          body.hsnCode = body.hsnCode.toUpperCase();
      }
      if (operation === "UPDATE" && target)
        body = Object.fromEntries(
          Object.entries(body).filter(([k, v]) => v !== target.fields[k]),
        );
      if (isInvoice(entity)) {
        if (!totals) throw new Error("Calculate valid totals first.");
        body = { ...body, items: lines, expected: totals };
      }
      if (operation === "DELETE") body = {};
      await stageChange(
        scope,
        entity,
        operation,
        prepareModule(entity, operation, body, target),
      );
      assertScope(scope);
      onSaved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Draft could not be saved.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">
        {operation === "DELETE"
          ? "Queue deactivation / deletion"
          : operation === "UPDATE"
            ? "Edit draft"
            : "New " + moduleTitles[entity] + " draft"}
      </h2>
      {operation === "DELETE" ? (
        <p className="text-sm">
          Request for {target ? rowName(target) : "record"}. The server record
          stays unchanged until accepted.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {moduleFields[entity].map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                value={values[f.key]}
                disabled={busy || (f.key === "subCategory" && !values.category)}
                views={
                  f.key === "subCategory"
                    ? {
                        ...views,
                        SUB_CATEGORY: (views.SUB_CATEGORY ?? []).filter(
                          (r) => r.fields.category === values.category,
                        ),
                      }
                    : views
                }
                set={(v) => setField(f.key, v)}
              />
            ))}
          </div>
          {isInvoice(entity) && (
            <>
              <h3 className="font-medium">Line items</h3>
              {entity === "SALE" && (
                <div className="space-y-2">
                  <input
                    className={control}
                    placeholder="Search product name or code"
                    aria-label="POS product search"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                  />
                  <select
                    aria-label="Product category"
                    className={control}
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="">All categories</option>
                    {(views.CATEGORY ?? [])
                      .filter((r) => r.fields.isActive === true)
                      .map((r) => (
                        <option key={r.serverId} value={r.serverId}>
                          {rowName(r)}
                        </option>
                      ))}
                  </select>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(views.PRODUCT ?? [])
                      .filter(
                        (p) =>
                          p.fields.isActive === true &&
                          p.fields.isDeleted !== true &&
                          typeof p.fields.sellingPrice === "number" &&
                          typeof p.fields.stock === "number" &&
                          p.fields.stock > 0 &&
                          (!categoryFilter ||
                            p.fields.category === categoryFilter) &&
                          [
                            rowName(p),
                            p.fields.productCode,
                            p.fields.barcode,
                          ].some(
                            (x) =>
                              typeof x === "string" &&
                              x
                                .toLowerCase()
                                .includes(productSearch.trim().toLowerCase()),
                          ),
                      )
                      .sort((a, b) => rowName(a).localeCompare(rowName(b)))
                      .slice(0, 24)
                      .map((p) => (
                        <Button
                          key={p.serverId}
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setLines((old) => {
                              const i = old.findIndex(
                                (x) => x.product === p.serverId,
                              );
                              if (i >= 0)
                                return old.map((x, j) =>
                                  j === i
                                    ? {
                                        ...x,
                                        quantity: Number(x.quantity ?? 0) + 1,
                                      }
                                    : x,
                                );
                              const empty = old.findIndex((x) => !x.product);
                              const item = {
                                product: p.serverId,
                                quantity: 1,
                                price: p.fields.sellingPrice,
                              };
                              return empty >= 0
                                ? old.map((x, j) => (j === empty ? item : x))
                                : old.length < 500
                                  ? [...old, item]
                                  : old;
                            });
                            setConfirmed(false);
                          }}
                        >
                          {rowName(p)} · ₹{String(p.fields.sellingPrice)} ·
                          Stock {String(p.fields.stock)} +
                        </Button>
                      ))}
                  </div>
                </div>
              )}
              {lines.map((line, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2"
                >
                  {itemFields[entity].map((f) => (
                    <FieldInput
                      key={f.key}
                      field={f}
                      value={line[f.key]}
                      disabled={
                        busy || (entity === "SALE" && f.key === "price")
                      }
                      views={views}
                      set={(v) => setLine(index, f.key, v)}
                    />
                  ))}
                  <Button
                    disabled={busy || lines.length === 1}
                    variant="outline"
                    onClick={() => {
                      setLines((old) => old.filter((_, i) => i !== index));
                      setConfirmed(false);
                    }}
                  >
                    Remove item
                  </Button>
                </div>
              ))}
              <Button
                disabled={busy || lines.length >= 500}
                variant="outline"
                onClick={() => {
                  setLines((old) => [...old, {}]);
                  setConfirmed(false);
                }}
              >
                Add item
              </Button>
              <div className="rounded-lg border p-3 text-sm">
                <p className="font-medium">
                  Estimated totals (downloaded GST and prices)
                </p>
                {totals ? (
                  <dl className="grid grid-cols-2 gap-2">
                    {Object.entries(totals).map(([name, value]) => (
                      <div key={name}>
                        <dt>{name}</dt>
                        <dd className="font-semibold">₹{value.toFixed(2)}</dd>
                      </div>
                    ))}
                    <div>
                      <dt>Estimated due</dt>
                      <dd>
                        ₹
                        {Math.max(
                          0,
                          totals.grandTotal - Number(values.paidAmount ?? 0),
                        ).toFixed(2)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p role="status">{calculationError}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  Server recalculates on submission. No official invoice or
                  stock update until accepted.
                </p>
              </div>
            </>
          )}
        </>
      )}
      <label className="flex gap-2 text-sm">
        <input
          type="checkbox"
          disabled={busy}
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I verified the details of this request. It will be saved as an
        unconfirmed draft only.
      </label>
      {message && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          disabled={busy || !confirmed || (isInvoice(entity) && !totals)}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save draft"}
        </Button>
        <Button disabled={busy} variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
function pendingCashLabel(queue:Entry[]){
 let total=0;
 for(const entry of queue){
  if(entry.state==="COMMITTED"||entry.state==="BLOCKED"||entry.change.entity!=="SALE")continue;
  const d=entry.change.data;
  if(d.paymentMethod==="MIXED"){
   const p=d.payment;
   if(!p||typeof p!=="object"||Array.isArray(p))return "Unavailable";
   const v=(p as JsonObject).cash;
   if(typeof v!=="number"||!Number.isFinite(v)||v<0)return "Unavailable";
   total+=Math.round(v*100);
  }else if(d.paymentMethod==="CASH"){
   if(typeof d.paidAmount!=="number"||!Number.isFinite(d.paidAmount)||d.paidAmount<0)return "Unavailable";
   total+=Math.round(d.paidAmount*100);
  }else if(!["UPI","CARD","BANK","CREDIT"].includes(String(d.paymentMethod)))return "Unavailable";
  if(!Number.isSafeInteger(total))return "Unavailable";
 }
 return "₹"+(total/100).toFixed(2);
}
function CachedCash({rows}:{rows:RecordSnapshot[]|undefined}){
 let cash:ReturnType<typeof cashSaleSummary>|null=null;
 try{if(rows)cash=cashSaleSummary(rows.map(r=>r.fields));}catch{/* Display unavailable rather than zero. */}
 return <div className="rounded border p-3 text-sm"><p className="font-medium">Cash received at sale</p><p className="text-xl font-semibold">{cash?.amountMinor!=null?"₹"+(cash.amountMinor/100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}):"Unavailable"}</p><p className="text-xs text-muted-foreground">{cash?.missingAmounts?cash.missingAmounts+" sale(s) have missing or inconsistent tender data. ":""}Downloaded sales only; excludes separately recorded customer collections and unconfirmed drafts. Not cash in hand.</p></div>;
}
function CachedOverview({
  views,
  stamps,
  kind,
}: {
  views: Views;
  stamps: Partial<Record<Entity, string>>;
  kind: "ACCOUNTS" | "REPORTS";
}) {
  return (
    <section className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Downloaded records only. Different entity scans may cover different
        times. These figures are not a reconciled ledger, GST return, cash
        balance or profit report. Pending drafts are excluded.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {financial.map((e) => {
          const rows = views[e];
          let sum: ReturnType<typeof summarize> | null = null;
          try {
            if (rows)
              sum = summarize(
                e,
                rows.map((x) => x.fields),
              );
          } catch {
            /* Unrepresentable amount; display unavailable. */
          }
          return (
            <div className="rounded-xl border bg-card p-4" key={e}>
              <h3 className="font-medium">{moduleTitles[e]}</h3>
              <p className="text-xs text-muted-foreground">
                Recorded amount (not net balance)
              </p>
              <p className="text-xl font-bold">
                {sum?.amountMinor != null
                  ? "₹" +
                    (sum.amountMinor / 100).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                  : "Unavailable"}
              </p>
              <p className="text-xs text-muted-foreground">
                {sum
                  ? sum.active +
                    " included · " +
                    sum.excluded +
                    " inactive · " +
                    sum.missingAmounts +
                    " missing amount(s)"
                  : "Download required."}
              </p>
              {e === "SALE" && <CachedCash rows={rows} />}
              {stamps[e] && (
                <p className="text-xs">
                  {new Date(stamps[e] as string).toLocaleString()}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {kind === "ACCOUNTS" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(["CUSTOMER", "SUPPLIER"] as const).map((e) => {
            const balance = cachedPartyBalance(e, views[e]);
            return (
              <div key={e} className="rounded border p-3">
                <p className="font-medium">
                  {e === "CUSTOMER"
                    ? "Recorded receivables"
                    : "Recorded supplier dues"}
                </p>
                <p>
                  {balance === null
                    ? "Unavailable"
                    : "₹" + (balance / 100).toFixed(2)}
                </p>
                <p className="text-xs text-muted-foreground">
                  Downloaded party balances, including inactive records. Not a
                  reconciled ledger.
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
export default function OfflineModules({
  initial,
  initialCreate = false,
  screen,
}: {
  initial: View;
  initialCreate?: boolean;
  screen?: Screen;
}) {
  const router = useRouter();
  const entity = initial;
  const [views, setViews] = useState<Views>({});
  const [stamps, setStamps] = useState<Partial<Record<Entity, string>>>({});
  const [queue, setQueue] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<RecordSnapshot>();
  const [draft, setDraft] = useState<Operation>();
  const [extended, setExtended] = useState(false);
  const [version, setVersion] = useState(0);
  const scopeRef = useRef(0);
  const openedInitial = useRef(false);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const marker = ++scopeRef.current;
    setLoading(true);
    setViews({});
    setStamps({});
    setQueue([]);
    setError("");
    setSelected(undefined);
    setDraft(undefined);
    setExtended(false);
    setPage(0);
    void (async () => {
      const scope = captureScope();
      const needed: Entity[] =
        entity === "ACCOUNTS"
          ? [...financial, "CUSTOMER", "SUPPLIER"]
          : entity === "REPORTS"
            ? financial
            : screen?.readOnly
              ? [entity]
              : isModuleWrite(entity)
                ? draftSnapshots(entity, requiredSnapshots(entity))
                : [entity];
      const extras: Entity[] =
        entity === "SALE" && !screen?.readOnly
          ? ["CATEGORY"]
          : entity === "CUSTOMER"
            ? ["SALE", "CUSTOMER_PAYMENT"]
            : entity === "SUPPLIER"
              ? ["PURCHASE", "SUPPLIER_PAYMENT"]
              : [];
      const result = await store.moduleViews(scope, [
        ...new Set<Entity>([...needed, ...extras]),
      ]);
      const q = await store.list(scope);
      assertScope(scope);
      if (marker !== scopeRef.current) return;
      setViews(result.views);
      setStamps(result.stamps);
      setQueue(q);
      const issues = Object.entries(result.errors)
        .filter(([k]) => !extras.includes(k as Entity))
        .map(([, message]) => message);
      if (issues.length) setError(issues.join(" · "));
    })()
      .catch((e) => {
        if (marker === scopeRef.current)
          setError(e instanceof Error ? e.message : "Local data unavailable.");
      })
      .finally(() => {
        if (marker === scopeRef.current) setLoading(false);
      });
    return () => {
      scopeRef.current++;
    };
  }, [entity, version, screen]);
  useEffect(() => {
    if (loading || openedInitial.current || entity !== initial) return;
    if (entity === "ACCOUNTS" || entity === "REPORTS") return;
    openedInitial.current = true;
    const rows = views[entity];
    if (screen?.id) {
      const row = selectedRecord(rows, screen.id);
      if (!row) {
        setNotice("Requested record was not found in this workspace snapshot.");
        return;
      }
      setSelected(row);
      if (
        screen.intent === "edit" &&
        !screen.readOnly &&
        !error &&
        isMasterModule(entity) &&
        offlineDraftsEnabled()
      )
        setDraft("UPDATE");
    } else if (entity === "SETTINGS" && rows?.length === 1) {
      setSelected(rows[0]);
    } else if (
      !error &&
      initialCreate &&
      !screen?.readOnly &&
      !screen?.issue &&
      isModuleWrite(entity) &&
      offlineDraftsEnabled()
    )
      setDraft("CREATE");
  }, [loading, error, initialCreate, entity, initial, screen, views]);
  let pending: ReturnType<typeof pendingSummary> | null = null;
  try {
    pending = pendingSummary(queue);
  } catch {
    /* Display unavailable for invalid old drafts. */
  }
  const recordEntity =
    entity !== "ACCOUNTS" && entity !== "REPORTS" ? entity : undefined;
  const records = recordEntity ? views[recordEntity] : undefined;
  const filtered = (records ?? [])
    .filter((r) =>
      [
        rowName(r),
        r.fields.barcode,
        r.fields.mobile,
        r.fields.productCode,
        r.fields.customerCode,
        r.fields.supplierCode,
      ].some(
        (v) =>
          typeof v === "string" &&
          v.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    )
    .sort((a, b) => rowName(a).localeCompare(rowName(b)));
  const outstanding = queue.filter(
    (q) => recordEntity === q.change.entity && q.state !== "COMMITTED",
  );
  const canDraft =
    recordEntity !== undefined &&
    isModuleWrite(recordEntity) &&
    offlineDraftsEnabled() &&
    !screen?.readOnly &&
    !screen?.issue &&
    !error &&
    !loading;
  function choose(v: View) {
    const paths: Record<View, string> = {
      PRODUCT: "/products",
      STOCK: "/stock",
      CUSTOMER: "/customers",
      SUPPLIER: "/suppliers",
      PURCHASE: "/purchases",
      SUPPLIER_PAYMENT: "/payments?kind=supplier",
      SALE: "/sales",
      CUSTOMER_PAYMENT: "/payments",
      EXPENSE: "/expenses",
      ACCOUNTS: "/accounts",
      REPORTS: "/reports",
      SETTINGS: "/settings",
    };
    if (v !== entity) router.push(paths[v]);
  }
  function saved() {
    setNotice(
      "Draft saved locally. No server record or stock changed. Reconnect and review the outbox.",
    );
    setDraft(undefined);
    reload();
  }
  const summary = (() => {
    try {
      return screen?.readOnly && recordEntity && records
        ? summarize(
            recordEntity,
            records.map((r) => r.fields),
          )
        : null;
    } catch {
      return null;
    }
  })();
  const paymentLink = (r: RecordSnapshot) => {
    const supplier = recordEntity === "SUPPLIER" || recordEntity === "PURCHASE";
    const party =
      recordEntity === "CUSTOMER" || recordEntity === "SUPPLIER"
        ? r.serverId
        : recordEntity === "SALE"
          ? r.fields.customer
          : recordEntity === "PURCHASE"
            ? r.fields.supplier
            : null;
    if (typeof party !== "string" || !/^[a-f0-9]{24}$/i.test(party))
      return null;
    const qs = new URLSearchParams({
      kind: supplier ? "supplier" : "customer",
      action: "new",
      party,
    });
    if (recordEntity === "SALE" || recordEntity === "PURCHASE")
      qs.set("reference", r.serverId);
    return "/payments?" + qs.toString();
  };
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4 pb-12">
      <header className="flex flex-wrap items-center gap-2">
        <div className="flex-1">
          <h1 className="text-xl font-bold">
            {screen?.title ?? label(entity)}
          </h1>
          <p className="text-sm text-muted-foreground">
            Verified workspace · downloaded data only
          </p>
        </div>
        <Button variant="outline" onClick={() => router.push("/dashboard")}>
          Dashboard / queue
        </Button>
      </header>
      <label className="block text-sm font-medium">
        Module
        <select
          className={control}
          value={entity}
          disabled={!!draft}
          onChange={(e) => choose(e.target.value as View)}
        >
          {viewsList.map((v) => (
            <option key={v} value={v}>
              {label(v)}
            </option>
          ))}
        </select>
      </label>
      {entity === "REPORTS" && !screen?.issue && (
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["Customers", "/reports/customers"],
              ["Expenses", "/reports/expenses"],
              ["Profit (online)", "/reports/profit"],
              ["Purchases", "/reports/purchases"],
              ["Sales", "/reports/sales"],
              ["Stock", "/reports/stock"],
              ["Suppliers", "/reports/suppliers"],
            ] as const
          ).map(([name, path]) => (
            <Button
              key={path}
              variant="outline"
              onClick={() => router.push(path)}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
      {entity === "SETTINGS" && !screen?.section && (
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["Business", "/settings/business"],
              ["Invoice", "/settings/invoice"],
              ["Number series", "/settings/number-series"],
              ["Preferences", "/settings/preferences"],
              ["Tax", "/settings/tax"],
              ["Offline queue", "/settings/offline"],
            ] as const
          ).map(([name, path]) => (
            <Button
              key={path}
              variant="outline"
              onClick={() => router.push(path)}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
      {screen?.issue && (
        <p role="status" className="rounded border p-3 text-sm">
          {screen.issue}
        </p>
      )}
      {loading && <p>Loading local snapshot…</p>}
      {error && (
        <p role="alert" className="rounded border p-3 text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded border p-3 text-sm">
          {notice}
        </p>
      )}
      {!loading &&
        !screen?.issue &&
        (entity === "ACCOUNTS" || entity === "REPORTS") && (
          <CachedOverview views={views} stamps={stamps} kind={entity} />
        )}
      {!loading && pending && (!screen?.readOnly || entity === "ACCOUNTS") && (
        <section className="rounded-lg border p-3 text-sm">
          <h3 className="font-semibold">
            Unconfirmed activity (separate from downloaded balances)
          </h3>
          <p>
            Sales ₹{(pending.sales / 100).toFixed(2)} · Purchases ₹
            {(pending.purchases / 100).toFixed(2)} · Expenses ₹
            {(pending.expenses / 100).toFixed(2)}
          </p>
          <p>Unconfirmed sale cash (entered) {pendingCashLabel(queue)}</p>
          <p>
            Customer payments ₹{(pending.customerPayments / 100).toFixed(2)} ·
            Supplier payments ₹{(pending.supplierPayments / 100).toFixed(2)}
          </p>
          <p>
            {pending.uncertain} awaiting receipt · {pending.blocked} blocked. No
            tentative purchases added to stock.
          </p>
        </section>
      )}
      {recordEntity && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={loading || !!draft}
              variant="outline"
              onClick={reload}
            >
              Refresh local
            </Button>
            {canDraft && (
              <Button
                disabled={!!draft}
                onClick={() => {
                  setSelected(undefined);
                  setDraft("CREATE");
                }}
              >
                New draft
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {stamps[recordEntity]
              ? "Downloaded " +
                new Date(stamps[recordEntity] as string).toLocaleString()
              : "No accessible completed snapshot"}{" "}
            · {records?.length ?? 0} records
          </p>
          {!offlineDraftsEnabled() && isModuleWrite(recordEntity) && (
            <p className="text-sm">
              Draft entry is disabled for this build.
            </p>
          )}
          {screen?.readOnly && recordEntity === "SALE" && !loading && <CachedCash rows={records} />}
          {summary && (
            <p className="rounded border p-3 text-sm">
              {summary.active} records included · {summary.excluded} inactive
              {summary.amountMinor !== null
                ? " · Recorded amount ₹" +
                  (summary.amountMinor / 100).toFixed(2)
                : ""}
              . Cached totals are not a reconciled ledger.
            </p>
          )}
          {draft &&
            draft !== "DELETE" &&
            (recordEntity === "CUSTOMER" ||
              recordEntity === "SUPPLIER" ||
              recordEntity === "EXPENSE") && (
              <Button
                variant="outline"
                onClick={() => {
                  if (
                    window.confirm(
                      "Change form layout? Unsaved fields are discarded.",
                    )
                  )
                    setExtended((v) => !v);
                }}
              >
                {extended ? "Use existing form" : "Use extended draft form"}
              </Button>
            )}
          {draft &&
            isModuleWrite(recordEntity) &&
            !screen?.readOnly &&
            (!extended &&
            (recordEntity === "CUSTOMER" ||
              recordEntity === "SUPPLIER" ||
              recordEntity === "EXPENSE") &&
            draft !== "DELETE" ? (
              <OfflineExistingForm
                key={entity + draft + (selected?.serverId ?? "")}
                entity={recordEntity}
                target={selected}
                operation={draft}
                onCancel={() => setDraft(undefined)}
                onSaved={saved}
              />
            ) : (
              <DraftForm
                key={entity + draft + (selected?.serverId ?? "")}
                entity={recordEntity}
                target={selected}
                operation={draft}
                views={views}
                screen={screen}
                onClose={() => setDraft(undefined)}
                onSaved={saved}
              />
            ))}
          {!draft && records && (
            <>
              <input
                className={control}
                aria-label="Search downloaded records"
                placeholder="Search downloaded records…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                  setSelected(undefined);
                }}
              />
              <div className="divide-y rounded-xl border bg-card">
                {filtered.slice(page * 50, (page + 1) * 50).map((r) => (
                  <button
                    key={r.serverId}
                    className="block w-full p-3 text-left"
                    onClick={() => setSelected(r)}
                  >
                    <span className="font-medium">{rowName(r)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {r.fields.isDeleted === true
                        ? "Deleted"
                        : r.fields.isActive === false
                          ? "Inactive"
                          : ""}
                      {typeof r.fields.stock === "number"
                        ? " · Cached stock: " +
                          r.fields.stock +
                          (pending?.stock[r.serverId]
                            ? " · Reserved by drafts: " +
                              pending.stock[r.serverId]
                            : "")
                        : ""}
                      {typeof r.fields.grandTotal === "number"
                        ? " · ₹" + r.fields.grandTotal
                        : typeof r.fields.amount === "number"
                          ? " · ₹" + r.fields.amount
                          : ""}
                    </span>
                  </button>
                ))}
              </div>
              {filtered.length === 0 && (
                <p className="text-sm">No matching records in this scan.</p>
              )}
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  disabled={(page + 1) * 50 >= filtered.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </>
          )}
          {selected && !draft && (
            <section className="space-y-2 rounded-xl border p-3">
              <h3 className="font-semibold">{rowName(selected)}</h3>
              <dl className="space-y-1">
                {Object.entries(selected.fields)
                  .filter(([k]) => !screen?.section || k === screen.section)
                  .map(([k, v]) => (
                    <div
                      key={k}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 text-sm"
                    >
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="whitespace-pre-wrap break-words">
                        {display(v)}
                      </dd>
                    </div>
                  ))}
              </dl>
              {canDraft &&
                isMasterModule(recordEntity) &&
                selected.fields.isDeleted !== true && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setDraft("UPDATE")}
                    >
                      Edit draft
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setDraft("DELETE")}
                    >
                      Deactivation / deletion draft
                    </Button>
                  </div>
                )}
              {(recordEntity === "CUSTOMER" || recordEntity === "SUPPLIER") && (
                <div className="space-y-2 border-t pt-2">
                  <h4 className="font-semibold">Downloaded party history</h4>
                  {(recordEntity === "CUSTOMER"
                    ? (["SALE", "CUSTOMER_PAYMENT"] as const)
                    : (["PURCHASE", "SUPPLIER_PAYMENT"] as const)
                  ).map((e) => {
                    const rows = partyHistory(
                      recordEntity,
                      selected.serverId,
                      views[e],
                    );
                    return (
                      <div key={e}>
                        <p className="text-xs font-medium">
                          {moduleTitles[e]} ·{" "}
                          {rows === undefined
                            ? "Not downloaded"
                            : rows.length + " cached entries"}
                        </p>
                        {rows?.slice(0, 20).map((r) => (
                          <p className="text-sm" key={r.serverId}>
                            {rowName(r)} · ₹
                            {String(
                              r.fields.grandTotal ??
                                r.fields.amount ??
                                "Unavailable",
                            )}
                          </p>
                        ))}
                      </div>
                    );
                  })}
                  <p className="text-xs text-muted-foreground">
                    Up to 20 rows per type; separate scans are not a reconciled
                    statement.
                  </p>
                </div>
              )}
              {!screen?.readOnly &&
                !screen?.issue &&
                offlineDraftsEnabled() &&
                selected.fields.isDeleted !== true &&
                selected.fields.isActive !== false &&
                paymentLink(selected) && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const path = paymentLink(selected);
                      if (path) router.push(path);
                    }}
                  >
                    New payment draft
                  </Button>
                )}
              {recordEntity === "PRODUCT" && (
                <p className="text-xs">
                  Stock remains server-authoritative. Online inventory
                  reconciliation is available in Settings → Offline Workspace.
                </p>
              )}
            </section>
          )}
          {!screen?.readOnly && (
            <section className="space-y-1 rounded-xl border p-3">
              <h3 className="font-medium">
                Outstanding drafts ({outstanding.length})
              </h3>
              {outstanding.map((x) => (
                <div key={x.change.id} className="border-t pt-2 text-sm">
                  <p>
                    {x.change.operation} · {x.state}
                  </p>
                  <p className="break-all text-xs">{x.change.id}</p>
                  {x.reason && <p>{x.reason}</p>}
                  {(x.change.entity === "SALE" ||
                    x.change.entity === "PURCHASE") && (
                    <details>
                      <summary>Provisional document</summary>
                      <pre className="whitespace-pre-wrap break-all text-xs">
                        {draftDocument(x)}
                      </pre>
                    </details>
                  )}
                </div>
              ))}
              <Button
                variant="outline"
                onClick={() => router.push("/dashboard")}
              >
                Review durable queue
              </Button>
            </section>
          )}
        </>
      )}
    </main>
  );
}
