import type { Request, Response } from "express";

import UserService from "../services/user.service.js";

import { employeeAccess } from "../services/employee-access.service.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { requireOwnedWorkspace } from "../../business/utils/require-owned-workspace.js";

class UserController {
  /* -------------------------------------------------------------------------- */
  /*                              Current User                                  */
  /* -------------------------------------------------------------------------- */

  async me(req: Request, res: Response) {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const user = await UserService.getCurrentUser(userId);

    return res.status(200).json({
      success: true,
      data: user,
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                              Employee Create                               */
  /* -------------------------------------------------------------------------- */

  async createEmployee(req: Request, _res: Response) {
    await requireOwnedWorkspace(req.user!.userId);
    throw new ApiError(
      409,
      "Use a verified Google invitation or join request.",
    );
  }
  async getEmployees(req: Request, res: Response) {
    return res.json({
      success: true,
      data: await employeeAccess.list(req.user!.userId),
    });
  }
  async getEmployeeById(req: Request, res: Response) {
    return res.json({
      success: true,
      data: await employeeAccess.get(req.user!.userId, String(req.params.id)),
    });
  }
  async updateEmployee(req: Request, res: Response) {
    return res.json({
      success: true,
      data: await employeeAccess.update(
        req.user!.userId,
        String(req.params.id),
        req.body,
      ),
    });
  }
  async toggleEmployeeStatus(req: Request, res: Response) {
    return res.json({
      success: true,
      data: await employeeAccess.setStatus(
        req.user!.userId,
        String(req.params.id),
      ),
    });
  }
  async deleteEmployee(req: Request, res: Response) {
    return res.json({
      success: true,
      data: await employeeAccess.setStatus(
        req.user!.userId,
        String(req.params.id),
        true,
      ),
    });
  }

  async setCurrentBusiness(req: Request, res: Response) {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const businessId = req.body?.businessId;

    if (typeof businessId !== "string" || !businessId.trim()) {
      return res.status(400).json({
        success: false,
        message: "Business ID is required.",
      });
    }

    const user = await UserService.setCurrentBusiness(
      userId,
      businessId.trim(),
    );

    return res.status(200).json({
      success: true,
      message: "Business selected successfully.",
      data: user,
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                           Complete Onboarding                              */
  /* -------------------------------------------------------------------------- */

  async completeOnboarding(req: Request, res: Response) {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const user = await UserService.completeOnboarding(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Onboarding completed successfully.",
      data: user,
    });
  }

  async updateMe(req: Request, res: Response) {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const user = await UserService.updateMe(userId, req.body);

    return res.json({
      success: true,
      message: "Profile updated successfully.",
      data: user,
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                                App Lock                                    */
  /* -------------------------------------------------------------------------- */

  async updateAppLock(req: Request, res: Response) {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });
    }

    const { enabled } = req.body;

    if (typeof enabled !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "enabled must be a boolean.",
      });
    }

    const user = await UserService.updateAppLock(userId, enabled);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: enabled ? "App lock enabled." : "App lock disabled.",
      data: user,
    });
  }
}

export default new UserController();
