import { ApiError } from "../../../common/errors/ApiErrors.js";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import mongoose, { Types, type ClientSession } from "mongoose";
import SalesRepository from "../repositories/sales.repository.js";
import InventoryService from "../../inventory/index.js";
import NotificationEngine from "../../notification/engines/notification.engine.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { buildSale } from "../builders/sale.builder.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import {
  validatePayment,
  type PaymentBreakdown,
} from "../helpers/payment-validator.js";
import { toCents, money } from "../helpers/sales-money.js";
import {
  requireSaleCustomer,
  adjustSaleReceivable,
} from "../helpers/customer-receivable.js";
import type { CreateSaleInput } from "../validators/sales.validator.js";
import type { SalesPaymentStatus } from "../interfaces/sales.interface.js";

export function verifySalesWorkspace(
  workspace: BusinessWorkspace,
): BusinessWorkspace {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  )
    throw new Error("Verified sales workspace required.");
  return workspace;
}
export async function saleTransaction<T>(
  work: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(() => work(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    });
    if (result === undefined)
      throw new Error("Sale transaction returned no result.");
    return result;
  } finally {
    await session.endSession();
  }
}
function paymentFor(
  data: CreateSaleInput,
  paidAmount: number,
): PaymentBreakdown {
  const method = data.paymentMethod;
  if (data.payment && data.payment.method !== method)
    throw new Error("Payment method mismatch.");
  const payment = data.payment
    ? {
        method,
        cash: money(data.payment.cash),
        upi: money(data.payment.upi),
        card: money(data.payment.card),
        bank: money(data.payment.bank),
        credit: money(data.payment.credit),
      }
    : {
        method,
        cash: method === "CASH" ? paidAmount : 0,
        upi: method === "UPI" ? paidAmount : 0,
        card: method === "CARD" ? paidAmount : 0,
        bank: method === "BANK" ? paidAmount : 0,
        credit: 0,
      };
  validatePayment(payment, paidAmount);
  return payment;
}
// Shared transaction body; no notifications or independent commits here.
export async function postSaleInTransaction(
  data: CreateSaleInput,
  workspace: BusinessWorkspace,
  session: ClientSession,
  offline?: {
    occurredAt: Date;
    expected: {
      subtotal: number;
      taxAmount: number;
      discount: number;
      grandTotal: number;
    };
  },
) {
  if (!session.inTransaction())
    throw new Error("Active sale transaction required.");
  const { businessId, userId, ownerId } = verifySalesWorkspace(workspace);
  const customerId = data.customer?.trim().toLowerCase() || undefined;
  // Lock the business settings counter first. Every sale number and invoice
  // number is allocated inside the same transaction as the sale and inventory.
  const filter = await settingsScopeForBusiness(businessId, ownerId, session);
  const settings = await Settings.findOne(filter).session(session).exec();
  if (!settings) throw new Error("Settings not found for this business.");
  const prefix = settings.numbering?.sale;
  if (typeof prefix !== "string" || !prefix.trim())
    throw new Error("Sale numbering prefix not configured.");
  const invoicePrefix = settings.invoice?.prefix?.trim().toUpperCase() || "INV";
  const counter = Number(settings.invoice?.nextNumber ?? 1);
  if (!Number.isSafeInteger(counter) || counter < 1)
    throw new Error("Invalid invoice sequence in settings.");
  const usedCodes = new Set(
    (await SalesRepository.getInvoiceCodes(session, businessId))
      .map((row) => row.invoiceNo)
      .filter(Boolean),
  );
  let next = counter;
  while (usedCodes.has(`${invoicePrefix}-${next}`)) {
    next++;
    if (!Number.isSafeInteger(next))
      throw new Error("Invoice sequence exhausted.");
  }
  if (!Number.isSafeInteger(next + 1))
    throw new Error("Invoice sequence exhausted.");
  const updated = await Settings.findOneAndUpdate(
    { ...filter, _id: settings._id },
    { $set: { "invoice.nextNumber": next + 1 } },
    { session, returnDocument: "after", runValidators: true },
  );
  if (!updated) throw new Error("Invoice sequence reservation failed.");
  const invoiceNo = `${invoicePrefix}-${next}`;
  const saleNo = generateSequenceCode(
    (await SalesRepository.getSaleCodes(session, businessId))
      .map((row) => row.saleNo)
      .filter(Boolean),
    prefix,
  );

  if (customerId) await requireSaleCustomer(customerId, businessId, session);
  const { saleItems, totals } = await buildSale(
    data.items,
    data.discount,
    workspace,
    session,
  );
  if (offline) {
    for (const field of [
      "subtotal",
      "taxAmount",
      "discount",
      "grandTotal",
    ] as const) {
      if (toCents(totals[field]) !== toCents(offline.expected[field]))
        throw new ApiError(
          409,
          "Sale totals changed; reconcile the offline sale.",
        );
    }
    const byProduct = new Map(
      saleItems.map((item) => [String(item.product), item]),
    );
    for (const item of data.items) {
      const actual = byProduct.get(item.product.toLowerCase());
      if (
        !actual ||
        !isExcelMoney(actual.sellingPrice) ||
        toCents(actual.sellingPrice) !== toCents(item.price)
      )
        throw new ApiError(
          409,
          "Sale price changed; reconcile the offline sale.",
        );
    }
  }
  const paid = toCents(data.paidAmount),
    grand = toCents(totals.grandTotal);
  if (paid > grand) throw new Error("Paid amount cannot exceed sale total.");
  const due = grand - paid;
  if (due > 0 && !customerId)
    throw new Error("A customer is required for an outstanding balance.");
  const payment = paymentFor(data, paid / 100);
  const paymentStatus: SalesPaymentStatus =
    due === 0 ? "PAID" : paid === 0 ? "DUE" : "PARTIAL";
  const created = await SalesRepository.create(
    {
      saleNo,
      invoiceNo,
      saleDate: offline?.occurredAt ?? new Date(),
      ...(customerId ? { customer: new Types.ObjectId(customerId) } : {}),
      items: saleItems,
      subtotal: totals.subtotal,
      discount: totals.discount,
      taxAmount: totals.taxAmount,
      grandTotal: totals.grandTotal,
      paidAmount: paid / 100,
      dueAmount: due / 100,
      payment,
      paymentStatus,
      notes: data.notes ?? "",
      createdBy: new Types.ObjectId(userId),
    },
    session,
    businessId,
  );
  const lowStockProducts: {
    productId: string;
    productName: string;
    currentStock: number;
    minimumStock: number;
  }[] = [];
  // Sequential operations are required on a single MongoDB transaction session.
  for (const item of saleItems) {
    const product = await InventoryService.decreaseStock(
      item.product.toString(),
      item.quantity,
      {
        businessId,
        createdBy: userId,
        type: "SALE",
        referenceId: String(created._id),
        referenceNo: saleNo,
      },
      session,
    );
    if (product.stock <= product.minimumStock)
      lowStockProducts.push({
        productId: String(product._id),
        productName: product.name,
        currentStock: product.stock,
        minimumStock: product.minimumStock,
      });
  }
  if (customerId && due > 0)
    await adjustSaleReceivable(customerId, businessId, due, session);
  return { created, totals, lowStockProducts };
}
export async function createSaleWorkflow(
  data: CreateSaleInput,
  workspace: BusinessWorkspace,
) {
  const { businessId, userId } = verifySalesWorkspace(workspace);
  const result = await saleTransaction((session) =>
    postSaleInTransaction(data, workspace, session),
  );
  let sale = result.created;
  try {
    sale =
      (await SalesRepository.findById(
        String(result.created._id),
        undefined,
        businessId,
      )) ?? result.created;
  } catch (error) {
    console.error("Sale committed; follow-up lookup failed:", error);
  }
  const name =
    sale.customer &&
    typeof sale.customer === "object" &&
    "name" in sale.customer
      ? sale.customer.name
      : "Walk-in Customer";
  queueMicrotask(() => {
    void NotificationEngine.saleCreated({
      businessId,
      userId,
      saleId: String(sale._id),
      invoiceNo: sale.invoiceNo,
      customer: name,
      total: sale.grandTotal,
    }).catch((error) => console.error("Sale notification failed:", error));
    for (const product of result.lowStockProducts)
      void NotificationEngine.lowStock({
        userId,
        businessId,
        ...product,
        eventKey: String(sale._id) + ":" + product.productId,
      }).catch((error) =>
        console.error("Low stock notification failed:", error),
      );
  });
  return { sale, totals: result.totals };
}
