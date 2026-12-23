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

const PAYMENT_STATUSES = new Set(["PAID", "PARTIAL", "DUE"]);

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
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function validNumber(
  value: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER / 100,
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function toPaise(value: number): number {
  return Math.round(value * 100);
}

function moneyMatches(actual: unknown, expected: number): boolean {
  return (
    validNumber(actual) &&
    Number.isFinite(expected) &&
    toPaise(actual) === toPaise(expected)
  );
}

function formatMoney(value: unknown): string {
  return validNumber(value) ? value.toFixed(2) : "INVALID";
}

function addDuplicate(
  map: Map<string, string[]>,
  key: string,
  id: string,
): void {
  if (!key) return;

  const existing = map.get(key) ?? [];

  existing.push(id);

  map.set(key, existing);
}

function getDuplicates(map: Map<string, string[]>) {
  return Array.from(map.entries())
    .filter(([, ids]) => ids.length > 1)
    .map(([number, ids]) => ({
      number,
      count: ids.length,
      records: ids.join(", "),
    }));
}

/* ========================================================================== */
/* AUDIT                                                                      */
/* ========================================================================== */

async function auditPurchases(): Promise<void> {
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

    console.log("\nDATABASE CONNECTED — READ-ONLY PURCHASE AUDIT\n");

    /* ---------------------------------------------------------------------- */
    /* LOAD RECORDS                                                           */
    /* ---------------------------------------------------------------------- */

    const [
      purchases,
      suppliers,
      products,
      businesses,
      users,
      payments,
      sales,
      settings,
      indexes,
    ] = await Promise.all([
      db
        .collection("purchases")
        .find({})
        .project({
          _id: 1,
          businessId: 1,
          purchaseNo: 1,
          invoiceNo: 1,
          supplier: 1,
          purchaseDate: 1,
          dueDate: 1,
          items: 1,
          subtotal: 1,
          taxAmount: 1,
          discount: 1,
          transportCharge: 1,
          grandTotal: 1,
          paidAmount: 1,
          dueAmount: 1,
          paymentMethod: 1,
          paymentStatus: 1,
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
          createdBy: 1,
          isActive: 1,
        })
        .toArray(),

      db
        .collection("products")
        .find({})
        .project({
          _id: 1,
          productCode: 1,
          businessId: 1,
          createdBy: 1,
          isActive: 1,
          isDeleted: 1,
        })
        .toArray(),

      db
        .collection("businesses")
        .find({})
        .project({
          _id: 1,
          name: 1,
          businessId: 1,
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

      db
        .collection("supplierpayments")
        .find({})
        .project({
          _id: 1,
          supplier: 1,
          businessId: 1,
          referencePurchase: 1,
          paymentType: 1,
          amount: 1,
          isActive: 1,
        })
        .toArray(),

      db
        .collection("sales")
        .find({})
        .project({
          _id: 1,
          businessId: 1,
          saleNo: 1,
          invoiceNo: 1,
          createdBy: 1,
          isActive: 1,
        })
        .toArray(),

      db
        .collection("settings")
        .find({})
        .project({
          _id: 1,
          "users.businessId": 1,
          "invoice.prefix": 1,
          "invoice.nextNumber": 1,
          "numbering.purchase": 1,
          "numbering.sale": 1,
          isActive: 1,
        })
        .toArray(),

      db.collection("purchases").indexes(),
    ]);

    /* ---------------------------------------------------------------------- */
    /* LOOKUP MAPS                                                            */
    /* ---------------------------------------------------------------------- */

    const supplierMap = new Map(
      suppliers.map((item) => [item._id.toString(), item]),
    );

    const productMap = new Map(
      products.map((item) => [item._id.toString(), item]),
    );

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
      totalPurchases: purchases.length,
      activePurchases: 0,
      inactivePurchases: 0,
      invalidStatus: 0,

      assignedBusiness: 0,
      missingBusiness: 0,
      invalidBusiness: 0,
      ownershipCandidates: 0,
      ownershipConflicts: 0,
      unresolvedOwnership: 0,

      missingPurchaseNo: 0,
      missingInvoiceNo: 0,

      invalidSupplierReference: 0,
      inactiveSupplierReferences: 0,
      invalidProductReferences: 0,
      inactiveProductReferences: 0,
      deletedProductReferences: 0,

      invalidCreator: 0,
      invalidUpdater: 0,

      invalidPurchaseDate: 0,
      invalidDueDate: 0,
      dueDateBeforePurchase: 0,
      invalidCreatedAt: 0,
      invalidUpdatedAt: 0,

      emptyPurchases: 0,
      totalItems: 0,
      invalidItems: 0,
      duplicateProductLines: 0,

      invalidQuantity: 0,
      invalidPurchasePrice: 0,
      invalidSellingPrice: 0,
      invalidItemDiscount: 0,
      invalidGSTRate: 0,

      itemSubtotalMismatch: 0,
      itemTaxMismatch: 0,
      itemTotalMismatch: 0,

      invalidFinancialFields: 0,
      subtotalMismatch: 0,
      discountMismatch: 0,
      taxAmountMismatch: 0,
      grandTotalMismatch: 0,
      paidAmountExceedsTotal: 0,
      dueAmountMismatch: 0,
      paymentStatusMismatch: 0,
      invalidPaymentStatus: 0,
      invalidPaymentMethod: 0,
      creditWithPayment: 0,

      purchasesWithIssues: 0,
    };

    const totals = {
      subtotal: 0,
      discount: 0,
      tax: 0,
      transport: 0,
      grandTotal: 0,
      paid: 0,
      due: 0,
      previousDuePayments: 0,
    };

    const purchaseNumberMap = new Map<string, string[]>();

    const invoiceNumberMap = new Map<string, string[]>();

    const sharedInvoiceMap = new Map<string, string[]>();

    const results = [];
    const ownershipResults = [];
    const financialResults = [];
    const itemResults = [];
    const historicalInvoices = [];

    /* ---------------------------------------------------------------------- */
    /* PURCHASE AUDIT                                                         */
    /* ---------------------------------------------------------------------- */

    for (const purchase of purchases) {
      const issues: string[] = [];

      const purchaseId = purchase._id.toString();

      const purchaseNo = normalize(purchase.purchaseNo) || purchaseId;

      const invoiceNo = normalize(purchase.invoiceNo);

      const supplierId = getId(purchase.supplier);

      const supplier = supplierId ? supplierMap.get(supplierId) : undefined;

      const businessId = getId(purchase.businessId);

      const creatorId = getId(purchase.createdBy);

      /* -------------------------------------------------------------------- */
      /* STATUS AND IDENTIFIERS                                               */
      /* -------------------------------------------------------------------- */

      if (purchase.isActive === true) {
        summary.activePurchases++;
      } else if (purchase.isActive === false) {
        summary.inactivePurchases++;
      } else {
        summary.invalidStatus++;

        issues.push("INVALID_STATUS");
      }

      if (!normalize(purchase.purchaseNo)) {
        summary.missingPurchaseNo++;

        issues.push("MISSING_PURCHASE_NO");
      }

      if (!invoiceNo) {
        summary.missingInvoiceNo++;

        issues.push("MISSING_INVOICE_NO");
      }

      addDuplicate(
        purchaseNumberMap,
        normalize(purchase.purchaseNo),
        purchaseId,
      );

      addDuplicate(invoiceNumberMap, invoiceNo, purchaseId);

      addDuplicate(sharedInvoiceMap, invoiceNo, `PURCHASE:${purchaseNo}`);

      /* -------------------------------------------------------------------- */
      /* SUPPLIER AND ACTORS                                                  */
      /* -------------------------------------------------------------------- */

      if (!supplier || !(purchase.supplier instanceof Types.ObjectId)) {
        summary.invalidSupplierReference++;

        issues.push("INVALID_SUPPLIER_REFERENCE");
      }

      if (supplier?.isActive === false) {
        summary.inactiveSupplierReferences++;
      }

      if (
        !creatorId ||
        !userMap.has(creatorId) ||
        !(purchase.createdBy instanceof Types.ObjectId)
      ) {
        summary.invalidCreator++;

        issues.push("INVALID_CREATOR");
      }

      if (purchase.updatedBy != null) {
        const updaterId = getId(purchase.updatedBy);

        if (
          !updaterId ||
          !userMap.has(updaterId) ||
          !(purchase.updatedBy instanceof Types.ObjectId)
        ) {
          summary.invalidUpdater++;

          issues.push("INVALID_UPDATER");
        }
      }

      /* -------------------------------------------------------------------- */
      /* DATE VALIDATION                                                      */
      /* -------------------------------------------------------------------- */

      if (!validDate(purchase.purchaseDate)) {
        summary.invalidPurchaseDate++;

        issues.push("INVALID_PURCHASE_DATE");
      }

      if (purchase.dueDate != null) {
        if (!validDate(purchase.dueDate)) {
          summary.invalidDueDate++;

          issues.push("INVALID_DUE_DATE");
        } else if (
          validDate(purchase.purchaseDate) &&
          purchase.dueDate.getTime() < purchase.purchaseDate.getTime()
        ) {
          summary.dueDateBeforePurchase++;

          issues.push("DUE_DATE_BEFORE_PURCHASE");
        }
      }

      if (!validDate(purchase.createdAt)) {
        summary.invalidCreatedAt++;

        issues.push("INVALID_CREATED_AT");
      }

      if (!validDate(purchase.updatedAt)) {
        summary.invalidUpdatedAt++;

        issues.push("INVALID_UPDATED_AT");
      }

      /* -------------------------------------------------------------------- */
      /* OWNERSHIP EVIDENCE                                                   */
      /* -------------------------------------------------------------------- */

      const evidence = new Set<string>();

      const productBusinessIds = new Set<string>();

      const actorBusinessGroups: string[][] = [];

      let invalidEvidence = false;

      let invalidProductReference = false;

      function addBusinessEvidence(value: unknown): void {
        if (value == null) return;

        const id = getId(value);

        if (!id || !businessMap.has(id) || !(value instanceof Types.ObjectId)) {
          invalidEvidence = true;

          return;
        }

        evidence.add(id);
      }

      function addActorEvidence(value: unknown): string[] {
        const ids = getActorBusinesses(value);

        actorBusinessGroups.push(ids);

        if (ids.length === 1) {
          evidence.add(ids[0]);
        }

        return ids;
      }

      if (purchase.businessId == null) {
        summary.missingBusiness++;

        issues.push("MISSING_BUSINESS");
      } else if (
        !businessId ||
        !businessMap.has(businessId) ||
        !(purchase.businessId instanceof Types.ObjectId)
      ) {
        summary.invalidBusiness++;

        issues.push("INVALID_BUSINESS");
      } else {
        summary.assignedBusiness++;
      }

      addBusinessEvidence(purchase.businessId);

      addBusinessEvidence(supplier?.businessId);

      const actorBusinesses = addActorEvidence(purchase.createdBy);

      const supplierActorBusinesses = addActorEvidence(supplier?.createdBy);

      /* -------------------------------------------------------------------- */
      /* PURCHASE ITEMS                                                       */
      /* -------------------------------------------------------------------- */

      const items: unknown[] = Array.isArray(purchase.items)
        ? purchase.items
        : [];

      if (items.length === 0) {
        summary.emptyPurchases++;

        issues.push("EMPTY_PURCHASE");
      }

      let expectedSubtotal = 0;
      let expectedDiscount = 0;
      let expectedTax = 0;

      let itemInputsValid = items.length > 0;

      const seenProducts = new Set<string>();

      for (const [index, rawItem] of items.entries()) {
        summary.totalItems++;

        const itemIssues: string[] = [];

        if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
          summary.invalidItems++;

          itemInputsValid = false;

          issues.push(`INVALID_ITEM_${index + 1}`);

          itemResults.push({
            purchaseNo,
            line: index + 1,
            issues: "INVALID_ITEM_OBJECT",
          });

          continue;
        }

        const item = rawItem as Record<string, unknown>;

        const productId = getId(item.product);

        const product = productId ? productMap.get(productId) : undefined;

        if (!product || !(item.product instanceof Types.ObjectId)) {
          summary.invalidProductReferences++;

          invalidProductReference = true;

          itemIssues.push("INVALID_PRODUCT_REFERENCE");
        }

        if (product?.isActive === false) {
          summary.inactiveProductReferences++;
        }

        if (product?.isDeleted === true) {
          summary.deletedProductReferences++;
        }

        if (productId) {
          if (seenProducts.has(productId)) {
            summary.duplicateProductLines++;

            itemIssues.push("REPEATED_PRODUCT_LINE");
          }

          seenProducts.add(productId);
        }

        if (product) {
          addBusinessEvidence(product.businessId);

          const id = getId(product.businessId);

          if (
            id &&
            businessMap.has(id) &&
            product.businessId instanceof Types.ObjectId
          ) {
            productBusinessIds.add(id);
          }

          addActorEvidence(product.createdBy);
        }

        const quantityValid = validNumber(item.quantity, 1);

        const purchasePriceValid = validNumber(item.purchasePrice);

        const sellingPriceValid = validNumber(item.sellingPrice);

        const discountValid = validNumber(item.discount, 0, 100);

        const gstValid = validNumber(item.gstRate, 0, 100);

        if (!quantityValid) {
          summary.invalidQuantity++;

          itemIssues.push("INVALID_QUANTITY");
        }

        if (!purchasePriceValid) {
          summary.invalidPurchasePrice++;

          itemIssues.push("INVALID_PURCHASE_PRICE");
        }

        if (!sellingPriceValid) {
          summary.invalidSellingPrice++;

          itemIssues.push("INVALID_SELLING_PRICE");
        }

        if (!discountValid) {
          summary.invalidItemDiscount++;

          itemIssues.push("INVALID_DISCOUNT");
        }

        if (!gstValid) {
          summary.invalidGSTRate++;

          itemIssues.push("INVALID_GST_RATE");
        }

        let calculatedSubtotal: number | null = null;
        let calculatedDiscount: number | null = null;
        let calculatedTax: number | null = null;
        let calculatedTotal: number | null = null;

        if (quantityValid && purchasePriceValid && discountValid && gstValid) {
          const quantity = item.quantity as number;

          const price = item.purchasePrice as number;

          const discountRate = item.discount as number;

          const gstRate = item.gstRate as number;

          const subtotal = quantity * price;

          const discount = (subtotal * discountRate) / 100;

          const taxable = subtotal - discount;

          const tax = (taxable * gstRate) / 100;

          const total = taxable + tax;

          if (
            !validNumber(subtotal) ||
            !validNumber(discount) ||
            !validNumber(tax) ||
            !validNumber(total)
          ) {
            itemInputsValid = false;

            itemIssues.push("CALCULATION_OUT_OF_RANGE");
          } else {
            calculatedSubtotal = subtotal;
            calculatedDiscount = discount;
            calculatedTax = tax;
            calculatedTotal = total;

            expectedSubtotal += subtotal;
            expectedDiscount += discount;
            expectedTax += tax;

            if (!moneyMatches(item.subtotal, subtotal)) {
              summary.itemSubtotalMismatch++;

              itemIssues.push("ITEM_SUBTOTAL_MISMATCH");
            }

            if (!moneyMatches(item.tax, tax)) {
              summary.itemTaxMismatch++;

              itemIssues.push("ITEM_TAX_MISMATCH");
            }

            if (!moneyMatches(item.total, total)) {
              summary.itemTotalMismatch++;

              itemIssues.push("ITEM_TOTAL_MISMATCH");
            }
          }
        } else {
          itemInputsValid = false;
        }

        if (itemIssues.length > 0) {
          issues.push(`ITEM_${index + 1}_ISSUES`);
        }

        itemResults.push({
          purchaseNo,
          line: index + 1,
          productCode: product?.productCode ?? "INVALID",
          quantity: item.quantity,
          purchasePrice: item.purchasePrice,
          sellingPrice: item.sellingPrice,
          discountRate: item.discount,
          gstRate: item.gstRate,
          storedSubtotal: item.subtotal,
          expectedSubtotal: calculatedSubtotal,
          expectedDiscount: calculatedDiscount,
          storedTax: item.tax,
          expectedTax: calculatedTax,
          storedTotal: item.total,
          expectedTotal: calculatedTotal,
          issues: itemIssues.join(", ") || "NONE",
        });
      }

      /* -------------------------------------------------------------------- */
      /* RELATED SUPPLIER PAYMENTS                                            */
      /* -------------------------------------------------------------------- */

      const relatedPayments = payments.filter(
        (payment) => getId(payment.referencePurchase) === purchaseId,
      );

      let paymentReferenceConflict = false;

      for (const payment of relatedPayments) {
        addBusinessEvidence(payment.businessId);

        if (getId(payment.supplier) !== supplierId) {
          paymentReferenceConflict = true;

          issues.push("RELATED_PAYMENT_SUPPLIER_MISMATCH");
        }
      }

      /* -------------------------------------------------------------------- */
      /* RESOLVE OWNERSHIP                                                    */
      /* -------------------------------------------------------------------- */

      const evidenceIds = Array.from(evidence);

      const candidateId = evidenceIds.length === 1 ? evidenceIds[0] : null;

      const actorAuthorized = Boolean(
        candidateId && actorBusinesses.includes(candidateId),
      );

      const actorConflict = Boolean(
        candidateId &&
        actorBusinessGroups.some(
          (ids) => ids.length > 0 && !ids.includes(candidateId),
        ),
      );

      const conflict =
        invalidEvidence ||
        evidenceIds.length > 1 ||
        actorConflict ||
        paymentReferenceConflict;

      let ownershipStatus = "UNRESOLVED";

      if (conflict) {
        ownershipStatus = "CONFLICT";

        summary.ownershipConflicts++;

        issues.push("OWNERSHIP_CONFLICT");
      } else if (
        candidateId &&
        actorAuthorized &&
        supplier &&
        purchase.supplier instanceof Types.ObjectId &&
        purchase.createdBy instanceof Types.ObjectId &&
        !invalidProductReference &&
        items.length > 0 &&
        productBusinessIds.size === 1 &&
        productBusinessIds.has(candidateId)
      ) {
        if (
          businessId === candidateId &&
          purchase.businessId instanceof Types.ObjectId
        ) {
          ownershipStatus = "ASSIGNED";
        } else if (purchase.businessId == null) {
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

      const financialFields = [
        "subtotal",
        "discount",
        "taxAmount",
        "transportCharge",
        "grandTotal",
        "paidAmount",
        "dueAmount",
      ] as const;

      const invalidFields = financialFields.filter(
        (field) => !validNumber(purchase[field]),
      );

      const financialDataValid = invalidFields.length === 0;

      if (!financialDataValid) {
        summary.invalidFinancialFields += invalidFields.length;

        issues.push(`INVALID_FINANCIAL_FIELDS:${invalidFields.join("|")}`);
      }

      let expectedGrandTotal: number | null = null;

      if (itemInputsValid && validNumber(purchase.transportCharge)) {
        expectedGrandTotal =
          expectedSubtotal -
          expectedDiscount +
          expectedTax +
          purchase.transportCharge;

        if (!moneyMatches(purchase.subtotal, expectedSubtotal)) {
          summary.subtotalMismatch++;

          issues.push("SUBTOTAL_MISMATCH");
        }

        if (!moneyMatches(purchase.discount, expectedDiscount)) {
          summary.discountMismatch++;

          issues.push("DISCOUNT_MISMATCH");
        }

        if (!moneyMatches(purchase.taxAmount, expectedTax)) {
          summary.taxAmountMismatch++;

          issues.push("TAX_AMOUNT_MISMATCH");
        }

        if (!moneyMatches(purchase.grandTotal, expectedGrandTotal)) {
          summary.grandTotalMismatch++;

          issues.push("GRAND_TOTAL_MISMATCH");
        }
      }

      let expectedDue: number | null = null;

      let expectedPaymentStatus: string | null = null;

      if (
        validNumber(purchase.grandTotal) &&
        validNumber(purchase.paidAmount)
      ) {
        const grandPaise = toPaise(purchase.grandTotal);

        const paidPaise = toPaise(purchase.paidAmount);

        if (paidPaise > grandPaise) {
          summary.paidAmountExceedsTotal++;

          issues.push("PAID_AMOUNT_EXCEEDS_GRAND_TOTAL");
        }

        expectedDue = Math.max(0, grandPaise - paidPaise) / 100;

        expectedPaymentStatus =
          paidPaise >= grandPaise ? "PAID" : paidPaise > 0 ? "PARTIAL" : "DUE";

        if (!moneyMatches(purchase.dueAmount, expectedDue)) {
          summary.dueAmountMismatch++;

          issues.push("DUE_AMOUNT_MISMATCH");
        }

        if (purchase.paymentStatus !== expectedPaymentStatus) {
          summary.paymentStatusMismatch++;

          issues.push("PAYMENT_STATUS_MISMATCH");
        }
      }

      if (!PAYMENT_STATUSES.has(purchase.paymentStatus)) {
        summary.invalidPaymentStatus++;

        issues.push("INVALID_PAYMENT_STATUS");
      }

      if (!PAYMENT_METHODS.has(purchase.paymentMethod)) {
        summary.invalidPaymentMethod++;

        issues.push("INVALID_PAYMENT_METHOD");
      }

      if (
        purchase.paymentMethod === "CREDIT" &&
        validNumber(purchase.paidAmount) &&
        toPaise(purchase.paidAmount) > 0
      ) {
        summary.creditWithPayment++;

        issues.push("CREDIT_WITH_PAID_AMOUNT");
      }

      /* -------------------------------------------------------------------- */
      /* TOTALS                                                               */
      /* -------------------------------------------------------------------- */

      const previousDuePayments = relatedPayments.filter(
        (payment) =>
          payment.isActive === true && payment.paymentType === "PREVIOUS_DUE",
      );

      const previousDuePaise = previousDuePayments.reduce(
        (sum, payment) =>
          sum + (validNumber(payment.amount) ? toPaise(payment.amount) : 0),
        0,
      );

      if (purchase.isActive === true && financialDataValid) {
        totals.subtotal += toPaise(purchase.subtotal);

        totals.discount += toPaise(purchase.discount);

        totals.tax += toPaise(purchase.taxAmount);

        totals.transport += toPaise(purchase.transportCharge);

        totals.grandTotal += toPaise(purchase.grandTotal);

        totals.paid += toPaise(purchase.paidAmount);

        totals.due += toPaise(purchase.dueAmount);

        totals.previousDuePayments += previousDuePaise;
      }

      /* -------------------------------------------------------------------- */
      /* RESULTS                                                              */
      /* -------------------------------------------------------------------- */

      if (issues.length > 0) {
        summary.purchasesWithIssues++;
      }

      results.push({
        purchaseId,
        purchaseNo,
        invoiceNo: purchase.invoiceNo ?? "MISSING",
        supplierCode: supplier?.supplierCode ?? "INVALID",
        items: items.length,
        business: businessId
          ? (businessMap.get(businessId)?.name ?? "INVALID")
          : "MISSING",
        candidateBusiness: candidateId
          ? businessMap.get(candidateId)?.name
          : "UNRESOLVED",
        ownershipStatus,
        isActive: purchase.isActive,
        issues: issues.join(", ") || "NONE",
      });

      ownershipResults.push({
        purchaseNo,
        creatorId: creatorId ?? "INVALID",
        actorBusinesses: actorBusinesses.join(", ") || "NONE",
        supplierActorBusinesses: supplierActorBusinesses.join(", ") || "NONE",
        productBusinesses: Array.from(productBusinessIds).join(", ") || "NONE",
        candidateBusinessId: candidateId ?? "UNRESOLVED",
        actorAuthorized,
        ownershipStatus,
      });

      financialResults.push({
        purchaseNo,
        subtotal: formatMoney(purchase.subtotal),
        discount: formatMoney(purchase.discount),
        tax: formatMoney(purchase.taxAmount),
        transport: formatMoney(purchase.transportCharge),
        grandTotal: formatMoney(purchase.grandTotal),
        expectedGrandTotal:
          expectedGrandTotal === null
            ? "UNAVAILABLE"
            : expectedGrandTotal.toFixed(2),
        paid: formatMoney(purchase.paidAmount),
        due: formatMoney(purchase.dueAmount),
        expectedDue:
          expectedDue === null ? "UNAVAILABLE" : expectedDue.toFixed(2),
        previousDuePaid: (previousDuePaise / 100).toFixed(2),
        paymentMethod: purchase.paymentMethod,
        paymentStatus: purchase.paymentStatus,
        expectedPaymentStatus,
        financialDataValid,
      });

      historicalInvoices.push({
        collection: "PURCHASE",
        documentNo: purchaseNo,
        invoiceNo: purchase.invoiceNo ?? "MISSING",
        businessId: businessId ?? "MISSING",
        candidateBusinessId: candidateId ?? "UNRESOLVED",
        isActive: purchase.isActive,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* HISTORICAL SALES INVOICE NUMBERS                                       */
    /* ---------------------------------------------------------------------- */

    for (const sale of sales) {
      const saleNo = normalize(sale.saleNo) || sale._id.toString();

      const invoiceNo = normalize(sale.invoiceNo);

      addDuplicate(sharedInvoiceMap, invoiceNo, `SALE:${saleNo}`);

      const businessId = getId(sale.businessId);

      const actorBusinesses = getActorBusinesses(sale.createdBy);

      const candidateId =
        businessId ??
        (actorBusinesses.length === 1 ? actorBusinesses[0] : null);

      historicalInvoices.push({
        collection: "SALE",
        documentNo: saleNo,
        invoiceNo: sale.invoiceNo ?? "MISSING",
        businessId: businessId ?? "MISSING",
        candidateBusinessId: candidateId ?? "UNRESOLVED",
        isActive: sale.isActive,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* INVOICE COUNTER CHECK                                                 */
    /* ---------------------------------------------------------------------- */

    const counterResults = [];

    for (const setting of settings) {
      if (setting.isActive !== true) continue;

      const prefix = normalize(setting.invoice?.prefix);

      const nextNumber = setting.invoice?.nextNumber;

      const validCounter =
        typeof nextNumber === "number" &&
        Number.isSafeInteger(nextNumber) &&
        nextNumber >= 1;

      const business = businesses.find(
        (item) => item.businessId === setting.users?.businessId,
      );

      const scopeId = business?._id.toString();

      const generatedInvoice =
        prefix && validCounter ? `${prefix}-${nextNumber}` : null;

      const matchingInvoices = historicalInvoices
        .filter((item) => scopeId && item.candidateBusinessId === scopeId)
        .map((item) => normalize(item.invoiceNo))
        .filter((invoice) => prefix && invoice.startsWith(`${prefix}-`))
        .map((invoice) => invoice.slice(prefix.length + 1))
        .filter((suffix) => /^\d+$/.test(suffix))
        .map(Number)
        .filter(Number.isSafeInteger);

      const highestExistingNumber = matchingInvoices.reduce(
        (max, value) => Math.max(max, value),
        0,
      );

      counterResults.push({
        business: business?.name ?? "UNRESOLVED",
        configuredPrefix: prefix,
        nextNumber,
        generatedInvoice: generatedInvoice ?? "INVALID",
        highestMatchingNumber: highestExistingNumber,
        matchingHistoricalInvoices: matchingInvoices.length,
        exactExistingMatches: generatedInvoice
          ? (sharedInvoiceMap.get(generatedInvoice)?.join(", ") ?? "NONE")
          : "UNAVAILABLE",
        counterBehindExisting:
          validCounter && highestExistingNumber >= nextNumber,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DUPLICATE RESULTS                                                     */
    /* ---------------------------------------------------------------------- */

    const duplicatePurchaseNumbers = getDuplicates(purchaseNumberMap);

    const duplicatePurchaseInvoices = getDuplicates(invoiceNumberMap);

    const sharedInvoiceDuplicates = getDuplicates(sharedInvoiceMap);

    /* ---------------------------------------------------------------------- */
    /* DISPLAY                                                               */
    /* ---------------------------------------------------------------------- */

    console.log("\nPURCHASE OWNERSHIP AUDIT\n");

    console.table(results);

    console.log("\nPURCHASE OWNERSHIP EVIDENCE\n");

    console.table(ownershipResults);

    console.log("\nPURCHASE ITEM AUDIT\n");

    console.table(itemResults);

    console.log("\nPURCHASE FINANCIAL AUDIT\n");

    console.table(financialResults);

    console.log("\nACTIVE PURCHASE FINANCIAL TOTALS\n");

    console.table(
      Object.fromEntries(
        Object.entries(totals).map(([key, value]) => [
          key,
          (value / 100).toFixed(2),
        ]),
      ),
    );

    console.log("\nDUPLICATE PURCHASE NUMBERS\n");

    console.table(duplicatePurchaseNumbers);

    console.log("\nDUPLICATE PURCHASE INVOICES\n");

    console.table(duplicatePurchaseInvoices);

    console.log("\nHISTORICAL PURCHASE AND SALES INVOICES\n");

    console.table(historicalInvoices);

    console.log("\nSHARED INVOICE NUMBER COLLISIONS\n");

    console.table(sharedInvoiceDuplicates);

    console.log("\nINVOICE COUNTER AUDIT\n");

    console.table(counterResults);

    console.log("\nPURCHASE DATABASE INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,
        key: JSON.stringify(index.key),
        unique: index.name === "_id_" || index.unique === true,
        sparse: index.sparse ?? false,
        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nPURCHASE AUDIT SUMMARY\n");

    console.table({
      ...summary,
      duplicatePurchaseNumberGroups: duplicatePurchaseNumbers.length,
      duplicatePurchaseInvoiceGroups: duplicatePurchaseInvoices.length,
      sharedInvoiceCollisionGroups: sharedInvoiceDuplicates.length,
      inspectedSalesInvoices: sales.length,
      purchaseIndexes: indexes.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditPurchases().catch((error: unknown) => {
  if (error instanceof Error) {
    const safeMessage = error.message.replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "[REDACTED_MONGODB_URI]",
    );

    console.error("\nPURCHASE AUDIT FAILED");

    console.error("Error name:", error.name);

    console.error("Error message:", safeMessage);
  } else {
    console.error("\nPURCHASE AUDIT FAILED: Unknown error");
  }

  process.exitCode = 1;
});
