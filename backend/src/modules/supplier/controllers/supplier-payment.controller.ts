import type { Request, Response } from "express";
import SupplierPaymentService from "../services/supplier-payment.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { SupplierPaymentType } from "../constants/supplier-payment.constants.js";

function workspaceFor(req: Request, res: Response): BusinessWorkspace | null {
  if (!req.user?.userId) {
    res.status(401).json({ success: false, message: "Unauthorized" });
    return null;
  }
  const workspace = res.locals.businessWorkspace as
    | BusinessWorkspace
    | undefined;
  if (
    !workspace ||
    workspace.userId !== req.user.userId ||
    !workspace.businessId ||
    !workspace.ownerId
  ) {
    res
      .status(403)
      .json({ success: false, message: "Business access denied." });
    return null;
  }
  return workspace;
}

function paymentType(value: unknown): SupplierPaymentType | undefined {
  if (value === undefined) return undefined;
  if (value !== "CURRENT_PURCHASE" && value !== "PREVIOUS_DUE")
    throw new Error("Invalid supplier payment type.");
  return value;
}
function queryDate(value: unknown): Date | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim())
    throw new Error("Invalid payment date.");
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()))
    throw new Error("Invalid payment date.");
  return parsed;
}

class SupplierPaymentController {
  create = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const payment = await SupplierPaymentService.create(req.body, workspace);
    return res
      .status(201)
      .json({
        success: true,
        message: "Supplier payment created successfully.",
        data: payment,
      });
  };

  getAll = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    if (
      req.query.isActive !== undefined &&
      req.query.isActive !== "true" &&
      req.query.isActive !== "false"
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid isActive filter." });
    }
    if (
      req.query.supplier !== undefined &&
      typeof req.query.supplier !== "string"
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid supplier filter." });
    }
    const payments = await SupplierPaymentService.getAll(
      {
        supplier:
          typeof req.query.supplier === "string"
            ? req.query.supplier
            : undefined,
        paymentType: paymentType(req.query.paymentType),
        fromDate: queryDate(req.query.fromDate),
        toDate: queryDate(req.query.toDate),
        isActive:
          req.query.isActive === undefined || req.query.isActive === "true",
      },
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Supplier payments fetched successfully.",
        data: payments,
      });
  };

  getById = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const payment = await SupplierPaymentService.getById(
      String(req.params.id),
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Supplier payment fetched successfully.",
        data: payment,
      });
  };

  getTotalBySupplier = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const total = await SupplierPaymentService.getTotalBySupplier(
      String(req.params.supplierId),
      paymentType(req.query.paymentType),
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Supplier payment total fetched successfully.",
        data: { total },
      });
  };

  update = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const payment = await SupplierPaymentService.update(
      String(req.params.id),
      req.body,
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Supplier payment updated successfully.",
        data: payment,
      });
  };

  delete = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    await SupplierPaymentService.delete(String(req.params.id), workspace);
    return res
      .status(200)
      .json({
        success: true,
        message: "Supplier payment deleted successfully.",
      });
  };
}
export default new SupplierPaymentController();
