import ReportRepository from "../repositories/report.repository.js";
import SettingsRepository from "../../settings/repositories/settings.repository.js";
import UserService from "../../user/services/user.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { generateSalesReport } from "../pdf/sales-report.js";
import { generatePurchaseReport } from "../pdf/purchase-report.js";
import { generateCustomerReport } from "../pdf/customer-report.js";
import { generateSupplierReport } from "../pdf/supplier-report.js";
import { generateStockReport } from "../pdf/stock-report.js";
import { generateLowStockReport } from "../pdf/low-stock-report.js";
import { generateGSTReport } from "../pdf/gst-report.js";
import { generateProfitLossReport } from "../pdf/profit-loss-report.js";
import { generateExpenseReport } from "../pdf/expense-report.js";
import {
  ReportRequestError,
  reportDate,
  reportDateRange,
  reportMoney,
  moneyCents,
  addCents,
  type ReportRange,
} from "../helpers/report-values.js";
import { reportScope } from "../helpers/report-scope.js";

export interface ReportBusinessContext {
  name: string;
  businessId: string;
  ownerName?: string;
  logo?: string;
  address: string;
  phone: string;
  email?: string;
  website?: string;
  gstNo?: string;
}
export interface ReportGeneratedBy {
  userId?: string;
  name?: string;
}

function relatedName(ref: unknown, fallback = ""): string {
  return ref !== null &&
    typeof ref === "object" &&
    "name" in ref &&
    typeof ref.name === "string"
    ? ref.name
    : fallback;
}

class ReportService {
  private async pdfContext(workspace: BusinessWorkspace) {
    await reportScope(workspace);
    const settings = await SettingsRepository.findForBusiness(
      workspace.businessId,
      workspace.ownerId,
    );
    if (!settings?.business?.name || !settings.users?.businessId) {
      throw new ReportRequestError(
        "Business settings not found. Please complete business setup.",
        409,
      );
    }
    if (settings.dataManagement?.allowExport !== true) {
      throw new ReportRequestError(
        "Report export is disabled in business settings.",
        403,
      );
    }
    const user = await UserService.getCurrentUser(workspace.userId);
    const displayName =
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
      user.email?.split("@")[0] ||
      "User";
    const b = settings.business;
    // Only accept locally embedded raster logo data. Do not allow arbitrary
    // remote/file URLs in the PDF renderer (legacy URLs are omitted).
    const logo =
      typeof b.logo === "string" &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo) &&
      b.logo.length <= 3_000_000
        ? b.logo
        : undefined;
    const business: ReportBusinessContext = {
      name: b.name,
      businessId: settings.users.businessId,
      ownerName: b.ownerName,
      address: b.address ?? "",
      phone: b.phone ?? "",
      email: b.email,
      website: b.website,
      gstNo: b.gstNo,
      logo,
    };
    return { business, generatedBy: displayName };
  }

  async salesData(workspace: BusinessWorkspace, range: ReportRange) {
    const sales = await ReportRepository.getSalesReport(workspace, range);
    return {
      items: sales.map((sale) => ({
        id: String(sale._id),
        invoiceNo: sale.invoiceNo,
        customer: relatedName(
          sale.customer,
          sale.populated("customer") ? "Unknown Customer" : "Walk-in Customer",
        ),
        date: sale.saleDate.toISOString(),
        paymentMethod: sale.payment?.method ?? "UNKNOWN",
        paymentStatus: sale.paymentStatus,
        total: reportMoney(sale.grandTotal),
        paidAmount: reportMoney(sale.paidAmount ?? 0),
        dueAmount: reportMoney(sale.dueAmount ?? 0),
      })),
    };
  }
  async purchaseData(workspace: BusinessWorkspace, range: ReportRange) {
    const purchases = await ReportRepository.getPurchaseReport(
      workspace,
      range,
    );
    return {
      items: purchases.map((purchase) => ({
        id: String(purchase._id),
        purchaseNo: purchase.purchaseNo,
        invoiceNo: purchase.invoiceNo,
        supplier: relatedName(purchase.supplier, "Unknown Supplier"),
        date: purchase.purchaseDate.toISOString(),
        paymentMethod: purchase.paymentMethod,
        paymentStatus: purchase.paymentStatus,
        total: reportMoney(purchase.grandTotal),
        paidAmount: reportMoney(purchase.paidAmount ?? 0),
        dueAmount: reportMoney(purchase.dueAmount ?? 0),
      })),
    };
  }
  async expenseData(workspace: BusinessWorkspace, range: ReportRange) {
    const expenses = await ReportRepository.getExpenses(workspace, range);
    return {
      items: expenses.map((expense) => ({
        id: String(expense._id),
        expenseNo: expense.expenseNo,
        title: expense.title,
        category: expense.category,
        date: expense.expenseDate.toISOString(),
        paymentMethod: expense.paymentMethod,
        amount: reportMoney(expense.amount),
      })),
    };
  }
  async customerData(workspace: BusinessWorkspace, range: ReportRange) {
    return ReportRepository.getCustomerReport(workspace, range);
  }
  async supplierData(workspace: BusinessWorkspace, range: ReportRange) {
    return ReportRepository.getSupplierReport(workspace, range);
  }
  async stockData(workspace: BusinessWorkspace) {
    const products = await ReportRepository.getStockReport(workspace);
    return products.map((product) => {
      const purchasePrice = reportMoney(product.purchasePrice ?? 0),
        sellingPrice = reportMoney(product.sellingPrice ?? 0);
      return {
        id: String(product._id),
        productCode: product.productCode,
        productName: product.name,
        category: relatedName(product.category),
        subCategory: relatedName(product.subCategory),
        stock: Number(product.stock ?? 0),
        minimumStock: Number(product.minimumStock ?? 0),
        purchasePrice,
        sellingPrice,
        profit: reportMoney(sellingPrice - purchasePrice),
      };
    });
  }
  async lowStockData(workspace: BusinessWorkspace) {
    const products = await ReportRepository.getLowStockReport(workspace);
    return products.map((p) => ({
      id: String(p._id),
      productCode: p.productCode,
      productName: p.name,
      category: relatedName(p.category),
      stock: Number(p.stock ?? 0),
      minimumStock: Number(p.minimumStock ?? 0),
    }));
  }
  async profitData(workspace: BusinessWorkspace, range: ReportRange) {
    return ReportRepository.getProfitLossReport(workspace, range);
  }
  async gstData(workspace: BusinessWorkspace, range: ReportRange) {
    return ReportRepository.getGSTReport(workspace, range);
  }
  async summary(workspace: BusinessWorkspace, range: ReportRange) {
    return ReportRepository.getSummary(workspace, range);
  }

  async salesReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const data = await this.salesData(workspace, range);
    return generateSalesReport({
      ...context,
      dateRange: reportDateRange(range),
      rows: data.items.map((row) => ({
        ...row,
        date: reportDate(new Date(row.date)),
      })),
    });
  }
  async purchaseReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const data = await this.purchaseData(workspace, range);
    return generatePurchaseReport({
      ...context,
      dateRange: reportDateRange(range),
      rows: data.items.map((row) => ({
        ...row,
        date: reportDate(new Date(row.date)),
      })),
    });
  }
  async expenseReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const data = await this.expenseData(workspace, range);
    return generateExpenseReport({
      ...context,
      dateRange: reportDateRange(range),
      rows: data.items.map((row) => ({
        ...row,
        date: reportDate(new Date(row.date)),
      })),
    });
  }
  async customerReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const rows = await this.customerData(workspace, range);
    return generateCustomerReport({
      ...context,
      dateRange: reportDateRange(range),
      rows: rows.map((row) => ({ ...row, mobile: row.mobile ?? "" })),
    });
  }
  async supplierReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const rows = await this.supplierData(workspace, range);
    return generateSupplierReport({
      ...context,
      dateRange: reportDateRange(range),
      rows: rows.map((row) => ({ ...row, mobile: row.mobile ?? "" })),
    });
  }
  async stockReport(workspace: BusinessWorkspace) {
    const { business, generatedBy } = await this.pdfContext(workspace);
    const rows = await this.stockData(workspace);
    return generateStockReport({
      businessName: business.name,
      businessId: business.businessId,
      address: business.address,
      phone: business.phone,
      email: business.email,
      gstNo: business.gstNo,
      generatedBy,
      rows,
    });
  }
  async lowStockReport(workspace: BusinessWorkspace) {
    const context = await this.pdfContext(workspace);
    return generateLowStockReport({
      ...context,
      dateRange: "Current",
      rows: await this.lowStockData(workspace),
    });
  }
  async gstReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    return generateGSTReport({
      ...context,
      dateRange: reportDateRange(range),
      ...(await this.gstData(workspace, range)),
    });
  }
  async profitLossReport(workspace: BusinessWorkspace, range: ReportRange) {
    const context = await this.pdfContext(workspace);
    const rows = await this.profitData(workspace, range);
    const sum = (getValue: (row: (typeof rows)[number]) => number) =>
      rows.reduce(
        (total, row) => addCents(total, moneyCents(getValue(row))),
        0,
      ) / 100;
    return generateProfitLossReport({
      ...context,
      dateRange: reportDateRange(range),
      sales: sum((row) => row.sales),
      netSales: sum((row) => row.netSales),
      outputTax: sum((row) => row.outputTax),
      purchase: sum((row) => row.purchases),
      expense: sum((row) => row.expenses),
      purchaseCost: sum((row) => row.costOfGoodsSold),
      grossProfit: sum((row) => row.grossProfit),
      netProfit: sum((row) => row.netProfit),
    });
  }
}
export default new ReportService();
