import mongoose, { Types } from "mongoose";

import { env } from "../config/env.js";

/* ========================================================================== */
/* CONSTANTS                                                                  */
/* ========================================================================== */

const PAYMENT_METHODS = new Set([
  "CASH",
  "BANK",
  "UPI",
  "CARD",
  "CHEQUE",
  "CREDIT",
]);

const PAYMENT_TYPES = new Set(["CURRENT_PURCHASE", "PREVIOUS_DUE"]);

/* ========================================================================== */
/* HELPERS                                                                    */
/* ========================================================================== */

function getId(value: unknown): string | null {
  if (value instanceof Types.ObjectId) {
    return value.toString();
  }

  if (typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value)) {
    return value.toLowerCase();
  }

  return null;
}

function validAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0.01 &&
    Number.isSafeInteger(Math.round(value * 100))
  );
}

function validDate(value: unknown): boolean {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function hasValidPrecision(value: number): boolean {
  return Math.abs(value - Math.round(value * 100) / 100) < 0.0000001;
}

function toPaise(value: number): number {
  return Math.round(value * 100);
}

function formatMoney(value: number): string {
  return (value / 100).toFixed(2);
}

/* ========================================================================== */
/* AUDIT                                                                      */
/* ========================================================================== */

async function auditSupplierPayments(): Promise<void> {
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    console.log("\nDATABASE CONNECTED — READ-ONLY SUPPLIER PAYMENT AUDIT\n");

    /* ---------------------------------------------------------------------- */
    /* LOAD RECORDS                                                           */
    /* ---------------------------------------------------------------------- */

    const [payments, suppliers, purchases, businesses, users, indexes] =
      await Promise.all([
        db
          .collection("supplierpayments")
          .find({})
          .project({
            _id: 1,
            businessId: 1,
            supplier: 1,
            amount: 1,
            paymentMethod: 1,
            paymentType: 1,
            paymentDate: 1,
            referencePurchase: 1,
            isActive: 1,
            createdBy: 1,
            updatedBy: 1,
            createdAt: 1,
            updatedAt: 1,
          })
          .toArray(),

        db
          .collection("suppliers")
          .find({})
          .project({
            _id: 1,
            supplierCode: 1,
            businessId: 1,
            openingBalance: 1,
            createdBy: 1,
            isActive: 1,
          })
          .toArray(),

        db
          .collection("purchases")
          .find({})
          .project({
            _id: 1,
            purchaseNo: 1,
            supplier: 1,
            businessId: 1,
            grandTotal: 1,
            paidAmount: 1,
            dueAmount: 1,
            purchaseDate: 1,
            paymentStatus: 1,
            createdBy: 1,
            isActive: 1,
          })
          .toArray(),

        db
          .collection("businesses")
          .find({})
          .project({
            _id: 1,
            name: 1,
            owner: 1,
          })
          .toArray(),

        db
          .collection("users")
          .find({})
          .project({
            _id: 1,
            role: 1,
            owner: 1,
            isOwner: 1,
          })
          .toArray(),

        db.collection("supplierpayments").indexes(),
      ]);

    /* ---------------------------------------------------------------------- */
    /* LOOKUP MAPS                                                            */
    /* ---------------------------------------------------------------------- */

    const supplierMap = new Map(
      suppliers.map((item) => [item._id.toString(), item]),
    );

    const purchaseMap = new Map(
      purchases.map((item) => [item._id.toString(), item]),
    );

    const businessMap = new Map(
      businesses.map((item) => [item._id.toString(), item]),
    );

    const userMap = new Map(users.map((item) => [item._id.toString(), item]));

    function getActorBusinesses(actorValue: unknown): string[] {
      const actorId = getId(actorValue);

      if (!actorId) return [];

      const actor = userMap.get(actorId);

      if (!actor) return [];

      return businesses
        .filter((business) => {
          const ownerId = getId(business.owner);

          if (!ownerId) return false;

          if (actor.role === "OWNER") {
            return ownerId === actorId;
          }

          return actor.isOwner === false && getId(actor.owner) === ownerId;
        })
        .map((business) => business._id.toString());
    }

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    const summary = {
      totalPayments: payments.length,

      activePayments: 0,
      inactivePayments: 0,

      assignedBusiness: 0,
      missingBusiness: 0,
      invalidBusiness: 0,

      ownershipCandidates: 0,
      ownershipConflicts: 0,
      unresolvedOwnership: 0,

      invalidSupplierReference: 0,
      inactiveSupplierReferences: 0,

      missingPurchaseReference: 0,
      invalidPurchaseReference: 0,
      inactivePurchaseReferences: 0,
      purchaseSupplierMismatch: 0,

      invalidAmount: 0,
      invalidAmountPrecision: 0,
      invalidPaymentMethod: 0,
      invalidPaymentType: 0,
      creditPaymentRecords: 0,

      invalidPaymentDate: 0,
      invalidCreatedAt: 0,
      invalidUpdatedAt: 0,
      invalidStatus: 0,

      invalidCreator: 0,
      invalidUpdater: 0,

      currentPurchasePayments: 0,
      previousDuePayments: 0,

      paymentsWithIssues: 0,
    };

    const totals = {
      active: 0,
      inactive: 0,
      currentPurchase: 0,
      previousDue: 0,
    };

    const results = [];

    const ownershipResults = [];

    const referenceResults = [];

    const duplicateMap = new Map<string, string[]>();

    const methodTotals = new Map<string, number>();

    const currentPurchaseTotals = new Map<string, number>();

    /* ---------------------------------------------------------------------- */
    /* PAYMENT AUDIT                                                          */
    /* ---------------------------------------------------------------------- */

    for (const payment of payments) {
      const issues: string[] = [];

      const paymentId = payment._id.toString();

      const supplierId = getId(payment.supplier);

      const supplier = supplierId ? supplierMap.get(supplierId) : undefined;

      const purchaseId = getId(payment.referencePurchase);

      const purchase = purchaseId ? purchaseMap.get(purchaseId) : undefined;

      const creatorId = getId(payment.createdBy);

      const businessId = getId(payment.businessId);

      /* -------------------------------------------------------------------- */
      /* STATUS                                                               */
      /* -------------------------------------------------------------------- */

      if (payment.isActive === true) {
        summary.activePayments++;
      } else if (payment.isActive === false) {
        summary.inactivePayments++;
      } else {
        summary.invalidStatus++;
        issues.push("INVALID_STATUS");
      }

      /* -------------------------------------------------------------------- */
      /* SUPPLIER REFERENCE                                                   */
      /* -------------------------------------------------------------------- */

      if (!supplier || !(payment.supplier instanceof Types.ObjectId)) {
        summary.invalidSupplierReference++;
        issues.push("INVALID_SUPPLIER_REFERENCE");
      }

      if (supplier?.isActive === false) {
        summary.inactiveSupplierReferences++;
      }

      /* -------------------------------------------------------------------- */
      /* PURCHASE REFERENCE                                                   */
      /* -------------------------------------------------------------------- */

      if (payment.referencePurchase == null) {
        summary.missingPurchaseReference++;

        if (payment.paymentType === "CURRENT_PURCHASE") {
          issues.push("CURRENT_PAYMENT_WITHOUT_PURCHASE");
        }
      } else if (
        !purchase ||
        !(payment.referencePurchase instanceof Types.ObjectId)
      ) {
        summary.invalidPurchaseReference++;

        issues.push("INVALID_PURCHASE_REFERENCE");
      }

      if (purchase?.isActive === false) {
        summary.inactivePurchaseReferences++;

        issues.push("INACTIVE_PURCHASE_REFERENCE");
      }

      if (purchase && getId(purchase.supplier) !== supplierId) {
        summary.purchaseSupplierMismatch++;

        issues.push("PURCHASE_SUPPLIER_MISMATCH");
      }

      /* -------------------------------------------------------------------- */
      /* ACTOR VALIDATION                                                     */
      /* -------------------------------------------------------------------- */

      if (
        !creatorId ||
        !userMap.has(creatorId) ||
        !(payment.createdBy instanceof Types.ObjectId)
      ) {
        summary.invalidCreator++;

        issues.push("INVALID_CREATOR");
      }

      if (payment.updatedBy != null) {
        const updaterId = getId(payment.updatedBy);

        if (
          !updaterId ||
          !userMap.has(updaterId) ||
          !(payment.updatedBy instanceof Types.ObjectId)
        ) {
          summary.invalidUpdater++;

          issues.push("INVALID_UPDATER");
        }
      }

      /* -------------------------------------------------------------------- */
      /* BUSINESS OWNERSHIP                                                   */
      /* -------------------------------------------------------------------- */

      if (payment.businessId == null) {
        summary.missingBusiness++;

        issues.push("MISSING_BUSINESS");
      } else if (
        !businessId ||
        !businessMap.has(businessId) ||
        !(payment.businessId instanceof Types.ObjectId)
      ) {
        summary.invalidBusiness++;

        issues.push("INVALID_BUSINESS");
      } else {
        summary.assignedBusiness++;
      }

      const evidence = new Set<string>();

      let invalidEvidence = false;

      function addBusinessEvidence(value: unknown): void {
        if (value == null) return;

        const id = getId(value);

        if (!id || !businessMap.has(id) || !(value instanceof Types.ObjectId)) {
          invalidEvidence = true;
          return;
        }

        evidence.add(id);
      }

      addBusinessEvidence(payment.businessId);
      addBusinessEvidence(supplier?.businessId);
      addBusinessEvidence(purchase?.businessId);

      const actorBusinesses = getActorBusinesses(payment.createdBy);

      const supplierActorBusinesses = getActorBusinesses(supplier?.createdBy);

      const purchaseActorBusinesses = getActorBusinesses(purchase?.createdBy);

      for (const ids of [
        actorBusinesses,
        supplierActorBusinesses,
        purchaseActorBusinesses,
      ]) {
        if (ids.length === 1) {
          evidence.add(ids[0]);
        }
      }

      const evidenceIds = Array.from(evidence);

      const candidateId = evidenceIds.length === 1 ? evidenceIds[0] : null;

      const actorAuthorized = Boolean(
        candidateId && actorBusinesses.includes(candidateId),
      );

      const supplierActorConflict = Boolean(
        candidateId &&
        supplierActorBusinesses.length > 0 &&
        !supplierActorBusinesses.includes(candidateId),
      );

      const purchaseActorConflict = Boolean(
        candidateId &&
        purchaseActorBusinesses.length > 0 &&
        !purchaseActorBusinesses.includes(candidateId),
      );

      const conflict =
        invalidEvidence ||
        evidenceIds.length > 1 ||
        supplierActorConflict ||
        purchaseActorConflict ||
        Boolean(candidateId && actorBusinesses.length > 0 && !actorAuthorized);

      let ownershipStatus = "UNRESOLVED";

      if (conflict) {
        ownershipStatus = "CONFLICT";

        summary.ownershipConflicts++;

        issues.push("OWNERSHIP_CONFLICT");
      } else if (
        candidateId &&
        actorAuthorized &&
        supplier &&
        payment.supplier instanceof Types.ObjectId &&
        payment.createdBy instanceof Types.ObjectId
      ) {
        if (
          businessId === candidateId &&
          payment.businessId instanceof Types.ObjectId
        ) {
          ownershipStatus = "ASSIGNED";
        } else if (payment.businessId == null) {
          ownershipStatus = "CANDIDATE";

          summary.ownershipCandidates++;
        }
      }

      if (ownershipStatus === "UNRESOLVED") {
        summary.unresolvedOwnership++;

        issues.push("UNRESOLVED_OWNERSHIP");
      }

      /* -------------------------------------------------------------------- */
      /* FINANCIAL VALIDATION                                                 */
      /* -------------------------------------------------------------------- */

      const amount = payment.amount;

      const amountValid = validAmount(amount);

      if (!amountValid) {
        summary.invalidAmount++;

        issues.push("INVALID_AMOUNT");
      } else if (!hasValidPrecision(amount)) {
        summary.invalidAmountPrecision++;

        issues.push("INVALID_AMOUNT_PRECISION");
      }

      if (!PAYMENT_METHODS.has(payment.paymentMethod)) {
        summary.invalidPaymentMethod++;

        issues.push("INVALID_PAYMENT_METHOD");
      }

      if (!PAYMENT_TYPES.has(payment.paymentType)) {
        summary.invalidPaymentType++;

        issues.push("INVALID_PAYMENT_TYPE");
      }

      if (payment.paymentMethod === "CREDIT") {
        summary.creditPaymentRecords++;

        issues.push("CREDIT_RECORDED_AS_PAYMENT");
      }

      if (!validDate(payment.paymentDate)) {
        summary.invalidPaymentDate++;

        issues.push("INVALID_PAYMENT_DATE");
      }

      if (!validDate(payment.createdAt)) {
        summary.invalidCreatedAt++;

        issues.push("INVALID_CREATED_AT");
      }

      if (!validDate(payment.updatedAt)) {
        summary.invalidUpdatedAt++;

        issues.push("INVALID_UPDATED_AT");
      }

      /* -------------------------------------------------------------------- */
      /* PAYMENT TOTALS                                                       */
      /* -------------------------------------------------------------------- */

      if (payment.paymentType === "CURRENT_PURCHASE") {
        summary.currentPurchasePayments++;
      }

      if (payment.paymentType === "PREVIOUS_DUE") {
        summary.previousDuePayments++;
      }

      if (amountValid) {
        const paise = toPaise(amount);

        if (payment.isActive === true) {
          totals.active += paise;

          const method = String(payment.paymentMethod);

          methodTotals.set(method, (methodTotals.get(method) ?? 0) + paise);

          if (payment.paymentType === "CURRENT_PURCHASE") {
            totals.currentPurchase += paise;

            if (purchaseId) {
              currentPurchaseTotals.set(
                purchaseId,
                (currentPurchaseTotals.get(purchaseId) ?? 0) + paise,
              );
            }
          }

          if (payment.paymentType === "PREVIOUS_DUE") {
            totals.previousDue += paise;
          }
        }

        if (payment.isActive === false) {
          totals.inactive += paise;
        }
      }

      /* -------------------------------------------------------------------- */
      /* POSSIBLE DUPLICATE PAYMENTS                                          */
      /* -------------------------------------------------------------------- */

      if (
        payment.isActive === true &&
        amountValid &&
        supplierId &&
        validDate(payment.paymentDate)
      ) {
        const key = JSON.stringify([
          supplierId,
          toPaise(amount),
          payment.paymentMethod,
          payment.paymentType,
          payment.paymentDate.toISOString(),
          purchaseId,
        ]);

        const existing = duplicateMap.get(key) ?? [];

        existing.push(paymentId);

        duplicateMap.set(key, existing);
      }

      /* -------------------------------------------------------------------- */
      /* RESULTS                                                              */
      /* -------------------------------------------------------------------- */

      if (issues.length > 0) {
        summary.paymentsWithIssues++;
      }

      results.push({
        paymentId,
        supplierCode: supplier?.supplierCode ?? "INVALID",
        amount: payment.amount,
        paymentMethod: payment.paymentMethod,
        paymentType: payment.paymentType,
        paymentDate: validDate(payment.paymentDate)
          ? payment.paymentDate.toISOString()
          : "INVALID",
        isActive: payment.isActive,
        business: businessId
          ? (businessMap.get(businessId)?.name ?? "INVALID")
          : "MISSING",
        candidateBusiness: candidateId
          ? businessMap.get(candidateId)?.name
          : "UNRESOLVED",
        ownershipStatus,
        issues: issues.join(", ") || "NONE",
      });

      ownershipResults.push({
        paymentId,
        creatorId: creatorId ?? "INVALID",
        actorBusinesses: actorBusinesses.join(", ") || "NONE",
        supplierActorBusinesses: supplierActorBusinesses.join(", ") || "NONE",
        purchaseActorBusinesses: purchaseActorBusinesses.join(", ") || "NONE",
        candidateBusinessId: candidateId ?? "UNRESOLVED",
        actorAuthorized,
        ownershipStatus,
      });

      referenceResults.push({
        paymentId,
        supplierCode: supplier?.supplierCode ?? "INVALID",
        paymentType: payment.paymentType,
        paymentAmount: payment.amount,
        referencePurchase:
          purchase?.purchaseNo ??
          (payment.referencePurchase == null ? "NONE" : "INVALID"),
        purchaseGrandTotal: purchase?.grandTotal ?? null,
        purchasePaidAmount: purchase?.paidAmount ?? null,
        purchaseDueAmount: purchase?.dueAmount ?? null,
        supplierMatches: purchase
          ? getId(purchase.supplier) === supplierId
          : null,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* CURRENT PURCHASE PAYMENT RECONCILIATION                                */
    /* ---------------------------------------------------------------------- */

    const reconciliationResults = [];

    for (const [purchaseId, paymentPaise] of currentPurchaseTotals) {
      const purchase = purchaseMap.get(purchaseId);

      const storedPaid = purchase?.paidAmount;

      const validStoredPaid =
        typeof storedPaid === "number" &&
        Number.isFinite(storedPaid) &&
        storedPaid >= 0 &&
        Number.isSafeInteger(Math.round(storedPaid * 100));

      reconciliationResults.push({
        purchaseId,
        purchaseNo: purchase?.purchaseNo ?? "INVALID",
        currentPaymentRecords: formatMoney(paymentPaise),
        purchasePaidAmount: validStoredPaid ? storedPaid.toFixed(2) : "INVALID",
        exceedsStoredPaid: validStoredPaid
          ? paymentPaise > toPaise(storedPaid)
          : null,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DUPLICATE PAYMENT RESULTS                                              */
    /* ---------------------------------------------------------------------- */

    const duplicateGroups = Array.from(duplicateMap.values())
      .filter((ids) => ids.length > 1)
      .map((ids) => ({
        count: ids.length,
        paymentIds: ids.join(", "),
      }));

    /* ---------------------------------------------------------------------- */
    /* DISPLAY                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nSUPPLIER PAYMENT AUDIT\n");

    console.table(results);

    console.log("\nPAYMENT OWNERSHIP EVIDENCE\n");

    console.table(ownershipResults);

    console.log("\nPURCHASE REFERENCE AUDIT\n");

    console.table(referenceResults);

    console.log("\nCURRENT PURCHASE PAYMENT RECONCILIATION\n");

    console.table(reconciliationResults);

    console.log("\nPOSSIBLE DUPLICATE PAYMENTS\n");

    console.table(duplicateGroups);

    console.log("\nPAYMENT METHOD TOTALS\n");

    console.table(
      Array.from(methodTotals.entries()).map(([method, amount]) => ({
        method,
        amount: formatMoney(amount),
      })),
    );

    console.log("\nPAYMENT FINANCIAL TOTALS\n");

    console.table({
      activePaymentAmount: formatMoney(totals.active),

      inactivePaymentAmount: formatMoney(totals.inactive),

      currentPurchasePaymentAmount: formatMoney(totals.currentPurchase),

      previousDuePaymentAmount: formatMoney(totals.previousDue),
    });

    console.log("\nSUPPLIER PAYMENT INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,

        key: JSON.stringify(index.key),

        unique: index.name === "_id_" || index.unique === true,

        sparse: index.sparse ?? false,

        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nSUPPLIER PAYMENT AUDIT SUMMARY\n");

    console.table({
      ...summary,
      possibleDuplicateGroups: duplicateGroups.length,
      currentPurchaseReconciliationIssues: reconciliationResults.filter(
        (item) => item.exceedsStoredPaid !== false,
      ).length,
      paymentIndexes: indexes.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditSupplierPayments().catch((error: unknown) => {
  if (error instanceof Error) {
    const safeMessage = error.message.replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "[REDACTED_MONGODB_URI]",
    );

    console.error("\nSUPPLIER PAYMENT AUDIT FAILED");

    console.error("Error name:", error.name);

    console.error("Error message:", safeMessage);
  } else {
    console.error("\nSUPPLIER PAYMENT AUDIT FAILED: Unknown error");
  }

  process.exitCode = 1;
});
