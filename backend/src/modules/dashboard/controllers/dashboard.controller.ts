import type { Request, Response } from "express";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import DashboardService from "../services/dashboard.service.js";

class DashboardController {
  async getDashboard(req: Request, res: Response) {
    if (!req.user?.userId) {
      return res
        .status(401)
        .json({ success: false, message: "Authentication required." });
    }
    const workspace = res.locals.businessWorkspace as
      | BusinessWorkspace
      | undefined;
    if (!workspace || workspace.userId !== req.user.userId) {
      return res
        .status(403)
        .json({ success: false, message: "Business access denied." });
    }
    const dashboard = await DashboardService.getDashboard(workspace);
    // Never allow shared HTTP caches to reuse an authenticated tenant's data.
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({ success: true, data: dashboard });
  }
}
export default new DashboardController();
