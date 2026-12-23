import type { Request, Response, NextFunction } from "express";
import { resolveBusinessWorkspace } from "../utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";

export const requireBusinessWorkspace = (permission?: UserPermission) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user?.userId) {
        res
          .status(401)
          .json({ success: false, message: "Authentication required." });
        return;
      }
      const workspace = await resolveBusinessWorkspace(
        req.user.userId,
        permission,
      );
      if (!workspace) {
        res.status(403).json({
          success: false,
          message: "Business access denied or insufficient permissions.",
        });
        return;
      }
      // Server-resolved snapshot, never populated from request body or query.
      res.locals.businessWorkspace = workspace;
      next();
    } catch (error) {
      console.error("Business workspace authorization error:", error);
      res
        .status(500)
        .json({ success: false, message: "Unable to verify business access." });
    }
  };
};
