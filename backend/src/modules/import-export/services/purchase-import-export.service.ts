import { ApiError } from "../../../common/errors/ApiErrors.js";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import { parseExpenseDate } from "../../expense/utils/expense-values.js";
import {
  readFinancialWorkbook,
  writeFinancialWorkbook,
} from "../../../common/excel/utils/financial-workbook.js";
import { Types } from "mongoose";
import PurchaseRepository from "../../purchase/repositories/purchase.repository.js";
import PurchaseService from "../../purchase/services/purchase.service.js";
import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  PURCHASE_PAYMENT_METHODS,
  PURCHASE_PAYMENT_STATUS,
} from "../../purchase/constants/purchase.constants.js";
import type {
  PurchasePaymentMethod,
  PurchaseStatus,
} from "../../purchase/interfaces/purchase.interface.js";
import type { ImportResult } from "../types/import-export.types.js";

const text = (value: unknown) => String(value ?? "").trim();
function identifier(value: unknown, label: string) {
  const id = text(value);
  if (!Types.ObjectId.isValid(id)) throw new Error(`Invalid ${label}.`);
  return id.toLowerCase();
}
function number(value: unknown, label: string, monetary = true) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(n) || n < 0 || (monetary && !isExcelMoney(n)))
    throw new Error(`Invalid ${label}.`);
  return monetary ? Math.round(n * 100) / 100 : n;
}
function date(value: unknown, label: string) {
  const result = parseExpenseDate(value);
  if (!Number.isFinite(result.getTime())) throw new Error(`Invalid ${label}.`);
  return result;
}
function formatDate(value: unknown) {
  if (!value) return "";
  return date(value, "date").toISOString();
}
function itemsFrom(value: unknown) {
  let parsed: unknown;
  try {
    parsed = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    throw new Error("Invalid items JSON.");
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 500)
    throw new Error("Purchase requires 1–500 items.");
  return parsed.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw new Error("Invalid purchase item.");
    const record = row as Record<string, unknown>;
    const product =
      record.product &&
      typeof record.product === "object" &&
      "_id" in record.product
        ? record.product._id
        : record.product;
    return {
      product: identifier(product, "product ID"),
      quantity: number(record.quantity, "quantity", false),
      purchasePrice: number(record.purchasePrice, "purchasePrice"),
      sellingPrice: number(record.sellingPrice, "sellingPrice"),
      discount: number(record.discount ?? 0, "discount", false),
    };
  });
}
class PurchaseImportExportService {
  private async workspace(businessId: string, userId?: string) {
    // Legacy dispatcher still compiles, but an unchecked business ID cannot
    // authorize an import or export. Supply the authenticated actor explicitly.
    if (
      !userId ||
      !Types.ObjectId.isValid(userId) ||
      !Types.ObjectId.isValid(businessId)
    )
      throw new ApiError(
        403,
        "Verified purchase import/export actor required.",
      );
    const workspace = await resolveBusinessWorkspace(userId, "PURCHASES");
    if (!workspace || workspace.businessId !== businessId.toLowerCase())
      throw new ApiError(403, "Purchase import/export business access denied.");
    return workspace;
  }
  async exportPurchases(businessId: string, userId?: string): Promise<Buffer> {
    const workspace = await this.workspace(businessId, userId);
    const purchases = await PurchaseService.exportExcel(workspace);
    const headers = [
      "businessId",
      "purchaseNo",
      "invoiceNo",
      "purchaseDate",
      "dueDate",
      "supplierId",
      "supplierCode",
      "supplierName",
      "supplierMobile",
      "subtotal",
      "taxAmount",
      "discount",
      "transportCharge",
      "grandTotal",
      "paidAmount",
      "dueAmount",
      "paymentMethod",
      "paymentStatus",
      "notes",
      "items",
    ];
    const rows: unknown[][] = purchases.map((purchase) => {
      const supplier =
        purchase.supplier && typeof purchase.supplier === "object"
          ? purchase.supplier
          : null;
      return [
        String(purchase.businessId),
        purchase.purchaseNo,
        purchase.invoiceNo,
        formatDate(purchase.purchaseDate),
        formatDate(purchase.dueDate),
        supplier && "_id" in supplier ? String(supplier._id) : "",
        supplier && "supplierCode" in supplier
          ? String(supplier.supplierCode ?? "")
          : "",
        supplier && "name" in supplier ? String(supplier.name ?? "") : "",
        supplier && "mobile" in supplier ? String(supplier.mobile ?? "") : "",
        purchase.subtotal,
        purchase.taxAmount,
        purchase.discount,
        purchase.transportCharge,
        purchase.grandTotal,
        purchase.paidAmount,
        purchase.dueAmount,
        purchase.paymentMethod,
        purchase.paymentStatus,
        purchase.notes ?? "",
        JSON.stringify(purchase.items ?? []),
      ];
    });
    return writeFinancialWorkbook([headers, ...rows], "Purchases");
  }
  async importPurchases(
    businessId: string,
    file: Express.Multer.File,
    userId?: string,
  ): Promise<ImportResult> {
    const workspace = await this.workspace(businessId, userId);
    await PurchaseService.assertExcelAllowed(workspace, "import");
    if (
      !file?.buffer ||
      file.buffer.length === 0 ||
      file.buffer.length > 10 * 1024 * 1024
    )
      throw new Error("A nonempty Excel file up to 10 MB is required.");
    const rows = await readFinancialWorkbook(file.buffer);
    const result: ImportResult = {
      entity: "PURCHASE",
      total: rows.length,
      imported: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };
    for (const [index, row] of rows.entries()) {
      try {
        // A row must explicitly belong to the currently authorized business.
        // Never remap an exported financial snapshot to a different tenant.
        if (identifier(row.businessId, "business ID") !== workspace.businessId)
          throw new Error("Spreadsheet row belongs to another business.");
        const purchaseNo = text(row.purchaseNo).toUpperCase(),
          invoiceNo = text(row.invoiceNo).toUpperCase();
        if (!purchaseNo || !invoiceNo)
          throw new Error("Purchase and invoice numbers required.");
        const existingPurchase =
          await PurchaseRepository.findByPurchaseNoForBusiness(
            purchaseNo,
            businessId,
          );
        const existingInvoice =
          await PurchaseRepository.findByInvoiceNoForBusiness(
            invoiceNo,
            businessId,
          );
        if (existingPurchase || existingInvoice) {
          if (
            existingPurchase &&
            existingInvoice &&
            String(existingPurchase._id) === String(existingInvoice._id)
          ) {
            result.skipped++;
            continue;
          }
          throw new Error("Purchase/invoice number conflict.");
        }
        // Read-only purchase exports do not contain this marker. Even when a
        // historical record is absent, an export must not reapply stock/payment
        // effects. Only explicitly prepared operational rows may create records.
        if (text(row.importMode) !== "NEW_PURCHASE")
          throw new Error(
            "New purchase requires explicit NEW_PURCHASE import mode.",
          );
        const paymentMethod = text(
          row.paymentMethod,
        ).toUpperCase() as PurchasePaymentMethod;
        const paymentStatus = text(
          row.paymentStatus,
        ).toUpperCase() as PurchaseStatus;
        if (
          !PURCHASE_PAYMENT_METHODS.includes(paymentMethod) ||
          !PURCHASE_PAYMENT_STATUS.includes(paymentStatus)
        )
          throw new Error("Invalid payment method or status.");
        const snapshot = {
          purchaseNo,
          invoiceNo,
          subtotal: number(row.subtotal, "subtotal"),
          taxAmount: number(row.taxAmount, "taxAmount"),
          discount: number(row.discount, "discount"),
          transportCharge: number(row.transportCharge, "transportCharge"),
          grandTotal: number(row.grandTotal, "grandTotal"),
          paidAmount: number(row.paidAmount, "paidAmount"),
          dueAmount: number(row.dueAmount, "dueAmount"),
          paymentStatus,
        };
        // Operational import of a genuine new purchase only. Never insert a
        // historical snapshot directly or trust externally supplied totals.
        await PurchaseService.createImported(
          {
            supplier: identifier(row.supplierId, "supplier ID"),
            items: itemsFrom(row.items),
            purchaseDate: date(row.purchaseDate, "purchase date"),
            ...(row.dueDate ? { dueDate: date(row.dueDate, "due date") } : {}),
            transportCharge: snapshot.transportCharge,
            paidAmount: snapshot.paidAmount,
            paymentMethod,
            notes: text(row.notes),
          },
          workspace,
          snapshot,
        );
        result.imported++;
      } catch (error) {
        if (
          error instanceof Error &&
          (/^(Mongo|Mongoose)/.test(error.name) ||
            ("errorLabels" in error &&
              Array.isArray(error.errorLabels) &&
              error.errorLabels.length > 0))
        ) {
          throw new ApiError(
            503,
            `Purchase import interrupted after ${result.imported} confirmed insert(s). Verify documents before retrying.`,
          );
        }
        result.failed++;
        result.errors.push({
          row: index + 2,
          message:
            error instanceof Error ? error.message : "Purchase import failed.",
        });
      }
    }
    return result;
  }
}
export default new PurchaseImportExportService();
