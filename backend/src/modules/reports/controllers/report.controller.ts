import type { Request, Response } from "express";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import ReportService from "../services/report.service.js";
import {
  ReportRequestError,
  reportRange,
  type ReportRange,
} from "../helpers/report-values.js";
import { sendPdf } from "../helpers/report-response.js";

type DataHandler = (
  workspace: BusinessWorkspace,
  range: ReportRange,
) => Promise<unknown>;
type PdfHandler = (
  workspace: BusinessWorkspace,
  range: ReportRange,
) => Promise<Buffer>;

function authorized(req: Request, res: Response): BusinessWorkspace | null {
  res.setHeader("Cache-Control", "private, no-store");
  if (!req.user?.userId) {
    res
      .status(401)
      .json({ success: false, message: "Authentication required." });
    return null;
  }
  const workspace = res.locals.businessWorkspace as
    | BusinessWorkspace
    | undefined;
  if (!workspace || workspace.userId !== req.user.userId) {
    res
      .status(403)
      .json({ success: false, message: "Business access denied." });
    return null;
  }
  return workspace;
}

function jsonReport(label: string, fn: DataHandler, current = false) {
  return async (req: Request, res: Response) => {
    const workspace = authorized(req, res);
    if (!workspace) return;
    try {
      const range = current
        ? reportRange(undefined, undefined)
        : reportRange(req.query.from, req.query.to);
      return res.status(200).json({
        success: true,
        message: label + " fetched successfully.",
        data: await fn(workspace, range),
      });
    } catch (error) {
      if (error instanceof ReportRequestError)
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      throw error;
    }
  };
}
function pdfReport(filename: string, fn: PdfHandler, current = false) {
  return async (req: Request, res: Response) => {
    const workspace = authorized(req, res);
    if (!workspace) return;
    try {
      const range = current
        ? reportRange(undefined, undefined)
        : reportRange(req.query.from, req.query.to);
      return sendPdf(res, await fn(workspace, range), filename);
    } catch (error) {
      if (error instanceof ReportRequestError)
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      throw error;
    }
  };
}

class ReportController {
  overview = jsonReport("Reports overview", (w, r) =>
    ReportService.summary(w, r),
  );
  sales = jsonReport("Sales report", (w, r) => ReportService.salesData(w, r));
  purchase = jsonReport("Purchase report", (w, r) =>
    ReportService.purchaseData(w, r),
  );
  customer = jsonReport("Customer report", (w, r) =>
    ReportService.customerData(w, r),
  );
  supplier = jsonReport("Supplier report", (w, r) =>
    ReportService.supplierData(w, r),
  );
  expense = jsonReport("Expense report", (w, r) =>
    ReportService.expenseData(w, r),
  );
  stock = jsonReport("Stock report", (w) => ReportService.stockData(w), true);
  lowStock = jsonReport(
    "Low stock report",
    (w) => ReportService.lowStockData(w),
    true,
  );
  gst = jsonReport("GST report", (w, r) => ReportService.gstData(w, r));
  profitLoss = jsonReport("Profit report", (w, r) =>
    ReportService.profitData(w, r),
  );
  salesPdf = pdfReport("sales-report.pdf", (w, r) =>
    ReportService.salesReport(w, r),
  );
  purchasePdf = pdfReport("purchase-report.pdf", (w, r) =>
    ReportService.purchaseReport(w, r),
  );
  customerPdf = pdfReport("customer-report.pdf", (w, r) =>
    ReportService.customerReport(w, r),
  );
  supplierPdf = pdfReport("supplier-report.pdf", (w, r) =>
    ReportService.supplierReport(w, r),
  );
  expensePdf = pdfReport("expense-report.pdf", (w, r) =>
    ReportService.expenseReport(w, r),
  );
  stockPdf = pdfReport(
    "stock-report.pdf",
    (w) => ReportService.stockReport(w),
    true,
  );
  lowStockPdf = pdfReport(
    "low-stock-report.pdf",
    (w) => ReportService.lowStockReport(w),
    true,
  );
  gstPdf = pdfReport("gst-report.pdf", (w, r) => ReportService.gstReport(w, r));
  profitLossPdf = pdfReport("profit-loss-report.pdf", (w, r) =>
    ReportService.profitLossReport(w, r),
  );
}
export default new ReportController();
