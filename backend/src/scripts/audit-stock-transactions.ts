import mongoose, { Types } from "mongoose";

import { env } from "../config/env.js";

/* ========================================================================== */
/* CONSTANTS                                                                  */
/* ========================================================================== */

const STOCK_TYPES = new Set([
  "PURCHASE",
  "SALE",
  "PURCHASE_RETURN",
  "SALE_RETURN",
  "ADJUSTMENT",
  "OPENING",
]);

const INWARD_TYPES = new Set(["PURCHASE", "SALE_RETURN", "OPENING"]);

const OUTWARD_TYPES = new Set(["SALE", "PURCHASE_RETURN"]);

const EPSILON = 0.0000001;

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

function validNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validStock(value: unknown): value is number {
  return validNumber(value) && value >= 0;
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function equal(first: number, second: number): boolean {
  return Math.abs(first - second) < EPSILON;
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/* ========================================================================== */
/* AUDIT                                                                      */
/* ========================================================================== */

async function auditStockTransactions(): Promise<void> {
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

    console.log("\nDATABASE CONNECTED — READ-ONLY STOCK TRANSACTION AUDIT\n");

    /* ---------------------------------------------------------------------- */
    /* LOAD RECORDS                                                           */
    /* ---------------------------------------------------------------------- */

    const [
      transactions,
      products,
      purchases,
      sales,
      businesses,
      users,
      indexes,
    ] = await Promise.all([
      db
        .collection("stocktransactions")
        .find({})
        .sort({
          createdAt: 1,
          _id: 1,
        })
        .toArray(),

      db
        .collection("products")
        .find({})
        .project({
          _id: 1,
          productCode: 1,
          name: 1,
          businessId: 1,
          stock: 1,
          createdBy: 1,
          isActive: 1,
          isDeleted: 1,
        })
        .toArray(),

      db
        .collection("purchases")
        .find({})
        .project({
          _id: 1,
          purchaseNo: 1,
          businessId: 1,
          items: 1,
          createdBy: 1,
          isActive: 1,
        })
        .toArray(),

      db
        .collection("sales")
        .find({})
        .project({
          _id: 1,
          saleNo: 1,
          businessId: 1,
          items: 1,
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

      db.collection("stocktransactions").indexes(),
    ]);

    /* ---------------------------------------------------------------------- */
    /* LOOKUP MAPS                                                            */
    /* ---------------------------------------------------------------------- */

    const productMap = new Map(
      products.map((item) => [item._id.toString(), item]),
    );

    const purchaseMap = new Map(
      purchases.map((item) => [item._id.toString(), item]),
    );

    const saleMap = new Map(sales.map((item) => [item._id.toString(), item]));

    const businessMap = new Map(
      businesses.map((item) => [item._id.toString(), item]),
    );

    const userMap = new Map(users.map((item) => [item._id.toString(), item]));

    function getActorBusinesses(value: unknown): string[] {
      const actorId = getId(value);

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
      totalTransactions: transactions.length,

      assignedBusiness: 0,
      missingBusiness: 0,
      invalidBusiness: 0,

      ownershipCandidates: 0,
      ownershipConflicts: 0,
      unresolvedOwnership: 0,

      invalidProductReferences: 0,
      inactiveProductReferences: 0,
      deletedProductReferences: 0,

      invalidCreator: 0,
      invalidCreatedAt: 0,
      invalidUpdatedAt: 0,

      invalidTransactionType: 0,
      invalidQuantity: 0,
      negativeStoredQuantity: 0,
      fractionalQuantity: 0,

      invalidPreviousStock: 0,
      invalidCurrentStock: 0,

      quantityDeltaMismatch: 0,
      directionMismatch: 0,
      zeroStockMovement: 0,

      missingDirection: 0,
      invalidStoredDirection: 0,
      storedDirectionMismatch: 0,

      missingReference: 0,
      invalidReference: 0,
      referenceNumberMismatch: 0,
      referenceProductMismatch: 0,
      inactiveDocumentReferences: 0,

      unverifiedReturnReferences: 0,

      stockContinuityBreaks: 0,
      ambiguousMovementOrdering: 0,

      productsWithoutTransactions: 0,
      productsWithStockMismatch: 0,

      documentQuantityMismatches: 0,

      transactionsWithIssues: 0,
    };

    const results = [];
    const ownershipResults = [];
    const continuityResults = [];
    const stockResults = [];
    const documentResults = [];

    const movementTotals = new Map<
      string,
      {
        count: number;
        inward: number;
        outward: number;
      }
    >();

    const lastMovement = new Map<
      string,
      {
        transactionId: string;
        currentStock: number;
        createdAt: Date;
      }
    >();

    const movementCounts = new Map<string, number>();

    const actualDocumentQuantities = new Map<string, number>();

    /* ---------------------------------------------------------------------- */
    /* TRANSACTION AUDIT                                                      */
    /* ---------------------------------------------------------------------- */

    for (const transaction of transactions) {
      const issues: string[] = [];

      const transactionId = transaction._id.toString();

      const productId = getId(transaction.product);

      const product = productId ? productMap.get(productId) : undefined;

      const businessId = getId(transaction.businessId);

      const creatorId = getId(transaction.createdBy);

      const type = String(transaction.type);

      const referenceId = getId(transaction.referenceId);

      /* -------------------------------------------------------------------- */
      /* PRODUCT AND ACTOR VALIDATION                                         */
      /* -------------------------------------------------------------------- */

      if (!product || !(transaction.product instanceof Types.ObjectId)) {
        summary.invalidProductReferences++;

        issues.push("INVALID_PRODUCT_REFERENCE");
      }

      if (product?.isActive === false) {
        summary.inactiveProductReferences++;
      }

      if (product?.isDeleted === true) {
        summary.deletedProductReferences++;
      }

      if (
        !creatorId ||
        !userMap.has(creatorId) ||
        !(transaction.createdBy instanceof Types.ObjectId)
      ) {
        summary.invalidCreator++;

        issues.push("INVALID_CREATOR");
      }

      if (!validDate(transaction.createdAt)) {
        summary.invalidCreatedAt++;

        issues.push("INVALID_CREATED_AT");
      }

      if (!validDate(transaction.updatedAt)) {
        summary.invalidUpdatedAt++;

        issues.push("INVALID_UPDATED_AT");
      }

      /* -------------------------------------------------------------------- */
      /* STOCK VALIDATION                                                     */
      /* -------------------------------------------------------------------- */

      if (!STOCK_TYPES.has(type)) {
        summary.invalidTransactionType++;

        issues.push("INVALID_TRANSACTION_TYPE");
      }

      const quantity = transaction.quantity;

      const previousStock = transaction.previousStock;

      const currentStock = transaction.currentStock;

      const quantityValid = validNumber(quantity) && quantity !== 0;

      const previousValid = validStock(previousStock);

      const currentValid = validStock(currentStock);

      if (!quantityValid) {
        summary.invalidQuantity++;

        issues.push("INVALID_QUANTITY");
      } else {
        if (quantity < 0) {
          summary.negativeStoredQuantity++;

          issues.push("NEGATIVE_STORED_QUANTITY");
        }

        if (!Number.isInteger(quantity)) {
          summary.fractionalQuantity++;
        }
      }

      if (!previousValid) {
        summary.invalidPreviousStock++;

        issues.push("INVALID_PREVIOUS_STOCK");
      }

      if (!currentValid) {
        summary.invalidCurrentStock++;

        issues.push("INVALID_CURRENT_STOCK");
      }

      let delta: number | null = null;

      let direction = "UNKNOWN";

      if (previousValid && currentValid) {
        delta = currentStock - previousStock;

        if (equal(delta, 0)) {
          direction = "NONE";

          summary.zeroStockMovement++;

          issues.push("ZERO_STOCK_MOVEMENT");
        } else {
          direction = delta > 0 ? "IN" : "OUT";
        }

        if (quantityValid && !equal(Math.abs(delta), Math.abs(quantity))) {
          summary.quantityDeltaMismatch++;

          issues.push("QUANTITY_DELTA_MISMATCH");
        }

        if (
          (INWARD_TYPES.has(type) && direction !== "IN") ||
          (OUTWARD_TYPES.has(type) && direction !== "OUT")
        ) {
          summary.directionMismatch++;

          issues.push("DIRECTION_MISMATCH");
        }
      }

      if (transaction.direction == null) {
        summary.missingDirection++;
      } else if (
        transaction.direction !== "IN" &&
        transaction.direction !== "OUT"
      ) {
        summary.invalidStoredDirection++;

        issues.push("INVALID_STORED_DIRECTION");
      } else if (
        direction !== "UNKNOWN" &&
        transaction.direction !== direction
      ) {
        summary.storedDirectionMismatch++;

        issues.push("STORED_DIRECTION_MISMATCH");
      }

      /* -------------------------------------------------------------------- */
      /* DOCUMENT REFERENCES                                                  */
      /* -------------------------------------------------------------------- */

      const documentRequired = type === "PURCHASE" || type === "SALE";

      const document =
        type === "PURCHASE" || type === "PURCHASE_RETURN"
          ? referenceId
            ? purchaseMap.get(referenceId)
            : undefined
          : type === "SALE" || type === "SALE_RETURN"
            ? referenceId
              ? saleMap.get(referenceId)
              : undefined
            : undefined;

      const documentNo = document?.purchaseNo ?? document?.saleNo ?? null;

      let referenceProductValid = false;

      if (documentRequired) {
        if (transaction.referenceId == null) {
          summary.missingReference++;

          issues.push("MISSING_DOCUMENT_REFERENCE");
        } else if (
          !document ||
          !(transaction.referenceId instanceof Types.ObjectId)
        ) {
          summary.invalidReference++;

          issues.push("INVALID_DOCUMENT_REFERENCE");
        }

        if (document) {
          if (
            !normalize(transaction.referenceNo) ||
            normalize(transaction.referenceNo) !== normalize(documentNo)
          ) {
            summary.referenceNumberMismatch++;

            issues.push("REFERENCE_NUMBER_MISMATCH");
          }

          const items = Array.isArray(document.items) ? document.items : [];

          referenceProductValid = Boolean(
            productId &&
            items.some((item) => getId(item?.product) === productId),
          );

          if (!referenceProductValid) {
            summary.referenceProductMismatch++;

            issues.push("REFERENCE_PRODUCT_MISMATCH");
          }

          if (document.isActive === false) {
            summary.inactiveDocumentReferences++;

            issues.push("INACTIVE_DOCUMENT_REFERENCE");
          }
        }
      }

      if (type === "PURCHASE_RETURN" || type === "SALE_RETURN") {
        summary.unverifiedReturnReferences++;

        issues.push("RETURN_REFERENCE_REQUIRES_REVIEW");
      }

      /* -------------------------------------------------------------------- */
      /* BUSINESS OWNERSHIP                                                   */
      /* -------------------------------------------------------------------- */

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

      if (transaction.businessId == null) {
        summary.missingBusiness++;

        issues.push("MISSING_BUSINESS");
      } else if (
        !businessId ||
        !businessMap.has(businessId) ||
        !(transaction.businessId instanceof Types.ObjectId)
      ) {
        summary.invalidBusiness++;

        issues.push("INVALID_BUSINESS");
      } else {
        summary.assignedBusiness++;
      }

      addBusinessEvidence(transaction.businessId);
      addBusinessEvidence(product?.businessId);
      addBusinessEvidence(document?.businessId);

      const actorBusinesses = getActorBusinesses(transaction.createdBy);

      const productActorBusinesses = getActorBusinesses(product?.createdBy);

      const documentActorBusinesses = getActorBusinesses(document?.createdBy);

      for (const ids of [
        actorBusinesses,
        productActorBusinesses,
        documentActorBusinesses,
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

      const actorConflict = Boolean(
        candidateId &&
        [actorBusinesses, productActorBusinesses, documentActorBusinesses].some(
          (ids) => ids.length > 0 && !ids.includes(candidateId),
        ),
      );

      const conflict =
        invalidEvidence || evidenceIds.length > 1 || actorConflict;

      const documentVerified =
        !documentRequired ||
        Boolean(
          document &&
          referenceProductValid &&
          transaction.referenceId instanceof Types.ObjectId,
        );

      let ownershipStatus = "UNRESOLVED";

      if (conflict) {
        summary.ownershipConflicts++;

        ownershipStatus = "CONFLICT";

        issues.push("OWNERSHIP_CONFLICT");
      } else if (
        candidateId &&
        actorAuthorized &&
        product &&
        product.businessId instanceof Types.ObjectId &&
        getId(product.businessId) === candidateId &&
        transaction.product instanceof Types.ObjectId &&
        transaction.createdBy instanceof Types.ObjectId &&
        documentVerified &&
        type !== "PURCHASE_RETURN" &&
        type !== "SALE_RETURN"
      ) {
        if (
          businessId === candidateId &&
          transaction.businessId instanceof Types.ObjectId
        ) {
          ownershipStatus = "ASSIGNED";
        } else if (transaction.businessId == null) {
          ownershipStatus = "CANDIDATE";

          summary.ownershipCandidates++;
        }
      }

      if (ownershipStatus === "UNRESOLVED") {
        summary.unresolvedOwnership++;

        issues.push("UNRESOLVED_OWNERSHIP");
      }

      /* -------------------------------------------------------------------- */
      /* STOCK MOVEMENT TOTALS                                                */
      /* -------------------------------------------------------------------- */

      const totals = movementTotals.get(type) ?? {
        count: 0,
        inward: 0,
        outward: 0,
      };

      totals.count++;

      if (delta !== null) {
        if (delta > EPSILON) {
          totals.inward += delta;
        }

        if (delta < -EPSILON) {
          totals.outward += Math.abs(delta);
        }
      }

      movementTotals.set(type, totals);

      /* -------------------------------------------------------------------- */
      /* DOCUMENT QUANTITY RECONCILIATION                                     */
      /* -------------------------------------------------------------------- */

      if (documentRequired && referenceId && productId && delta !== null) {
        const key = JSON.stringify([type, referenceId, productId]);

        const signedQuantity = type === "PURCHASE" ? delta : -delta;

        actualDocumentQuantities.set(
          key,
          (actualDocumentQuantities.get(key) ?? 0) + signedQuantity,
        );
      }

      /* -------------------------------------------------------------------- */
      /* STOCK CONTINUITY                                                     */
      /* -------------------------------------------------------------------- */

      if (productId) {
        movementCounts.set(productId, (movementCounts.get(productId) ?? 0) + 1);

        if (previousValid && currentValid && validDate(transaction.createdAt)) {
          const last = lastMovement.get(productId);

          if (last) {
            const sameTimestamp =
              last.createdAt.getTime() === transaction.createdAt.getTime();

            if (sameTimestamp) {
              summary.ambiguousMovementOrdering++;
            }

            if (!equal(last.currentStock, previousStock)) {
              summary.stockContinuityBreaks++;

              issues.push("STOCK_CONTINUITY_BREAK");

              continuityResults.push({
                productCode: product?.productCode ?? "INVALID",
                previousTransaction: last.transactionId,
                currentTransaction: transactionId,
                expectedPreviousStock: last.currentStock,
                actualPreviousStock: previousStock,
                difference: previousStock - last.currentStock,
                sameTimestamp,
              });
            }
          }

          lastMovement.set(productId, {
            transactionId,
            currentStock,
            createdAt: transaction.createdAt,
          });
        }
      }

      /* -------------------------------------------------------------------- */
      /* RESULTS                                                              */
      /* -------------------------------------------------------------------- */

      if (issues.length > 0) {
        summary.transactionsWithIssues++;
      }

      results.push({
        transactionId,
        productCode: product?.productCode ?? "INVALID",
        type,
        quantity,
        previousStock,
        currentStock,
        delta,
        direction,
        referenceNo: transaction.referenceNo ?? "NONE",
        ownershipStatus,
        issues: issues.join(", ") || "NONE",
      });

      ownershipResults.push({
        transactionId,
        productCode: product?.productCode ?? "INVALID",
        creatorId: creatorId ?? "INVALID",
        productBusiness: getId(product?.businessId) ?? "MISSING",
        actorBusinesses: actorBusinesses.join(", ") || "NONE",
        documentBusinesses: documentActorBusinesses.join(", ") || "NONE",
        candidateBusiness: candidateId
          ? businessMap.get(candidateId)?.name
          : "UNRESOLVED",
        candidateBusinessId: candidateId ?? "UNRESOLVED",
        actorAuthorized,
        ownershipStatus,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* CURRENT PRODUCT STOCK RECONCILIATION                                   */
    /* ---------------------------------------------------------------------- */

    let totalProductStock = 0;

    for (const product of products) {
      const productId = product._id.toString();

      const last = lastMovement.get(productId);

      const storedStockValid = validStock(product.stock);

      if (storedStockValid) {
        totalProductStock += product.stock;
      }

      const transactionCount = movementCounts.get(productId) ?? 0;

      if (transactionCount === 0) {
        summary.productsWithoutTransactions++;
      }

      const stockMatches =
        last && storedStockValid
          ? equal(last.currentStock, product.stock)
          : null;

      if (stockMatches === false) {
        summary.productsWithStockMismatch++;
      }

      stockResults.push({
        productCode: product.productCode,
        productName: product.name,
        isActive: product.isActive,
        transactions: transactionCount,
        storedStock: product.stock,
        lastMovementStock: last?.currentStock ?? "NO_VALID_HISTORY",
        difference:
          last && storedStockValid ? product.stock - last.currentStock : null,
        stockMatches,
        storedStockValid,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* PURCHASE AND SALES QUANTITY RECONCILIATION                             */
    /* ---------------------------------------------------------------------- */

    const expectedKeys = new Set<string>();

    for (const group of [
      {
        type: "PURCHASE",
        documents: purchases,
      },
      {
        type: "SALE",
        documents: sales,
      },
    ]) {
      for (const document of group.documents) {
        const documentId = document._id.toString();

        const items = Array.isArray(document.items) ? document.items : [];

        const expectedQuantities = new Map<string, number>();

        for (const item of items) {
          const productId = getId(item?.product);

          if (
            !productId ||
            !validNumber(item?.quantity) ||
            item.quantity <= 0
          ) {
            documentResults.push({
              type: group.type,
              documentNo: document.purchaseNo ?? document.saleNo,
              productCode: "INVALID",
              issues: "INVALID_DOCUMENT_ITEM",
            });

            summary.documentQuantityMismatches++;

            continue;
          }

          expectedQuantities.set(
            productId,
            (expectedQuantities.get(productId) ?? 0) + item.quantity,
          );
        }

        for (const [productId, expectedQuantity] of expectedQuantities) {
          const key = JSON.stringify([group.type, documentId, productId]);

          expectedKeys.add(key);

          const actualQuantity = actualDocumentQuantities.get(key) ?? 0;

          const matches = equal(expectedQuantity, actualQuantity);

          if (!matches) {
            summary.documentQuantityMismatches++;
          }

          documentResults.push({
            type: group.type,
            documentNo: document.purchaseNo ?? document.saleNo,
            productCode: productMap.get(productId)?.productCode ?? "INVALID",
            isActive: document.isActive,
            expectedQuantity,
            actualQuantity,
            difference: actualQuantity - expectedQuantity,
            matches,
          });
        }
      }
    }

    for (const [key, actualQuantity] of actualDocumentQuantities) {
      if (expectedKeys.has(key)) continue;

      const [type, documentId, productId] = JSON.parse(key) as [
        string,
        string,
        string,
      ];

      summary.documentQuantityMismatches++;

      documentResults.push({
        type,
        documentNo: documentId,
        productCode: productMap.get(productId)?.productCode ?? "INVALID",
        expectedQuantity: 0,
        actualQuantity,
        issues: "UNEXPECTED_DOCUMENT_MOVEMENT",
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nSTOCK TRANSACTION AUDIT\n");

    console.table(results);

    console.log("\nSTOCK OWNERSHIP EVIDENCE\n");

    console.table(ownershipResults);

    console.log("\nSTOCK MOVEMENT TOTALS\n");

    console.table(
      Array.from(movementTotals.entries()).map(([type, totals]) => ({
        type,
        count: totals.count,
        inward: totals.inward,
        outward: totals.outward,
        net: totals.inward - totals.outward,
      })),
    );

    console.log("\nSTOCK CONTINUITY BREAKS\n");

    console.table(continuityResults);

    console.log("\nCURRENT PRODUCT STOCK RECONCILIATION\n");

    console.table(stockResults);

    console.log("\nPURCHASE AND SALES QUANTITY RECONCILIATION\n");

    console.table(documentResults);

    console.log("\nSTOCK TRANSACTION INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,
        key: JSON.stringify(index.key),
        unique: index.name === "_id_" || index.unique === true,
        sparse: index.sparse ?? false,
        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nSTOCK TRANSACTION AUDIT SUMMARY\n");

    console.table({
      ...summary,
      inspectedProducts: products.length,
      inspectedPurchases: purchases.length,
      inspectedSales: sales.length,
      totalProductStock,
      stockTransactionIndexes: indexes.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditStockTransactions().catch((error: unknown) => {
  if (error instanceof Error) {
    const safeMessage = error.message.replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "[REDACTED_MONGODB_URI]",
    );

    console.error("\nSTOCK TRANSACTION AUDIT FAILED");

    console.error("Error name:", error.name);

    console.error("Error message:", safeMessage);
  } else {
    console.error("\nSTOCK TRANSACTION AUDIT FAILED: Unknown error");
  }

  process.exitCode = 1;
});
