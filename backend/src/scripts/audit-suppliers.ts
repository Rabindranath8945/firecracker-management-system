import mongoose, { Types } from "mongoose";

import { env } from "../config/env.js";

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

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizeMobile(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  const mobile = value.trim().replace(/[\s()-]/g, "");

  if (/^\+91\d{10}$/.test(mobile)) {
    return mobile.slice(3);
  }

  if (/^91\d{10}$/.test(mobile)) {
    return mobile.slice(2);
  }

  return mobile;
}

function validMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function validDate(value: unknown): boolean {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function addDuplicate(
  map: Map<string, string[]>,
  key: string,
  supplierCode: string,
): void {
  if (!key) return;

  const existing = map.get(key) ?? [];

  existing.push(supplierCode);

  map.set(key, existing);
}

function getDuplicates(map: Map<string, string[]>) {
  return Array.from(map.entries())
    .filter(([, records]) => records.length > 1)
    .map(([, records]) => ({
      count: records.length,
      suppliers: records.join(", "),
    }));
}

/* ========================================================================== */
/* AUDIT                                                                      */
/* ========================================================================== */

async function auditSuppliers(): Promise<void> {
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

    console.log("\nDATABASE CONNECTED — READ-ONLY SUPPLIER AUDIT\n");

    /* ---------------------------------------------------------------------- */
    /* LOAD RECORDS                                                           */
    /* ---------------------------------------------------------------------- */

    const [suppliers, businesses, users, purchases, payments, indexes] =
      await Promise.all([
        db
          .collection("suppliers")
          .find({})
          .project({
            _id: 1,
            supplierCode: 1,
            name: 1,
            mobile: 1,
            businessId: 1,
            openingBalance: 1,
            isActive: 1,
            isDeleted: 1,
            deletedAt: 1,
            deletedBy: 1,
            createdBy: 1,
            updatedBy: 1,
            createdAt: 1,
            updatedAt: 1,
          })
          .toArray(),

        db
          .collection("businesses")
          .find({})
          .project({
            _id: 1,
            businessId: 1,
            name: 1,
            owner: 1,
            isActive: 1,
            status: 1,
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
            isActive: 1,
            status: 1,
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
            createdBy: 1,
            grandTotal: 1,
            paidAmount: 1,
            dueAmount: 1,
            isActive: 1,
          })
          .toArray(),

        db
          .collection("supplierpayments")
          .find({})
          .project({
            _id: 1,
            supplier: 1,
            businessId: 1,
            referencePurchase: 1,
            createdBy: 1,
            amount: 1,
            paymentType: 1,
            isActive: 1,
          })
          .toArray(),

        db.collection("suppliers").indexes(),
      ]);

    /* ---------------------------------------------------------------------- */
    /* LOOKUP MAPS                                                            */
    /* ---------------------------------------------------------------------- */

    const businessMap = new Map(
      businesses.map((item) => [item._id.toString(), item]),
    );

    const userMap = new Map(users.map((item) => [item._id.toString(), item]));

    const supplierMap = new Map(
      suppliers.map((item) => [item._id.toString(), item]),
    );

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    const summary = {
      totalSuppliers: suppliers.length,

      activeSuppliers: 0,
      inactiveSuppliers: 0,
      deletedSuppliers: 0,

      assignedBusiness: 0,
      missingBusiness: 0,
      invalidBusiness: 0,

      ownershipCandidates: 0,
      unresolvedOwnership: 0,
      ownershipConflicts: 0,

      missingCreator: 0,
      invalidCreatorType: 0,
      invalidUpdater: 0,

      missingSupplierCode: 0,
      missingSupplierName: 0,
      invalidMobile: 0,
      invalidOpeningBalance: 0,
      invalidStatus: 0,

      invalidCreatedAt: 0,
      invalidUpdatedAt: 0,

      missingIsDeleted: 0,
      missingDeletedAt: 0,
      missingDeletedBy: 0,

      suppliersWithPurchases: 0,
      suppliersWithPayments: 0,

      orphanPurchaseSupplierReferences: 0,
      orphanPaymentSupplierReferences: 0,

      suppliersWithIssues: 0,
    };

    const codeMap = new Map<string, string[]>();

    const mobileMap = new Map<string, string[]>();

    const nameMap = new Map<string, string[]>();

    const results = [];

    const ownershipResults = [];

    const balanceResults = [];

    const orphanReferences = [];

    /* ---------------------------------------------------------------------- */
    /* ORPHAN REFERENCES                                                      */
    /* ---------------------------------------------------------------------- */

    for (const purchase of purchases) {
      const supplierId = getId(purchase.supplier);

      if (
        !supplierId ||
        !supplierMap.has(supplierId) ||
        !(purchase.supplier instanceof Types.ObjectId)
      ) {
        summary.orphanPurchaseSupplierReferences++;

        orphanReferences.push({
          collection: "purchases",
          recordId: purchase._id.toString(),
          supplierId: supplierId ?? "INVALID",
          issue: "INVALID_SUPPLIER_REFERENCE",
        });
      }
    }

    for (const payment of payments) {
      const supplierId = getId(payment.supplier);

      if (
        !supplierId ||
        !supplierMap.has(supplierId) ||
        !(payment.supplier instanceof Types.ObjectId)
      ) {
        summary.orphanPaymentSupplierReferences++;

        orphanReferences.push({
          collection: "supplierpayments",
          recordId: payment._id.toString(),
          supplierId: supplierId ?? "INVALID",
          issue: "INVALID_SUPPLIER_REFERENCE",
        });
      }
    }

    /* ---------------------------------------------------------------------- */
    /* SUPPLIER AUDIT                                                         */
    /* ---------------------------------------------------------------------- */

    for (const supplier of suppliers) {
      const issues: string[] = [];

      const supplierId = supplier._id.toString();

      const supplierCode = normalize(supplier.supplierCode)
        ? String(supplier.supplierCode)
        : supplierId;

      const businessId = getId(supplier.businessId);

      const creatorId = getId(supplier.createdBy);

      const creator = creatorId ? userMap.get(creatorId) : undefined;

      const relatedPurchases = purchases.filter(
        (item) => getId(item.supplier) === supplierId,
      );

      const relatedPayments = payments.filter(
        (item) => getId(item.supplier) === supplierId,
      );

      if (relatedPurchases.length > 0) {
        summary.suppliersWithPurchases++;
      }

      if (relatedPayments.length > 0) {
        summary.suppliersWithPayments++;
      }

      /* -------------------------------------------------------------------- */
      /* STATUS                                                               */
      /* -------------------------------------------------------------------- */

      if (supplier.isActive === true) {
        summary.activeSuppliers++;
      } else if (supplier.isActive === false) {
        summary.inactiveSuppliers++;
      } else {
        summary.invalidStatus++;

        issues.push("INVALID_STATUS");
      }

      if (supplier.isDeleted === true) {
        summary.deletedSuppliers++;
      }

      /* -------------------------------------------------------------------- */
      /* EXISTING OWNERSHIP                                                   */
      /* -------------------------------------------------------------------- */

      if (supplier.businessId == null) {
        summary.missingBusiness++;

        issues.push("MISSING_BUSINESS");
      } else if (
        !businessId ||
        !businessMap.has(businessId) ||
        !(supplier.businessId instanceof Types.ObjectId)
      ) {
        summary.invalidBusiness++;

        issues.push("INVALID_BUSINESS");
      } else {
        summary.assignedBusiness++;
      }

      /* -------------------------------------------------------------------- */
      /* ACTOR VALIDATION                                                     */
      /* -------------------------------------------------------------------- */

      if (!creator) {
        summary.missingCreator++;

        issues.push("MISSING_CREATOR");
      }

      if (!(supplier.createdBy instanceof Types.ObjectId)) {
        summary.invalidCreatorType++;

        issues.push("INVALID_CREATOR_TYPE");
      }

      if (supplier.updatedBy != null) {
        const updaterId = getId(supplier.updatedBy);

        if (
          !updaterId ||
          !userMap.has(updaterId) ||
          !(supplier.updatedBy instanceof Types.ObjectId)
        ) {
          summary.invalidUpdater++;

          issues.push("INVALID_UPDATER");
        }
      }

      /* -------------------------------------------------------------------- */
      /* OWNERSHIP EVIDENCE                                                   */
      /* -------------------------------------------------------------------- */

      const creatorBusinesses = creator
        ? businesses.filter((business) => {
            const ownerId = getId(business.owner);

            if (!ownerId) return false;

            if (creator.role === "OWNER") {
              return ownerId === creatorId;
            }

            return (
              creator.isOwner === false && getId(creator.owner) === ownerId
            );
          })
        : [];

      const creatorBusinessIds = creatorBusinesses.map((business) =>
        business._id.toString(),
      );

      const evidence = new Set<string>();

      let invalidOwnershipEvidence = false;

      if (supplier.businessId != null) {
        if (
          businessId &&
          businessMap.has(businessId) &&
          supplier.businessId instanceof Types.ObjectId
        ) {
          evidence.add(businessId);
        } else {
          invalidOwnershipEvidence = true;
        }
      }

      if (creatorBusinessIds.length === 1) {
        evidence.add(creatorBusinessIds[0]);
      }

      const purchaseBusinessIds = new Set<string>();

      for (const purchase of relatedPurchases) {
        if (purchase.businessId == null) continue;

        const id = getId(purchase.businessId);

        if (
          id &&
          businessMap.has(id) &&
          purchase.businessId instanceof Types.ObjectId
        ) {
          purchaseBusinessIds.add(id);

          evidence.add(id);
        } else {
          invalidOwnershipEvidence = true;
        }
      }

      const paymentBusinessIds = new Set<string>();

      for (const payment of relatedPayments) {
        if (payment.businessId == null) continue;

        const id = getId(payment.businessId);

        if (
          id &&
          businessMap.has(id) &&
          payment.businessId instanceof Types.ObjectId
        ) {
          paymentBusinessIds.add(id);

          evidence.add(id);
        } else {
          invalidOwnershipEvidence = true;
        }
      }

      const evidenceIds = Array.from(evidence);

      const candidateBusinessId =
        evidenceIds.length === 1 ? evidenceIds[0] : null;

      const candidateBusiness = candidateBusinessId
        ? businessMap.get(candidateBusinessId)
        : undefined;

      const creatorAuthorized = Boolean(
        candidateBusinessId && creatorBusinessIds.includes(candidateBusinessId),
      );

      const ownershipConflict =
        invalidOwnershipEvidence ||
        evidenceIds.length > 1 ||
        Boolean(candidateBusinessId && creator && !creatorAuthorized);

      let ownershipStatus = "UNRESOLVED";

      if (ownershipConflict) {
        ownershipStatus = "CONFLICT";

        summary.ownershipConflicts++;

        issues.push("OWNERSHIP_CONFLICT");
      } else if (
        businessId &&
        candidateBusiness &&
        creatorAuthorized &&
        supplier.businessId instanceof Types.ObjectId
      ) {
        ownershipStatus = "ASSIGNED";
      } else if (
        supplier.businessId == null &&
        candidateBusiness &&
        creatorAuthorized &&
        supplier.createdBy instanceof Types.ObjectId
      ) {
        ownershipStatus = "CANDIDATE";

        summary.ownershipCandidates++;
      }

      if (ownershipStatus === "UNRESOLVED") {
        summary.unresolvedOwnership++;

        issues.push("UNRESOLVED_OWNERSHIP");
      }

      /* -------------------------------------------------------------------- */
      /* FIELD VALIDATION                                                     */
      /* -------------------------------------------------------------------- */

      if (!normalize(supplier.supplierCode)) {
        summary.missingSupplierCode++;

        issues.push("MISSING_SUPPLIER_CODE");
      }

      if (!normalize(supplier.name)) {
        summary.missingSupplierName++;

        issues.push("MISSING_SUPPLIER_NAME");
      }

      const mobile = normalizeMobile(supplier.mobile);

      if (!/^\+?\d{10,15}$/.test(mobile)) {
        summary.invalidMobile++;

        issues.push("INVALID_MOBILE");
      }

      if (!validMoney(supplier.openingBalance)) {
        summary.invalidOpeningBalance++;

        issues.push("INVALID_OPENING_BALANCE");
      }

      if (!validDate(supplier.createdAt)) {
        summary.invalidCreatedAt++;

        issues.push("INVALID_CREATED_AT");
      }

      if (!validDate(supplier.updatedAt)) {
        summary.invalidUpdatedAt++;

        issues.push("INVALID_UPDATED_AT");
      }

      /* -------------------------------------------------------------------- */
      /* FUTURE SOFT DELETE FIELDS                                            */
      /* -------------------------------------------------------------------- */

      if (supplier.isDeleted === undefined) {
        summary.missingIsDeleted++;
      }

      if (supplier.deletedAt === undefined) {
        summary.missingDeletedAt++;
      }

      if (supplier.deletedBy === undefined) {
        summary.missingDeletedBy++;
      }

      /* -------------------------------------------------------------------- */
      /* DUPLICATES                                                           */
      /* -------------------------------------------------------------------- */

      const scope = candidateBusinessId ?? "UNRESOLVED";

      const normalizedCode = normalize(supplier.supplierCode);

      const normalizedName = normalize(supplier.name);

      // Supplier codes currently use global uniqueness.

      addDuplicate(codeMap, normalizedCode, supplierCode);

      if (mobile) {
        addDuplicate(mobileMap, `${scope}|${mobile}`, supplierCode);
      }

      if (normalizedName) {
        addDuplicate(nameMap, `${scope}|${normalizedName}`, supplierCode);
      }

      /* -------------------------------------------------------------------- */
      /* PRELIMINARY BALANCE RECONCILIATION                                   */
      /* -------------------------------------------------------------------- */

      const activePurchases = relatedPurchases.filter(
        (item) => item.isActive === true,
      );

      const activePayments = relatedPayments.filter(
        (item) => item.isActive === true,
      );

      const previousDuePayments = activePayments.filter(
        (item) => item.paymentType === "PREVIOUS_DUE",
      );

      const currentPurchasePayments = activePayments.filter(
        (item) => item.paymentType === "CURRENT_PURCHASE",
      );

      const validFinancialData =
        validMoney(supplier.openingBalance) &&
        activePurchases.every(
          (item) =>
            validMoney(item.grandTotal) &&
            validMoney(item.paidAmount) &&
            validMoney(item.dueAmount),
        ) &&
        activePayments.every((item) => validMoney(item.amount));

      const totalPurchases = activePurchases.reduce(
        (sum, item) =>
          sum + (validMoney(item.grandTotal) ? item.grandTotal : 0),
        0,
      );

      const purchasePaid = activePurchases.reduce(
        (sum, item) =>
          sum + (validMoney(item.paidAmount) ? item.paidAmount : 0),
        0,
      );

      const purchaseDue = activePurchases.reduce(
        (sum, item) => sum + (validMoney(item.dueAmount) ? item.dueAmount : 0),
        0,
      );

      const previousDuePaid = previousDuePayments.reduce(
        (sum, item) => sum + (validMoney(item.amount) ? item.amount : 0),
        0,
      );

      const currentPurchasePaid = currentPurchasePayments.reduce(
        (sum, item) => sum + (validMoney(item.amount) ? item.amount : 0),
        0,
      );

      const rawDue =
        Number(supplier.openingBalance) + purchaseDue - previousDuePaid;

      if (issues.length > 0) {
        summary.suppliersWithIssues++;
      }

      /* -------------------------------------------------------------------- */
      /* RESULTS                                                              */
      /* -------------------------------------------------------------------- */

      results.push({
        supplierId,
        supplierCode,
        name: supplier.name ?? "MISSING",
        business: businessId
          ? (businessMap.get(businessId)?.name ?? "INVALID")
          : "MISSING",
        candidateBusiness: candidateBusiness?.name ?? "UNRESOLVED",
        ownershipStatus,
        isActive: supplier.isActive,
        openingBalance: supplier.openingBalance,
        purchases: relatedPurchases.length,
        payments: relatedPayments.length,
        issues: issues.join(", ") || "NONE",
      });

      ownershipResults.push({
        supplierCode,
        creatorId: creatorId ?? "INVALID",
        creatorRole: creator?.role ?? "MISSING",
        creatorBusinesses: creatorBusinessIds.join(", ") || "NONE",
        purchaseBusinesses:
          Array.from(purchaseBusinessIds).join(", ") || "NONE",
        paymentBusinesses: Array.from(paymentBusinessIds).join(", ") || "NONE",
        candidateBusinessId: candidateBusinessId ?? "UNRESOLVED",
        creatorAuthorized,
        ownershipStatus,
      });

      balanceResults.push({
        supplierCode,
        openingBalance: supplier.openingBalance,
        totalPurchases: totalPurchases.toFixed(2),
        purchasePaid: purchasePaid.toFixed(2),
        purchaseDue: purchaseDue.toFixed(2),
        previousDuePaid: previousDuePaid.toFixed(2),
        currentPurchasePayments: currentPurchasePaid.toFixed(2),
        rawDue: validFinancialData ? rawDue.toFixed(2) : "INVALID_DATA",
        existingFormulaDue: validFinancialData
          ? Math.max(0, rawDue).toFixed(2)
          : "INVALID_DATA",
        possibleOverpayment: validFinancialData && rawDue < -0.005,
        financialDataValid: validFinancialData,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DUPLICATE RESULTS                                                      */
    /* ---------------------------------------------------------------------- */

    const duplicateCodes = getDuplicates(codeMap);

    const duplicateMobiles = getDuplicates(mobileMap);

    const duplicateNames = getDuplicates(nameMap);

    /* ---------------------------------------------------------------------- */
    /* DISPLAY                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nSUPPLIER OWNERSHIP AUDIT\n");

    console.table(results);

    console.log("\nSUPPLIER OWNERSHIP EVIDENCE\n");

    console.table(ownershipResults);

    console.log("\nPRELIMINARY SUPPLIER BALANCES\n");

    console.table(balanceResults);

    console.log("\nORPHAN SUPPLIER REFERENCES\n");

    console.table(orphanReferences);

    console.log("\nDUPLICATE SUPPLIER CODES\n");

    console.table(duplicateCodes);

    console.log("\nDUPLICATE SUPPLIER MOBILES\n");

    console.table(duplicateMobiles);

    console.log("\nDUPLICATE SUPPLIER NAMES\n");

    console.table(duplicateNames);

    console.log("\nSUPPLIER DATABASE INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,
        key: JSON.stringify(index.key),
        unique: index.name === "_id_" || index.unique === true,
        sparse: index.sparse ?? false,
        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nSUPPLIER AUDIT SUMMARY\n");

    console.table({
      ...summary,
      duplicateCodeGroups: duplicateCodes.length,
      duplicateMobileGroups: duplicateMobiles.length,
      duplicateNameGroups: duplicateNames.length,
      supplierIndexes: indexes.length,
      inspectedPurchases: purchases.length,
      inspectedPayments: payments.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditSuppliers().catch((error: unknown) => {
  if (error instanceof Error) {
    const safeMessage = error.message.replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "[REDACTED_MONGODB_URI]",
    );

    console.error("\nSUPPLIER AUDIT FAILED");
    console.error("Error name:", error.name);
    console.error("Error message:", safeMessage);
  } else {
    console.error("\nSUPPLIER AUDIT FAILED: Unknown error");
  }

  process.exitCode = 1;
});
