import mongoose, { Types } from "mongoose";
import { env } from "../config/env.js";

const DATABASE = "firecracker_management";
const REPLICA_SET = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;

type Raw = { _id: Types.ObjectId; [key: string]: unknown };
type Evidence = { candidate: string | null; issues: string[] };
const id = (value: unknown): string | null =>
  value instanceof Types.ObjectId ? value.toHexString() : null;
const present = (value: unknown) => value !== undefined && value !== null;
const label = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : "MISSING";
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const cents = (value: unknown): number | null =>
  finite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100))
    ? Math.round(value * 100)
    : null;
const amount = (value: number | null) =>
  value === null ? "INVALID" : (value / 100).toFixed(2);
function sum(rows: Raw[], field: string): number | null {
  let total = 0;
  for (const row of rows) {
    const value = cents(row[field]);
    if (value === null || !Number.isSafeInteger(total + value)) return null;
    total += value;
  }
  return total;
}
function byId(rows: Raw[]) {
  return new Map(rows.map((row) => [row._id.toHexString(), row]));
}
function unique(values: string[]) {
  return [...new Set(values)].sort();
}

async function main() {
  if (process.argv.length !== 2)
    throw new Error("This script is read-only and takes no arguments.");
  console.log("\nONEHUB CUSTOMER AND CUSTOMER PAYMENT OWNERSHIP AUDIT");
  console.log("DATABASE WRITES: DISABLED");
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    const db = mongoose.connection.db;
    if (!db || db.databaseName !== DATABASE)
      throw new Error("Unexpected database.");
    const hello = await db.admin().command({ hello: 1 });
    if (
      hello.setName !== REPLICA_SET ||
      hello.isWritablePrimary !== true ||
      !Array.isArray(hello.hosts) ||
      !hello.hosts.length ||
      !hello.hosts.every(
        (value: unknown) => typeof value === "string" && HOST.test(value),
      )
    )
      throw new Error("Unexpected replica set.");
    console.log(
      "[PASS] Reviewed Atlas database verified; read-only operations",
    );
    const names = [
      "businesses",
      "users",
      "customers",
      "customerpayments",
      "sales",
    ] as const;
    const collections = await db
      .listCollections({}, { nameOnly: true })
      .toArray();
    for (const name of names)
      if (!collections.some((c) => c.name === name))
        throw new Error(`Missing collection: ${name}`);
    const [businesses, users, customers, payments, sales] = await Promise.all(
      names.map((name) => db.collection<Raw>(name).find({}).toArray()),
    );
    if (!businesses || !users || !customers || !payments || !sales)
      throw new Error("Collection read failed.");
    const businessMap = byId(businesses),
      userMap = byId(users),
      customerMap = byId(customers),
      saleMap = byId(sales);
    const ownerBusinesses = new Map<string, string[]>();
    for (const business of businesses) {
      const owner = id(business.owner);
      if (owner)
        ownerBusinesses.set(owner, [
          ...(ownerBusinesses.get(owner) ?? []),
          business._id.toHexString(),
        ]);
    }
    function actorBusinesses(actor: unknown): string[] {
      const actorId = id(actor);
      const user = actorId ? userMap.get(actorId) : undefined;
      if (!user || !actorId) return [];
      const owner = user.role === "OWNER" ? actorId : id(user.owner);
      return owner ? unique(ownerBusinesses.get(owner) ?? []) : [];
    }
    function explicitBusiness(
      row: Raw,
      issues: string[],
      prefix: string,
    ): string | null {
      if (!present(row.businessId)) return null;
      const value = id(row.businessId);
      if (!value || !businessMap.has(value)) {
        issues.push(prefix + "_INVALID_BUSINESS");
        return null;
      }
      return value;
    }
    function intersect(a: string[], b: string[]): string[] {
      return a.filter((x) => b.includes(x));
    }
    function relatedSales(customer: Raw): Raw[] {
      return sales.filter((s) => id(s.customer) === customer._id.toHexString());
    }
    function relatedPayments(customer: Raw): Raw[] {
      return payments.filter(
        (p) => id(p.customer) === customer._id.toHexString(),
      );
    }
    function scopeOfCustomer(customer: Raw): Evidence {
      const issues: string[] = [];
      let candidates = actorBusinesses(customer.createdBy);
      if (!candidates.length) issues.push("CUSTOMER_CREATOR_UNVERIFIED");
      const explicit = explicitBusiness(customer, issues, "CUSTOMER");
      if (explicit) candidates = intersect(candidates, [explicit]);
      const linked = relatedSales(customer);
      const saleBusinesses: string[] = [];
      for (const sale of linked) {
        const business = explicitBusiness(sale, issues, "SALE");
        if (!business) issues.push("SALE_OWNERSHIP_MISSING");
        else saleBusinesses.push(business);
      }
      const related = unique(saleBusinesses);
      if (related.length > 1) issues.push("MULTIPLE_SALE_BUSINESSES");
      if (related.length) candidates = intersect(candidates, related);
      for (const payment of relatedPayments(customer)) {
        const actor = actorBusinesses(payment.createdBy);
        if (!actor.length) {
          issues.push("PAYMENT_CREATOR_UNVERIFIED");
          continue;
        }
        candidates = intersect(candidates, actor);
        const business = explicitBusiness(payment, issues, "PAYMENT");
        if (business) candidates = intersect(candidates, [business]);
      }
      if (candidates.length !== 1)
        issues.push(
          candidates.length === 0
            ? "OWNERSHIP_CONFLICT_OR_NO_EVIDENCE"
            : "AMBIGUOUS_BUSINESS",
        );
      return {
        candidate: issues.length === 0 ? (candidates[0] ?? null) : null,
        issues: unique(issues),
      };
    }
    const scopes = new Map(
      customers.map((c) => [c._id.toHexString(), scopeOfCustomer(c)]),
    );
    const customerRows = customers.map((customer) => {
      const scope = scopes.get(customer._id.toHexString())!;
      const linked = relatedSales(customer);
      const linkedPayments = relatedPayments(customer);
      return {
        customerId: customer._id.toHexString(),
        customerCode: label(customer.customerCode),
        assignedBusiness: id(customer.businessId) ?? "MISSING",
        creatorBusinesses:
          actorBusinesses(customer.createdBy).join(",") || "NONE",
        saleBusinesses:
          unique(linked.map((s) => id(s.businessId) ?? "MISSING")).join(",") ||
          "NONE",
        candidateBusiness: scope.candidate ?? "UNRESOLVED",
        sales: linked.length,
        payments: linkedPayments.length,
        status: scope.candidate ? "CANDIDATE" : "REVIEW",
        issues: scope.issues.join(", ") || "NONE",
      };
    });
    const paymentRows = payments.map((payment) => {
      const issues: string[] = [];
      const customerId = id(payment.customer);
      const customer = customerId ? customerMap.get(customerId) : undefined;
      const candidate = customerId
        ? (scopes.get(customerId)?.candidate ?? null)
        : null;
      if (!customer || !candidate) issues.push("CUSTOMER_OWNERSHIP_UNVERIFIED");
      if (candidate && !actorBusinesses(payment.createdBy).includes(candidate))
        issues.push("ACTOR_BUSINESS_CONFLICT");
      const explicit = explicitBusiness(payment, issues, "PAYMENT");
      if (explicit && explicit !== candidate)
        issues.push("PAYMENT_BUSINESS_CONFLICT");
      // Recognize common historical sale-link names without fabricating a link.
      const links = ["sale", "referenceSale", "saleId"].filter((field) =>
        present(payment[field]),
      );
      for (const field of links) {
        const saleId = id(payment[field]),
          sale = saleId ? saleMap.get(saleId) : undefined;
        if (
          !sale ||
          id(sale.customer) !== customerId ||
          id(sale.businessId) !== candidate
        )
          issues.push("SALE_REFERENCE_CONFLICT:" + field);
      }
      if (cents(payment.amount) === null || cents(payment.amount) === 0)
        issues.push("INVALID_PAYMENT_AMOUNT");
      return {
        paymentId: payment._id.toHexString(),
        customerCode: customer ? label(customer.customerCode) : "ORPHAN",
        amount: amount(cents(payment.amount)),
        method: label(payment.paymentMethod ?? payment.method),
        type: label(payment.paymentType),
        isActive: payment.isActive ?? "MISSING",
        assignedBusiness: explicit ?? "MISSING",
        candidateBusiness: candidate ?? "UNRESOLVED",
        saleLinks: links.join(",") || "NONE",
        status: issues.length ? "REVIEW" : "CANDIDATE",
        issues: issues.join(", ") || "NONE",
      };
    });
    console.log("\nCUSTOMER OWNERSHIP EVIDENCE");
    console.table(customerRows);
    console.log("\nCUSTOMER PAYMENT OWNERSHIP EVIDENCE");
    console.table(paymentRows);
    console.log("\nFINANCIAL BASELINE — DIAGNOSTIC ONLY, NOT A RECONCILIATION");
    console.table(
      customers.map((customer) => {
        const activeSales = relatedSales(customer).filter(
          (s) => s.isActive === true,
        );
        const activePayments = relatedPayments(customer).filter(
          (p) => p.isActive !== false,
        );
        return {
          customerCode: label(customer.customerCode),
          storedRunningBalance: amount(cents(customer.openingBalance)),
          activeSales: activeSales.length,
          totalSales: amount(sum(activeSales, "grandTotal")),
          salePaid: amount(sum(activeSales, "paidAmount")),
          recordedSaleDue: amount(sum(activeSales, "dueAmount")),
          activePaymentAmount: amount(sum(activePayments, "amount")),
          missingPaymentStatus: activePayments.filter(
            (p) => p.isActive === undefined,
          ).length,
        };
      }),
    );
    const orphanSales = sales.filter(
      (s) =>
        present(s.customer) &&
        (!id(s.customer) || !customerMap.has(id(s.customer)!)),
    );
    const orphanPayments = payments.filter(
      (p) => !id(p.customer) || !customerMap.has(id(p.customer)!),
    );
    console.log("\nORPHAN REFERENCES");
    console.table([
      ...orphanSales.map((s) => ({
        collection: "sales",
        id: s._id.toHexString(),
      })),
      ...orphanPayments.map((p) => ({
        collection: "customerpayments",
        id: p._id.toHexString(),
      })),
    ]);
    console.log("\nCUSTOMER AND PAYMENT INDEXES");
    for (const name of ["customers", "customerpayments"]) {
      console.table(
        (await db.collection(name).listIndexes().toArray()).map((index) => ({
          collection: name,
          index: index.name,
          key: JSON.stringify(index.key),
          unique: index.name === "_id_" || index.unique === true,
          sparse: index.sparse === true,
          partial: JSON.stringify(index.partialFilterExpression ?? null),
        })),
      );
    }
    console.log("\nAUDIT SUMMARY");
    console.table({
      customers: customers.length,
      customerPayments: payments.length,
      sales: sales.length,
      customerCandidates: customerRows.filter((r) => r.status === "CANDIDATE")
        .length,
      paymentCandidates: paymentRows.filter((r) => r.status === "CANDIDATE")
        .length,
      customerReview: customerRows.filter((r) => r.status === "REVIEW").length,
      paymentReview: paymentRows.filter((r) => r.status === "REVIEW").length,
      orphanSales: orphanSales.length,
      orphanPayments: orphanPayments.length,
      databaseModifications: 0,
    });
    console.log("AUDIT COMPLETED — NO DATABASE CHANGES");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    "CUSTOMER AUDIT STOPPED:",
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error",
  );
  process.exitCode = 1;
});
