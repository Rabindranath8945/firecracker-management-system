import assert from "node:assert/strict";
import {
  sameVerifiedIdentity,
  validCachedDashboard,
  validOfflineMetadata,
  resolveScreen,
  selectedRecord,
  partyPayload,
  expensePayload,
  cachedPartyBalance,
  partyHistory,
} from "../libs/offline/v2/screen-contract.ts";
import {
  prepareModule,
  validateModule,
} from "../libs/offline/v2/module-contract.ts";
const id = "a".repeat(24),
  business = "b".repeat(24),
  foreign = "c".repeat(24),
  now = Date.now();
const owner = {
  id,
  currentBusiness: business,
  role: "OWNER",
  isActive: true,
  appLockEnabled: false,
};
const dashboard = {
  business: { name: "Fixture", businessId: "BIZ001" },
  owner: { name: "Fixture", role: "OWNER" },
  todaySales: 0,
  todayProfit: 0,
  monthlyRevenue: 0,
  outstandingPayments: 0,
  totalCustomers: 0,
  lowStock: 0,
  weeklySales: 0,
  salesGrowth: 0,
  salesChart: [],
  lowStockProducts: [],
  recentActivities: [],
  insights: [],
};
const meta = {
  user: owner,
  businessId: business,
  dashboard,
  verifiedAt: now,
  sessionFingerprint: "0".repeat(64),
};
assert.equal(validCachedDashboard(dashboard), true);
assert.equal(validCachedDashboard({ ...dashboard, salesChart: null }), false);
assert.equal(validOfflineMetadata(meta, owner, now), true);
for (const invalid of [
  { ...owner, id: foreign },
  { ...owner, currentBusiness: foreign },
  { ...owner, isActive: false },
  { ...owner, appLockEnabled: true },
  { ...owner, role: "CASHIER" },
  null,
])
  assert.equal(sameVerifiedIdentity(owner, invalid, business), false);
assert.equal(
  validOfflineMetadata(
    { ...meta, verifiedAt: now - 7 * 86400000 - 1 },
    owner,
    now,
  ),
  false,
);
assert.equal(
  validOfflineMetadata({ ...meta, verifiedAt: now + 1 }, owner, now),
  false,
);
assert.equal(
  validOfflineMetadata({ ...meta, sessionFingerprint: "bad" }, owner, now),
  false,
);
const screen = (p, q = "") => resolveScreen(p, new URLSearchParams(q));
for (const [path, entity] of [
  ["products", "PRODUCT"],
  ["customers", "CUSTOMER"],
  ["suppliers", "SUPPLIER"],
  ["purchases", "PURCHASE"],
  ["sales", "SALE"],
  ["expenses", "EXPENSE"],
]) {
  assert.equal(screen("/" + path + "/new").view, entity);
  assert.equal(screen("/" + path + "/new").intent, "create");
}
assert.equal(screen("/products/edit", "id=" + id).intent, "edit");
assert.equal(screen("/products/edit", "id=" + id).id, id);
assert.equal(screen("/products/edit", "id=invalid").id, null);
assert.equal(screen("/products/edit", "id=" + id + "&id=" + foreign).id, null);
assert.equal(screen("/sales/edit", "id=" + id).readOnly, true);
assert.equal(screen("/expenses/edit", "id=" + id).readOnly, true);
assert.equal(screen("/sales/payment").readOnly, true);
assert.equal(screen("/reports/suppliers").view, "SUPPLIER");
assert.equal(screen("/reports/customers").readOnly, true);
assert.match(screen("/reports/profit").issue, /authoritative/);
assert.equal(screen("/settings/tax").section, "tax");
assert.equal(screen("/settings/tax").readOnly, true);
assert.equal(screen("/settings/security"), null);
assert.equal(screen("/import-export"), null);
const pay = screen(
  "/payments",
  "kind=supplier&action=new&party=" + id + "&reference=" + foreign,
);
assert.equal(pay.view, "SUPPLIER_PAYMENT");
assert.equal(pay.intent, "create");
assert.equal(pay.reference, foreign);
assert.equal(screen("/payments", "action=new&party=invalid").intent, "list");
assert.equal(
  screen("/payments", "action=new&reference=" + foreign).intent,
  "list",
);
const row = {
  entity: "CUSTOMER",
  serverId: id,
  revision: "0".repeat(64),
  fields: { name: "Buyer", mobile: "1234567890", isActive: true },
};
assert.equal(selectedRecord([row], foreign), undefined);
assert.equal(selectedRecord([row], id), row);
const p = {
  name: " Buyer ",
  mobile: "1234567890",
  email: "",
  isActive: true,
  openingBalance: 0,
  type: "CUSTOMER",
};
const body = partyPayload("CUSTOMER", p);
assert.deepEqual(body, { name: "Buyer", mobile: "1234567890", isActive: true });
assert.throws(
  () => partyPayload("CUSTOMER", { ...p, openingBalance: 50 }),
  /Opening balance/,
);
assert.throws(
  () => partyPayload("CUSTOMER", { ...p, type: "BOTH" }),
  /Opening balance/,
);
const patch = partyPayload("CUSTOMER", { ...p, name: "New Buyer" }, row.fields);
assert.deepEqual(patch, { name: "New Buyer" });
const change = (entity, data, operation = "CREATE") => ({
  id: crypto.randomUUID(),
  entity,
  operation,
  data,
  createdAt: new Date().toISOString(),
});
validateModule(
  change("CUSTOMER", prepareModule("CUSTOMER", "UPDATE", patch, row), "UPDATE"),
  { CUSTOMER: [row] },
  [],
);
const expense = expensePayload({
  status: "PAID",
  title: " Rent ",
  category: "Rent",
  date: "2026-01-01",
  description: " note ",
  amount: 100,
  paymentMethod: "CASH",
});
assert.deepEqual(expense, {
  title: "Rent",
  category: "Rent",
  expenseDate: "2026-01-01",
  notes: "note",
  amount: 100,
  paymentMethod: "CASH",
});
validateModule(change("EXPENSE", expense), { EXPENSE: [] }, []);
assert.throws(() => expensePayload({ status: "CANCELLED" }), /new expense/);
assert.equal(
  cachedPartyBalance("CUSTOMER", [
    { ...row, fields: { openingBalance: 12.5 } },
  ]),
  1250,
);
assert.equal(
  cachedPartyBalance("CUSTOMER", [
    { ...row, fields: { openingBalance: 1.001 } },
  ]),
  null,
);
assert.equal(cachedPartyBalance("CUSTOMER", undefined), null);
assert.equal(
  partyHistory("CUSTOMER", id, [
    { ...row, entity: "SALE", fields: { customer: foreign } },
    { ...row, entity: "SALE", fields: { customer: id } },
  ]).length,
  1,
);
console.log(
  "ALL PHASE 20B–20O OFFLINE SESSION, ROUTE, FORM ADAPTER AND MODULE PREFLIGHT CONTRACT ASSERTIONS PASSED — NATIVE LIVE ACCEPTANCE STILL REQUIRED",
);
