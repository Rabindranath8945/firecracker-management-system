import {
  pullSyncPage,
  inspectSyncRecords,
} from "../services/pull-sync.service.js";
import { recoverSyncReceipts } from "../services/sync-recovery.service.js";
import { reconcileInventoryForSync } from "../services/inventory-reconciliation.service.js";
import { readFinancialForSync } from "../services/financial-sync.service.js";
import { readSupplierForSync } from "../services/supplier-sync.service.js";
import type { Request, Response } from "express";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { readTaxonomyForSync } from "../services/taxonomy-sync.service.js";
import { readProductForSync } from "../services/product-sync.service.js";
import { readCustomerForSync } from "../services/customer-sync.service.js";
import SyncService from "../services/sync.service.js";

class SyncController {
  async pull(req: Request, res: Response) {
    const data = await pullSyncPage(res.locals.businessWorkspace, req.query);
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }
  async inspect(req: Request, res: Response) {
    const data = await inspectSyncRecords(
      res.locals.businessWorkspace,
      req.body,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }
  async recover(req: Request, res: Response) {
    const data = await recoverSyncReceipts(
      res.locals.businessWorkspace,
      req.body,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async inventory(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await reconcileInventoryForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async financial(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await readFinancialForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.entity,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async supplier(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await readSupplierForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async customer(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await readCustomerForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async product(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await readProductForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async taxonomy(req: Request, res: Response) {
    if (typeof req.query.businessId !== "string")
      throw new ApiError(400, "businessId is required.");
    const data = await readTaxonomyForSync(
      res.locals.businessWorkspace,
      req.query.businessId,
      req.query.entity,
      req.query.serverId,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data });
  }

  async sync(req: Request, res: Response) {
    const result = await SyncService.sync(
      res.locals.businessWorkspace,
      req.body,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ success: result.success, data: result });
  }
}
export default new SyncController();
