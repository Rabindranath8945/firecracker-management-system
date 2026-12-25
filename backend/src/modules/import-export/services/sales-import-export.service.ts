import { writeFinancialWorkbook } from "../../../common/excel/utils/financial-workbook.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import SalesRepository from "../../sales/repositories/sales.repository.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { ImportResult } from "../types/import-export.types.js";

class SalesImportExportService {
  async exportSales(businessId: string, userId?: string): Promise<Buffer> {
    const workspace = userId
      ? await resolveBusinessWorkspace(userId, "SALES")
      : null;
    if (!workspace || workspace.businessId !== businessId)
      throw new ApiError(403, "Sales export business access denied.");
    const settings = await Settings.findOne(
      await settingsScopeForBusiness(workspace.businessId, workspace.ownerId),
    )
      .lean()
      .exec();
    if (settings?.dataManagement?.allowExport !== true)
      throw new ApiError(403, "Sales export is disabled for this business.");
    const sales = await SalesRepository.findAllForBusinessExport(businessId);

    const headers = [
      "businessId",
      "saleNo",
      "invoiceNo",
      "saleDate",

      "customerId",
      "customerCode",
      "customerName",
      "customerMobile",

      "subtotal",
      "discount",
      "taxAmount",
      "grandTotal",

      "paidAmount",
      "dueAmount",

      "paymentMethod",

      "cash",
      "upi",
      "card",
      "bank",
      "credit",

      "paymentStatus",

      "notes",

      "items",
    ];

    const data: unknown[][] = [headers];

    for (const sale of sales) {
      const customer =
        sale.customer && typeof sale.customer === "object"
          ? sale.customer
          : null;

      const payment = sale.payment;

      data.push([
        String(sale.businessId ?? businessId),

        String(sale.saleNo ?? ""),

        String(sale.invoiceNo ?? ""),

        formatDate(sale.saleDate),

        customer && "_id" in customer ? String(customer._id) : "",

        customer && "customerCode" in customer
          ? String(customer.customerCode ?? "")
          : "",

        customer && "name" in customer ? String(customer.name ?? "") : "",

        customer && "mobile" in customer ? String(customer.mobile ?? "") : "",

        Number(sale.subtotal ?? 0),

        Number(sale.discount ?? 0),

        Number(sale.taxAmount ?? 0),

        Number(sale.grandTotal ?? 0),

        Number(sale.paidAmount ?? 0),

        Number(sale.dueAmount ?? 0),

        String(payment?.method ?? ""),

        Number(payment?.cash ?? 0),

        Number(payment?.upi ?? 0),

        Number(payment?.card ?? 0),

        Number(payment?.bank ?? 0),

        Number(payment?.credit ?? 0),

        String(sale.paymentStatus ?? ""),

        String(sale.notes ?? ""),

        JSON.stringify(sale.items ?? []),
      ]);
    }

    return writeFinancialWorkbook(data, "Sales");
  }

  async importSales(
    _businessId: string,
    _file: Express.Multer.File,
  ): Promise<ImportResult> {
    throw new ApiError(
      503,
      "Sales import is disabled until transactional import is verified.",
    );
  }
}
function formatDate(value: unknown): string {
  if (!value) {
    return "";
  }

  const date = value instanceof Date ? value : new Date(String(value));

  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

export default new SalesImportExportService();
