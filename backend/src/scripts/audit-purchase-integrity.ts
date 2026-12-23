import mongoose, { Types } from "mongoose";
import { env } from "../config/env.js";

// ======================================================
// PURCHASE CROSS-MODULE INTEGRITY AUDIT
// READ ONLY — NO DATABASE MUTATIONS
// ======================================================

type Row = Record<string, any>;

type AuditIssue = {
  module: string;
  record: string;
  issue: string;
  severity: "ERROR" | "WARNING";
};

const issues: AuditIssue[] = [];

const EPSILON = 0.000001;

// ======================================================
// HELPERS
// ======================================================

function getId(value: unknown): string | null {
  if (value instanceof Types.ObjectId) {
    return value.toHexString();
  }

  if (typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value)) {
    return value.toLowerCase();
  }

  return null;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function matches(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPSILON;
}

function moneyMatches(a: number, b: number): boolean {
  return matches(roundMoney(a), roundMoney(b));
}

function addIssue(
  module: string,
  record: string,
  issue: string,
  severity: "ERROR" | "WARNING" = "ERROR",
): void {
  issues.push({
    module,
    record,
    issue,
    severity,
  });
}

function mapById(rows: Row[]): Map<string, Row> {
  const result = new Map<string, Row>();

  for (const row of rows) {
    const id = getId(row._id);

    if (id) {
      result.set(id, row);
    }
  }

  return result;
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

// ======================================================
// MAIN AUDIT
// ======================================================

async function auditPurchaseIntegrity(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000,
  });

  console.log("\nDATABASE CONNECTED — READ-ONLY INTEGRITY AUDIT\n");

  const database = mongoose.connection.db;

  if (!database) {
    throw new Error("Database connection unavailable");
  }

  const db = database;

  // ====================================================
  // LOAD REQUIRED COLLECTIONS
  // ====================================================

  const requiredCollections = [
    "businesses",
    "users",
    "settings",
    "suppliers",
    "supplierpayments",
    "purchases",
    "products",
    "sales",
    "stocktransactions",
  ];

  const existingCollections = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map(
      (collection) => collection.name,
    ),
  );

  for (const name of requiredCollections) {
    if (!existingCollections.has(name)) {
      throw new Error(`Required collection missing: ${name}`);
    }
  }

  async function read(
    collection: string,
    projection: Record<string, number>,
  ): Promise<Row[]> {
    return db.collection(collection).find({}, { projection }).toArray();
  }

  const [
    businesses,
    users,
    settings,
    suppliers,
    payments,
    purchases,
    products,
    sales,
    stockTransactions,
  ] = await Promise.all([
    read("businesses", {
      _id: 1,
      businessId: 1,
      businessName: 1,
      name: 1,
      owner: 1,
      ownerId: 1,
      isActive: 1,
      status: 1,
    }),

    read("users", {
      _id: 1,
      role: 1,
      owner: 1,
      isOwner: 1,
      isActive: 1,
    }),

    read("settings", {
      _id: 1,
      "users.businessId": 1,
      createdBy: 1,
      isActive: 1,
      invoice: 1,
      numbering: 1,
    }),

    read("suppliers", {
      _id: 1,
      supplierCode: 1,
      businessId: 1,
      openingBalance: 1,
      isActive: 1,
      createdBy: 1,
    }),

    read("supplierpayments", {
      _id: 1,
      businessId: 1,
      supplier: 1,
      amount: 1,
      paymentType: 1,
      paymentMethod: 1,
      referencePurchase: 1,
      paymentDate: 1,
      isActive: 1,
      createdBy: 1,
    }),

    read("purchases", {
      _id: 1,
      businessId: 1,
      purchaseNo: 1,
      invoiceNo: 1,
      supplier: 1,
      items: 1,
      subtotal: 1,
      taxAmount: 1,
      discount: 1,
      transportCharge: 1,
      grandTotal: 1,
      paidAmount: 1,
      dueAmount: 1,
      paymentStatus: 1,
      isActive: 1,
      createdBy: 1,
    }),

    read("products", {
      _id: 1,
      productCode: 1,
      businessId: 1,
      stock: 1,
      isActive: 1,
      isDeleted: 1,
      createdBy: 1,
    }),

    read("sales", {
      _id: 1,
      businessId: 1,
      saleNo: 1,
      invoiceNo: 1,
      items: 1,
      isActive: 1,
      createdBy: 1,
    }),

    read("stocktransactions", {
      _id: 1,
      businessId: 1,
      product: 1,
      referenceId: 1,
      referenceNo: 1,
      type: 1,
      quantity: 1,
      previousStock: 1,
      currentStock: 1,
      direction: 1,
      createdBy: 1,
      createdAt: 1,
    }),
  ]);

  const businessMap = mapById(businesses);
  const userMap = mapById(users);
  const supplierMap = mapById(suppliers);
  const purchaseMap = mapById(purchases);
  const productMap = mapById(products);
  const saleMap = mapById(sales);

  console.log("COLLECTION COUNTS");

  console.table({
    businesses: businesses.length,
    users: users.length,
    settings: settings.length,
    suppliers: suppliers.length,
    supplierPayments: payments.length,
    purchases: purchases.length,
    products: products.length,
    sales: sales.length,
    stockTransactions: stockTransactions.length,
  });

  // ====================================================
  // BUSINESS OWNERSHIP RESOLUTION
  // ====================================================

  function actorBusinesses(actor: unknown): string[] {
    const actorId = getId(actor);

    if (!actorId) return [];

    const user = userMap.get(actorId);

    if (!user) return [];

    return businesses
      .filter((business) => {
        const ownerId = getId(business.owner ?? business.ownerId);

        if (!ownerId) return false;

        if (user.role === "OWNER") {
          return ownerId === actorId;
        }

        return user.isOwner === false && getId(user.owner) === ownerId;
      })
      .map((business) => getId(business._id))
      .filter((id): id is string => id !== null);
  }

  function resolveBusiness(
    row: Row,
    module: string,
    label: string,
    relatedBusinesses: Array<string | null> = [],
  ): string | null {
    const explicit = getId(row.businessId);
    const actor = actorBusinesses(row.createdBy);

    const evidence = new Set<string>();

    if (row.businessId != null) {
      if (
        !(row.businessId instanceof Types.ObjectId) ||
        !explicit ||
        !businessMap.has(explicit)
      ) {
        addIssue(module, label, "INVALID_BUSINESS_ID");
        return null;
      }

      evidence.add(explicit);
    }

    if (actor.length === 1 && actor[0]) {
      evidence.add(actor[0]);
    }

    for (const businessId of relatedBusinesses) {
      if (businessId) {
        evidence.add(businessId);
      }
    }

    if (evidence.size > 1) {
      addIssue(module, label, "BUSINESS_OWNERSHIP_CONFLICT");
      return null;
    }

    const candidate = [...evidence][0] ?? null;

    if (!candidate || !actor.includes(candidate)) {
      addIssue(module, label, "UNRESOLVED_OWNERSHIP");
      return null;
    }

    if (!explicit) {
      addIssue(module, label, "MISSING_BUSINESS_ID", "WARNING");
    }

    return candidate;
  }

  const supplierBusinessMap = new Map<string, string | null>();
  const productBusinessMap = new Map<string, string | null>();
  const purchaseBusinessMap = new Map<string, string | null>();
  const saleBusinessMap = new Map<string, string | null>();

  for (const supplier of suppliers) {
    supplierBusinessMap.set(
      String(supplier._id),
      resolveBusiness(
        supplier,
        "SUPPLIER",
        String(supplier.supplierCode ?? supplier._id),
      ),
    );
  }

  for (const product of products) {
    productBusinessMap.set(
      String(product._id),
      resolveBusiness(
        product,
        "PRODUCT",
        String(product.productCode ?? product._id),
      ),
    );
  }

  // ====================================================
  // BUSINESS SETTINGS INTEGRITY
  // ====================================================

  const settingsRows: Row[] = [];

  for (const business of businesses) {
    const ownerId = getId(business.owner ?? business.ownerId);

    const relatedSettings = settings.filter(
      (setting) =>
        setting.users?.businessId === business.businessId &&
        setting.isActive === true,
    );

    const label = String(
      business.businessName ??
        business.name ??
        business.businessId ??
        business._id,
    );

    if (relatedSettings.length === 0) {
      addIssue("SETTINGS", label, "MISSING_ACTIVE_SETTINGS", "WARNING");
    }

    if (relatedSettings.length > 1) {
      addIssue("SETTINGS", label, "MULTIPLE_ACTIVE_SETTINGS");
    }

    for (const setting of relatedSettings) {
      if (getId(setting.createdBy) !== ownerId) {
        addIssue("SETTINGS", label, "SETTINGS_OWNER_MISMATCH");
      }
    }

    settingsRows.push({
      business: label,
      settingsCount: relatedSettings.length,
      invoicePrefix: relatedSettings[0]?.invoice?.prefix ?? "MISSING",
      invoiceNextNumber: relatedSettings[0]?.invoice?.nextNumber ?? "MISSING",
    });
  }

  console.log("\nBUSINESS SETTINGS INTEGRITY");
  console.table(settingsRows);

  // ====================================================
  // PURCHASE FINANCIAL AND OWNERSHIP INTEGRITY
  // ====================================================

  const purchaseRows: Row[] = [];

  for (const purchase of purchases) {
    const label = String(purchase.purchaseNo ?? purchase._id);

    const supplierId = getId(purchase.supplier);

    const supplier = supplierId ? supplierMap.get(supplierId) : undefined;

    if (!(purchase.supplier instanceof Types.ObjectId) || !supplier) {
      addIssue("PURCHASE", label, "INVALID_SUPPLIER");
    }

    const relatedBusinesses: Array<string | null> = [
      supplierId ? (supplierBusinessMap.get(supplierId) ?? null) : null,
    ];

    const items = Array.isArray(purchase.items) ? purchase.items : [];

    if (items.length === 0) {
      addIssue("PURCHASE", label, "MISSING_ITEMS");
    }

    let itemSubtotal = 0;
    let itemTax = 0;
    let itemTotal = 0;
    let itemDataValid = items.length > 0;

    for (const item of items) {
      const productId = getId(item.product);

      if (
        !(item.product instanceof Types.ObjectId) ||
        !productId ||
        !productMap.has(productId)
      ) {
        addIssue("PURCHASE", label, "INVALID_ITEM_PRODUCT");
      } else {
        relatedBusinesses.push(productBusinessMap.get(productId) ?? null);
      }

      if (
        !validNumber(item.quantity) ||
        item.quantity <= 0 ||
        !validNumber(item.subtotal) ||
        !validNumber(item.tax) ||
        !validNumber(item.total)
      ) {
        itemDataValid = false;

        addIssue("PURCHASE", label, "INVALID_ITEM_FINANCIAL_DATA");

        continue;
      }

      itemSubtotal += item.subtotal;
      itemTax += item.tax;
      itemTotal += item.total;
    }

    const businessId = resolveBusiness(
      purchase,
      "PURCHASE",
      label,
      relatedBusinesses,
    );

    purchaseBusinessMap.set(String(purchase._id), businessId);

    const financialFields = [
      "subtotal",
      "taxAmount",
      "discount",
      "transportCharge",
      "grandTotal",
      "paidAmount",
      "dueAmount",
    ];

    const financialValid = financialFields.every((field) =>
      validNumber(purchase[field]),
    );

    if (!financialValid) {
      addIssue("PURCHASE", label, "INVALID_FINANCIAL_FIELDS");
    }

    let expectedGrandTotal: number | null = null;
    let expectedDue: number | null = null;
    let expectedStatus = "UNVERIFIED";

    if (financialValid) {
      expectedGrandTotal = roundMoney(
        purchase.subtotal -
          purchase.discount +
          purchase.taxAmount +
          purchase.transportCharge,
      );

      expectedDue = roundMoney(purchase.grandTotal - purchase.paidAmount);

      expectedStatus = moneyMatches(purchase.dueAmount, 0)
        ? "PAID"
        : purchase.paidAmount > 0
          ? "PARTIAL"
          : "DUE";

      if (!moneyMatches(purchase.grandTotal, expectedGrandTotal)) {
        addIssue("PURCHASE", label, "GRAND_TOTAL_MISMATCH");
      }

      if (!moneyMatches(purchase.dueAmount, expectedDue)) {
        addIssue("PURCHASE", label, "DUE_AMOUNT_MISMATCH");
      }

      if (roundMoney(purchase.paidAmount) > roundMoney(purchase.grandTotal)) {
        addIssue("PURCHASE", label, "PURCHASE_OVERPAYMENT");
      }

      if (purchase.paymentStatus !== expectedStatus) {
        addIssue("PURCHASE", label, "PAYMENT_STATUS_MISMATCH");
      }

      if (itemDataValid) {
        if (!moneyMatches(itemSubtotal, purchase.subtotal)) {
          addIssue("PURCHASE", label, "ITEM_SUBTOTAL_MISMATCH");
        }

        if (!moneyMatches(itemTax, purchase.taxAmount)) {
          addIssue("PURCHASE", label, "ITEM_TAX_MISMATCH");
        }

        if (
          !moneyMatches(
            itemTotal + purchase.transportCharge,
            purchase.grandTotal,
          )
        ) {
          addIssue("PURCHASE", label, "ITEM_GRAND_TOTAL_MISMATCH");
        }
      }
    }

    purchaseRows.push({
      purchaseNo: label,
      supplierCode: supplier?.supplierCode ?? "INVALID",
      businessId: businessId ?? "UNRESOLVED",
      grandTotal: purchase.grandTotal,
      expectedGrandTotal,
      paidAmount: purchase.paidAmount,
      dueAmount: purchase.dueAmount,
      expectedDue,
      paymentStatus: purchase.paymentStatus,
      expectedStatus,
      financialValid,
    });
  }

  console.log("\nPURCHASE FINANCIAL INTEGRITY");
  console.table(purchaseRows);

  // ====================================================
  // SALES OWNERSHIP
  // ====================================================

  for (const sale of sales) {
    const label = String(sale.saleNo ?? sale._id);

    const relatedBusinesses: Array<string | null> = [];

    const items = Array.isArray(sale.items) ? sale.items : [];

    if (items.length === 0) {
      addIssue("SALE", label, "MISSING_ITEMS");
    }

    for (const item of items) {
      const productId = getId(item.product);

      if (
        !(item.product instanceof Types.ObjectId) ||
        !productId ||
        !productMap.has(productId)
      ) {
        addIssue("SALE", label, "INVALID_ITEM_PRODUCT");
      } else {
        relatedBusinesses.push(productBusinessMap.get(productId) ?? null);
      }
    }

    saleBusinessMap.set(
      String(sale._id),
      resolveBusiness(sale, "SALE", label, relatedBusinesses),
    );
  }

  // ====================================================
  // SUPPLIER PAYMENT INTEGRITY
  // ====================================================

  const paymentRows: Row[] = [];

  const currentPaymentTotals = new Map<string, number>();

  for (const payment of payments) {
    const label = String(payment._id);
    const supplierId = getId(payment.supplier);
    const purchaseId = getId(payment.referencePurchase);

    const supplier = supplierId ? supplierMap.get(supplierId) : undefined;

    const purchase = purchaseId ? purchaseMap.get(purchaseId) : undefined;

    if (!(payment.supplier instanceof Types.ObjectId) || !supplier) {
      addIssue("SUPPLIER_PAYMENT", label, "INVALID_SUPPLIER");
    }

    if (
      payment.referencePurchase != null &&
      (!(payment.referencePurchase instanceof Types.ObjectId) || !purchase)
    ) {
      addIssue("SUPPLIER_PAYMENT", label, "INVALID_PURCHASE_REFERENCE");
    }

    if (payment.paymentType === "CURRENT_PURCHASE" && !purchase) {
      addIssue(
        "SUPPLIER_PAYMENT",
        label,
        "CURRENT_PURCHASE_REFERENCE_REQUIRED",
      );
    }

    if (purchase && getId(purchase.supplier) !== supplierId) {
      addIssue("SUPPLIER_PAYMENT", label, "PURCHASE_SUPPLIER_MISMATCH");
    }

    const businessId = resolveBusiness(payment, "SUPPLIER_PAYMENT", label, [
      supplierId ? (supplierBusinessMap.get(supplierId) ?? null) : null,
      purchaseId ? (purchaseBusinessMap.get(purchaseId) ?? null) : null,
    ]);

    if (!validNumber(payment.amount) || payment.amount <= 0) {
      addIssue("SUPPLIER_PAYMENT", label, "INVALID_PAYMENT_AMOUNT");
    }

    if (!["CURRENT_PURCHASE", "PREVIOUS_DUE"].includes(payment.paymentType)) {
      addIssue("SUPPLIER_PAYMENT", label, "INVALID_PAYMENT_TYPE");
    }

    if (payment.paymentMethod === "CREDIT") {
      addIssue(
        "SUPPLIER_PAYMENT",
        label,
        "CREDIT_SETTLEMENT_REQUIRES_REVIEW",
        "WARNING",
      );
    }

    if (
      payment.isActive === true &&
      payment.paymentType === "CURRENT_PURCHASE" &&
      purchaseId &&
      validNumber(payment.amount)
    ) {
      currentPaymentTotals.set(
        purchaseId,
        (currentPaymentTotals.get(purchaseId) ?? 0) + payment.amount,
      );
    }

    paymentRows.push({
      paymentId: label,
      supplierCode: supplier?.supplierCode ?? "INVALID",
      purchaseNo: purchase?.purchaseNo ?? "NONE",
      paymentType: payment.paymentType,
      amount: payment.amount,
      businessId: businessId ?? "UNRESOLVED",
    });
  }

  for (const [purchaseId, amount] of currentPaymentTotals) {
    const purchase = purchaseMap.get(purchaseId);

    if (
      purchase &&
      validNumber(purchase.paidAmount) &&
      roundMoney(amount) > roundMoney(purchase.paidAmount)
    ) {
      addIssue(
        "SUPPLIER_PAYMENT",
        String(purchase.purchaseNo ?? purchaseId),
        "CURRENT_PAYMENTS_EXCEED_EMBEDDED_PAID_AMOUNT",
      );
    }
  }

  console.log("\nSUPPLIER PAYMENT INTEGRITY");
  console.table(paymentRows);

  // ====================================================
  // SUPPLIER BALANCE RECONCILIATION
  // ====================================================

  const balanceRows: Row[] = [];

  let totalOpeningBalance = 0;
  let totalPurchases = 0;
  let totalPurchasePaid = 0;
  let totalPurchaseDue = 0;
  let totalPreviousDuePaid = 0;
  let totalCurrentDue = 0;
  let invalidBalanceSuppliers = 0;

  for (const supplier of suppliers) {
    const supplierId = String(supplier._id);
    const label = String(supplier.supplierCode ?? supplier._id);

    const supplierPurchases = purchases.filter(
      (purchase) =>
        getId(purchase.supplier) === supplierId && purchase.isActive === true,
    );

    const supplierPayments = payments.filter(
      (payment) =>
        getId(payment.supplier) === supplierId && payment.isActive === true,
    );

    const financialValid =
      validNumber(supplier.openingBalance) &&
      supplierPurchases.every(
        (purchase) =>
          validNumber(purchase.grandTotal) &&
          validNumber(purchase.paidAmount) &&
          validNumber(purchase.dueAmount),
      ) &&
      supplierPayments.every(
        (payment) =>
          validNumber(payment.amount) &&
          payment.amount > 0 &&
          ["CURRENT_PURCHASE", "PREVIOUS_DUE"].includes(payment.paymentType),
      );

    if (!financialValid) {
      invalidBalanceSuppliers++;

      addIssue("SUPPLIER", label, "INVALID_BALANCE_SOURCE_DATA");

      balanceRows.push({
        supplierCode: label,
        status: "UNVERIFIED",
      });

      continue;
    }

    const purchaseTotal = supplierPurchases.reduce(
      (sum, purchase) => sum + purchase.grandTotal,
      0,
    );

    const purchasePaid = supplierPurchases.reduce(
      (sum, purchase) => sum + purchase.paidAmount,
      0,
    );

    const purchaseDue = supplierPurchases.reduce(
      (sum, purchase) => sum + purchase.dueAmount,
      0,
    );

    const previousDuePaid = supplierPayments
      .filter((payment) => payment.paymentType === "PREVIOUS_DUE")
      .reduce((sum, payment) => sum + payment.amount, 0);

    const currentPurchasePayments = supplierPayments
      .filter((payment) => payment.paymentType === "CURRENT_PURCHASE")
      .reduce((sum, payment) => sum + payment.amount, 0);

    const rawDue = roundMoney(
      supplier.openingBalance + purchaseDue - previousDuePaid,
    );

    const currentDue = Math.max(0, rawDue);

    if (rawDue < 0) {
      addIssue("SUPPLIER", label, "NEGATIVE_RAW_BALANCE", "WARNING");
    }

    // CURRENT_PURCHASE payments must not be deducted twice.
    // Existing accounting stores current payments in Purchase.

    balanceRows.push({
      supplierCode: label,
      openingBalance: roundMoney(supplier.openingBalance),
      totalPurchases: roundMoney(purchaseTotal),
      purchasePaid: roundMoney(purchasePaid),
      purchaseDue: roundMoney(purchaseDue),
      previousDuePaid: roundMoney(previousDuePaid),
      currentPurchasePayments: roundMoney(currentPurchasePayments),
      rawDue: rawDue === 0 ? 0 : rawDue,
      currentDue,
      status: "CALCULATED",
    });

    totalOpeningBalance += supplier.openingBalance;
    totalPurchases += purchaseTotal;
    totalPurchasePaid += purchasePaid;
    totalPurchaseDue += purchaseDue;
    totalPreviousDuePaid += previousDuePaid;
    totalCurrentDue += currentDue;
  }

  console.log("\nSUPPLIER BALANCE RECONCILIATION");
  console.table(balanceRows);

  console.log("\nSUPPLIER FINANCIAL TOTALS");

  console.table({
    totalOpeningBalance: roundMoney(totalOpeningBalance),
    totalPurchases: roundMoney(totalPurchases),
    totalPurchasePaid: roundMoney(totalPurchasePaid),
    totalPurchaseDue: roundMoney(totalPurchaseDue),
    totalPreviousDuePaid: roundMoney(totalPreviousDuePaid),
    totalCurrentDue: roundMoney(totalCurrentDue),
    invalidBalanceSuppliers,
  });

  // ====================================================
  // STOCK DOCUMENT RECONCILIATION
  // ====================================================

  const expectedMovements = new Map<string, number>();
  const actualMovements = new Map<string, number>();

  function movementKey(
    type: string,
    documentId: string,
    productId: string,
  ): string {
    return `${type}:${documentId}:${productId}`;
  }

  function collectExpected(documents: Row[], type: "PURCHASE" | "SALE"): void {
    for (const document of documents) {
      if (document.isActive !== true) continue;

      const documentId = String(document._id);

      const items = Array.isArray(document.items) ? document.items : [];

      for (const item of items) {
        const productId = getId(item.product);

        if (!productId || !validNumber(item.quantity) || item.quantity <= 0) {
          addIssue(type, documentId, "INVALID_MOVEMENT_SOURCE_ITEM");

          continue;
        }

        const key = movementKey(type, documentId, productId);

        expectedMovements.set(
          key,
          (expectedMovements.get(key) ?? 0) + item.quantity,
        );
      }
    }
  }

  collectExpected(purchases, "PURCHASE");
  collectExpected(sales, "SALE");

  let stockOwnershipCandidates = 0;

  for (const transaction of stockTransactions) {
    const label = String(transaction._id);

    const productId = getId(transaction.product);
    const referenceId = getId(transaction.referenceId);

    const type = transaction.type;

    const document =
      type === "PURCHASE" && referenceId
        ? purchaseMap.get(referenceId)
        : type === "SALE" && referenceId
          ? saleMap.get(referenceId)
          : undefined;

    const documentBusiness =
      type === "PURCHASE" && referenceId
        ? (purchaseBusinessMap.get(referenceId) ?? null)
        : type === "SALE" && referenceId
          ? (saleBusinessMap.get(referenceId) ?? null)
          : null;

    const candidate = resolveBusiness(transaction, "STOCK_TRANSACTION", label, [
      productId ? (productBusinessMap.get(productId) ?? null) : null,
      documentBusiness,
    ]);

    if (candidate) {
      stockOwnershipCandidates++;
    }

    if (
      !(transaction.product instanceof Types.ObjectId) ||
      !productId ||
      !productMap.has(productId)
    ) {
      addIssue("STOCK_TRANSACTION", label, "INVALID_PRODUCT_REFERENCE");
    }

    if (
      !validNumber(transaction.quantity) ||
      transaction.quantity <= 0 ||
      !validNumber(transaction.previousStock) ||
      !validNumber(transaction.currentStock)
    ) {
      addIssue("STOCK_TRANSACTION", label, "INVALID_STOCK_VALUES");

      continue;
    }

    const delta = transaction.currentStock - transaction.previousStock;

    if (!matches(Math.abs(delta), transaction.quantity)) {
      addIssue("STOCK_TRANSACTION", label, "QUANTITY_DELTA_MISMATCH");
    }

    const direction = delta > 0 ? "IN" : delta < 0 ? "OUT" : "ZERO";

    if (
      (type === "PURCHASE" && direction !== "IN") ||
      (type === "SALE" && direction !== "OUT")
    ) {
      addIssue("STOCK_TRANSACTION", label, "MOVEMENT_DIRECTION_MISMATCH");
    }

    if (transaction.direction == null) {
      addIssue("STOCK_TRANSACTION", label, "MISSING_DIRECTION", "WARNING");
    } else if (transaction.direction !== direction) {
      addIssue("STOCK_TRANSACTION", label, "STORED_DIRECTION_MISMATCH");
    }

    if (!["PURCHASE", "SALE"].includes(type)) {
      addIssue(
        "STOCK_TRANSACTION",
        label,
        "OTHER_MOVEMENT_TYPE_REQUIRES_REVIEW",
        "WARNING",
      );

      continue;
    }

    if (
      !(transaction.referenceId instanceof Types.ObjectId) ||
      !referenceId ||
      !document
    ) {
      addIssue("STOCK_TRANSACTION", label, "INVALID_DOCUMENT_REFERENCE");

      continue;
    }

    const expectedReferenceNo =
      type === "PURCHASE" ? document.purchaseNo : document.saleNo;

    if (transaction.referenceNo !== expectedReferenceNo) {
      addIssue("STOCK_TRANSACTION", label, "REFERENCE_NUMBER_MISMATCH");
    }

    if (document.isActive !== true) {
      addIssue(
        "STOCK_TRANSACTION",
        label,
        "INACTIVE_DOCUMENT_REFERENCE",
        "WARNING",
      );

      continue;
    }

    if (!productId) continue;

    const key = movementKey(type, referenceId, productId);

    actualMovements.set(
      key,
      (actualMovements.get(key) ?? 0) + transaction.quantity,
    );
  }

  const movementRows: Row[] = [];

  const movementKeys = new Set([
    ...expectedMovements.keys(),
    ...actualMovements.keys(),
  ]);

  let movementMismatches = 0;

  for (const key of movementKeys) {
    const expected = expectedMovements.get(key) ?? 0;
    const actual = actualMovements.get(key) ?? 0;

    const difference = actual - expected;
    const matched = matches(expected, actual);

    if (!matched) {
      movementMismatches++;

      addIssue("STOCK_RECONCILIATION", key, "DOCUMENT_QUANTITY_MISMATCH");
    }

    movementRows.push({
      key,
      expected,
      actual,
      difference,
      matched,
    });
  }

  console.log("\nDOCUMENT STOCK RECONCILIATION");

  console.table({
    expectedMovementGroups: expectedMovements.size,
    actualMovementGroups: actualMovements.size,
    matchedGroups: movementRows.length - movementMismatches,
    movementMismatches,
    stockOwnershipCandidates,
  });

  console.log("\nSTOCK RECONCILIATION MISMATCHES");
  console.table(movementRows.filter((row) => !row.matched));

  // ====================================================
  // DOCUMENT NUMBER INTEGRITY
  // ====================================================

  const numberingRows: Row[] = [];

  function auditNumbers(rows: Row[], field: string, module: string): void {
    const groups = new Map<string, string[]>();

    let highestSuffix = 0;
    let missingNumbers = 0;

    for (const row of rows) {
      const number = normalize(row[field]);

      if (!number) {
        missingNumbers++;

        addIssue(module, String(row._id), `MISSING_${field.toUpperCase()}`);

        continue;
      }

      const ids = groups.get(number) ?? [];

      ids.push(String(row._id));

      groups.set(number, ids);

      const suffix = number.match(/\d+$/);

      if (suffix) {
        const numericSuffix = Number(suffix[0]);

        if (Number.isSafeInteger(numericSuffix)) {
          highestSuffix = Math.max(highestSuffix, numericSuffix);
        }
      }
    }

    let duplicateGroups = 0;

    for (const [number, ids] of groups) {
      if (ids.length > 1) {
        duplicateGroups++;

        addIssue(module, number, `DUPLICATE_${field.toUpperCase()}`);
      }
    }

    numberingRows.push({
      module,
      field,
      records: rows.length,
      missingNumbers,
      duplicateGroups,
      highestNumericSuffix: highestSuffix,
    });
  }

  auditNumbers(purchases, "purchaseNo", "PURCHASE");
  auditNumbers(purchases, "invoiceNo", "PURCHASE");
  auditNumbers(sales, "saleNo", "SALE");
  auditNumbers(sales, "invoiceNo", "SALE");

  const purchaseInvoices = new Set(
    purchases.map((purchase) => normalize(purchase.invoiceNo)).filter(Boolean),
  );

  const sharedInvoices = [
    ...new Set(
      sales
        .map((sale) => normalize(sale.invoiceNo))
        .filter((invoice) => invoice && purchaseInvoices.has(invoice)),
    ),
  ];

  for (const invoice of sharedInvoices) {
    addIssue(
      "NUMBERING",
      invoice,
      "PURCHASE_SALE_INVOICE_NUMBER_OVERLAP",
      "WARNING",
    );
  }

  console.log("\nDOCUMENT NUMBERING INTEGRITY");
  console.table(numberingRows);

  console.log("\nCROSS-MODULE INVOICE OVERLAP");
  console.table(sharedInvoices.map((invoiceNo) => ({ invoiceNo })));

  // ====================================================
  // FINAL INTEGRITY REPORT
  // ====================================================

  const errors = issues.filter((issue) => issue.severity === "ERROR");

  const warnings = issues.filter((issue) => issue.severity === "WARNING");

  const issueGroups = new Map<string, number>();

  for (const issue of issues) {
    const key = `${issue.severity}:${issue.module}:${issue.issue}`;

    issueGroups.set(key, (issueGroups.get(key) ?? 0) + 1);
  }

  console.log("\nINTEGRITY ERRORS");
  console.table(errors);

  console.log("\nINTEGRITY WARNING SUMMARY");

  console.table(
    [...issueGroups.entries()]
      .filter(([key]) => key.startsWith("WARNING:"))
      .map(([key, count]) => ({
        issue: key,
        count,
      })),
  );

  console.log("\nCROSS-MODULE INTEGRITY SUMMARY");

  console.table({
    inspectedBusinesses: businesses.length,
    inspectedSettings: settings.length,
    inspectedSuppliers: suppliers.length,
    inspectedSupplierPayments: payments.length,
    inspectedPurchases: purchases.length,
    inspectedProducts: products.length,
    inspectedSales: sales.length,
    inspectedStockTransactions: stockTransactions.length,
    resolvedSupplierOwnership: [...supplierBusinessMap.values()].filter(Boolean)
      .length,
    resolvedPurchaseOwnership: [...purchaseBusinessMap.values()].filter(Boolean)
      .length,
    resolvedSaleOwnership: [...saleBusinessMap.values()].filter(Boolean).length,
    resolvedStockOwnership: stockOwnershipCandidates,
    stockMovementMismatches: movementMismatches,
    invalidBalanceSuppliers,
    crossModuleInvoiceOverlaps: sharedInvoices.length,
    totalErrors: errors.length,
    totalWarnings: warnings.length,
    totalIssues: issues.length,
    integrityStatus:
      errors.length > 0
        ? "ERRORS_REQUIRE_REVIEW"
        : warnings.length > 0
          ? "WARNINGS_REQUIRE_REVIEW"
          : "NO_ISSUES_DETECTED",
  });

  console.log("\nAUDIT COMPLETED: No database changes made.");

  if (errors.length > 0) {
    process.exitCode = 1;
  }
}

// ======================================================
// EXECUTION
// ======================================================

auditPurchaseIntegrity()
  .catch((error: unknown) => {
    console.error(
      "\nPURCHASE INTEGRITY AUDIT FAILED:",
      error instanceof Error ? error.name : "UnknownError",
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
