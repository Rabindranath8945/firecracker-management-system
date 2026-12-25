import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import Customer from "../../customer/models/customer.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import PurchaseService from "../../purchase/services/purchase.service.js";
import SupplierPaymentService from "../../supplier/services/supplier-payment.service.js";
import { postSaleInTransaction } from "../../sales/workflows/create-sale.workflow.js";
import CustomerPaymentService from "../../customer/services/customer-payment.service.js";
import ExpenseService from "../../expense/services/expense.service.js";
import Purchase from "../../purchase/models/purchase.model.js";
import Sale from "../../sales/models/sales.model.js";
import SupplierPayment from "../../supplier/models/supplier-payment.model.js";
import CustomerPayment from "../../customer/models/customer-payment.model.js";
import Expense from "../../expense/models/expense.model.js";
import { validateSupplierLedgerForSync } from "./supplier-sync.service.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { SYNC_PERMISSIONS } from "../constants/sync.constants.js";
import {
  FINANCIAL_ENTITIES,
  type FinancialEntity,
  type FinancialInput,
} from "../validator/financial-sync.validator.js";

const collections: Record<FinancialEntity, string> = {
  PURCHASE: Purchase.collection.name,
  SALE: Sale.collection.name,
  SUPPLIER_PAYMENT: SupplierPayment.collection.name,
  CUSTOMER_PAYMENT: CustomerPayment.collection.name,
  EXPENSE: Expense.collection.name,
};
function db() {
  if (!mongoose.connection.db) throw new ApiError(503, "Database unavailable.");
  return mongoose.connection.db;
}
function conflict(message: string): never {
  throw new ApiError(409, message);
}
async function verifyNumberIndexes(entity: FinancialEntity) {
  const fields =
    entity === "PURCHASE"
      ? ["purchaseNo", "invoiceNo"]
      : entity === "SALE"
        ? ["saleNo", "invoiceNo"]
        : entity === "EXPENSE"
          ? ["expenseNo"]
          : [];
  const indexes = await db()
    .collection(collections[entity])
    .listIndexes()
    .toArray()
    .catch(() => []);
  if (
    !indexes.some((i) => i.name === "_id_" && i.key._id === 1) ||
    !fields.every((field) =>
      indexes.some(
        (i) =>
          i.unique === true &&
          !i.sparse &&
          !i.partialFilterExpression &&
          !i.collation &&
          Object.keys(i.key).length === 2 &&
          i.key.businessId === 1 &&
          i.key[field] === 1,
      ),
    ) ||
    indexes.some(
      (i) =>
        i.unique === true &&
        !("businessId" in i.key) &&
        fields.some((field) => field in i.key),
    )
  )
    throw new ApiError(
      503,
      "Financial collection and business-number indexes require verification.",
    );
}
async function requireSettings(
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  const filter = await settingsScopeForBusiness(
    workspace.businessId,
    workspace.ownerId,
    session,
  );
  const rows = await db()
    .collection("settings")
    .find(filter, { session, projection: { _id: 1 } })
    .limit(2)
    .toArray();
  if (rows.length !== 1)
    conflict("Exactly one active business settings record is required.");
}
async function rawRecord(
  entity: FinancialEntity,
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  const record = await db()
    .collection(collections[entity])
    .findOne(
      {
        _id: new Types.ObjectId(serverId),
        businessId: new Types.ObjectId(businessId),
      },
      { session, promoteValues: false },
    );
  if (!record) conflict("Financial record unavailable in this business.");
  return record;
}
function revision(record: unknown) {
  return createHash("sha256")
    .update(serializeSafeMigrationBson(record))
    .digest("hex");
}

export async function applyFinancialMutation(
  input: FinancialInput,
  workspace: BusinessWorkspace,
  session: ClientSession,
  occurredAt: Date,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active receipt transaction required.");
  if (
    !Number.isFinite(occurredAt.getTime()) ||
    occurredAt.getTime() > Date.now() + 300_000
  )
    throw new ApiError(400, "Invalid future transaction timestamp.");
  await verifyNumberIndexes(input.entity);
  let serverId: string | undefined;
  const businessId = new Types.ObjectId(workspace.businessId);
  const validateCustomer = async (id: string) => {
    const row = await db()
      .collection(Customer.collection.name)
      .findOne(
        { _id: new Types.ObjectId(id), businessId, isActive: true },
        { session, projection: { openingBalance: 1 } },
      );
    if (!row || !isExcelMoney(row.openingBalance))
      conflict("Customer balance or ownership requires review.");
  };
  // Existing workflows are reused; no raw client-controlled inserts, no
  // independent transactions and no notification side effects before commit.
  switch (input.entity) {
    case "PURCHASE": {
      const { expected, ...data } = input.data;
      await requireSettings(workspace, session);
      await validateSupplierLedgerForSync(businessId, data.supplier, session);
      const created = await PurchaseService.createForSync(
        data,
        workspace,
        session,
        expected,
      );
      serverId = String(created._id);
      break;
    }
    case "SUPPLIER_PAYMENT": {
      await validateSupplierLedgerForSync(
        businessId,
        input.data.supplier,
        session,
      );
      const payment = await SupplierPaymentService.createForSync(
        input.data,
        workspace,
        session,
      );
      serverId = String(payment._id);
      break;
    }
    case "SALE": {
      const { expected, ...data } = input.data;
      await requireSettings(workspace, session);
      if (data.customer) await validateCustomer(data.customer);
      const result = await postSaleInTransaction(data, workspace, session, {
        occurredAt,
        expected,
      });
      serverId = String(result.created._id);
      break;
    }
    case "CUSTOMER_PAYMENT": {
      await validateCustomer(input.data.customerId);
      const result = await CustomerPaymentService.createForSync(
        input.data,
        workspace,
        session,
        occurredAt,
      );
      serverId = String(result.payment._id);
      // Existing reports use createdAt. Refuse if the schema does not retain
      // the original event date; never silently move a receipt to another day.
      const stored = await db()
        .collection(collections.CUSTOMER_PAYMENT)
        .findOne(
          { _id: new Types.ObjectId(serverId), businessId },
          { session, projection: { createdAt: 1 } },
        );
      if (
        !(stored?.createdAt instanceof Date) ||
        stored.createdAt.getTime() !== occurredAt.getTime()
      )
        conflict("Customer payment event date was not preserved.");
      break;
    }
    case "EXPENSE": {
      await requireSettings(workspace, session);
      // Expense helper receives original date as a Date, validated again.
      const expense = await ExpenseService.createForSync(
        input.data,
        workspace,
        session,
      );
      serverId = String(expense._id);
      break;
    }
  }
  if (!serverId) throw new ApiError(503, "Financial record was not created.");
  return {
    serverId,
    revision: revision(
      await rawRecord(input.entity, workspace.businessId, serverId, session),
    ),
  };
}

// Scoped canonical read for a committed ID; not a general incremental pull.
// Internal reader: caller verifies workspace and entity permission in this transaction.
export async function readFinancialInSnapshot(
  kind: FinancialEntity,
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active read transaction required.");
  const raw = await rawRecord(kind, businessId, serverId, session);
  const row = await db()
    .collection(collections[kind])
    .findOne(
      {
        _id: new Types.ObjectId(serverId),
        businessId: new Types.ObjectId(businessId),
      },
      { session },
    );
  if (!row) conflict("Financial record unavailable in this business.");
  // Only explicit fields, no internal ownership/audit metadata.
  const keys =
    kind === "PURCHASE"
      ? [
          "purchaseNo",
          "invoiceNo",
          "supplier",
          "purchaseDate",
          "dueDate",
          "items",
          "subtotal",
          "taxAmount",
          "discount",
          "transportCharge",
          "grandTotal",
          "paidAmount",
          "dueAmount",
          "paymentMethod",
          "paymentStatus",
          "isActive",
          "notes",
        ]
      : kind === "SALE"
        ? [
            "saleNo",
            "invoiceNo",
            "customer",
            "saleDate",
            "items",
            "subtotal",
            "taxAmount",
            "discount",
            "grandTotal",
            "paidAmount",
            "dueAmount",
            "payment",
            "paymentStatus",
            "isActive",
            "notes",
          ]
        : kind === "SUPPLIER_PAYMENT"
          ? [
              "supplier",
              "amount",
              "paymentMethod",
              "paymentType",
              "paymentDate",
              "referencePurchase",
              "isActive",
              "notes",
            ]
          : kind === "CUSTOMER_PAYMENT"
            ? [
                "customer",
                "amount",
                "paymentMethod",
                "type",
                "referenceSale",
                "referenceInvoice",
                "createdAt",
                "notes",
              ]
            : [
                "expenseNo",
                "title",
                "category",
                "amount",
                "paymentMethod",
                "expenseDate",
                "isActive",
                "notes",
              ];
  return {
    entity: kind,
    serverId,
    revision: revision(raw),
    fields: Object.fromEntries(
      keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]),
    ),
  };
}

export async function readFinancialForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  entity: unknown,
  serverId: unknown,
) {
  if (
    !/^[a-f0-9]{24}$/.test(businessId) ||
    typeof entity !== "string" ||
    !(FINANCIAL_ENTITIES as readonly string[]).includes(entity) ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid financial read parameters.");
  const kind = entity as FinancialEntity;
  const permission = SYNC_PERMISSIONS[kind];
  if (!permission) throw new ApiError(403, "Financial permission denied.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, permission)))
    throw new ApiError(403, "Financial permission denied.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, permission, session);
        return readFinancialInSnapshot(kind, businessId, serverId, session);
      },
      { readConcern: { level: "snapshot" }, readPreference: "primary" },
    );
    if (!result) throw new ApiError(503, "Financial snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
