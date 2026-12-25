import type { Request, Response } from "express";
import PurchaseService from "../services/purchase.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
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
class PurchaseController {
  create = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const purchase = await PurchaseService.create(req.body, workspace);
    return res
      .status(201)
      .json({
        success: true,
        message: "Purchase created successfully.",
        data: purchase,
      });
  };
  getAll = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const purchases = await PurchaseService.getAll(
      {
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 20,
        search:
          typeof req.query.search === "string" ? req.query.search : undefined,
        supplier:
          typeof req.query.supplier === "string"
            ? req.query.supplier
            : undefined,
        paymentStatus:
          typeof req.query.paymentStatus === "string"
            ? req.query.paymentStatus
            : undefined,
        fromDate: req.query.fromDate
          ? new Date(String(req.query.fromDate))
          : undefined,
        toDate: req.query.toDate
          ? new Date(String(req.query.toDate))
          : undefined,
        sort: typeof req.query.sort === "string" ? req.query.sort : undefined,
        order:
          req.query.order === "asc" || req.query.order === "desc"
            ? req.query.order
            : undefined,
        isActive:
          req.query.isActive === undefined || req.query.isActive === "true",
      },
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Purchases fetched successfully.",
        data: purchases,
      });
  };
  getById = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const purchase = await PurchaseService.getById(
      String(req.params.id),
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Purchase fetched successfully.",
        data: purchase,
      });
  };
  update = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const purchase = await PurchaseService.update(
      String(req.params.id),
      req.body,
      workspace,
    );
    return res
      .status(200)
      .json({
        success: true,
        message: "Purchase updated successfully.",
        data: purchase,
      });
  };
  delete = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    await PurchaseService.delete(String(req.params.id), workspace);
    return res
      .status(200)
      .json({ success: true, message: "Purchase voided successfully." });
  };
}
export default new PurchaseController();
