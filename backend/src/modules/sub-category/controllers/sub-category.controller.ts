import type { Request, Response } from "express";

import SubCategoryService, {
  SubCategoryServiceError,
} from "../services/sub-category.service.js";

import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import {
  createSubCategorySchema,
  updateSubCategorySchema,
  subCategoryQuerySchema,
} from "../validators/sub-category.validator.js";

/* ========================================================================== */
/* CONTROLLER                                                                 */
/* ========================================================================== */

class SubCategoryController {
  /* ------------------------------------------------------------------------ */
  /* RESOLVE BUSINESS WORKSPACE                                               */
  /* ------------------------------------------------------------------------ */

  private async getWorkspace(
    req: Request,
    res: Response,
    writeAccess = false,
  ): Promise<BusinessWorkspace | null> {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Unauthorized.",
      });

      return null;
    }

    const workspace = await resolveBusinessWorkspace(
      req.user.userId,
      writeAccess ? "CATEGORIES" : undefined,
    );

    if (!workspace) {
      res.status(403).json({
        success: false,
        message:
          "Access denied. Invalid business workspace or insufficient permissions.",
      });

      return null;
    }

    return workspace;
  }

  /* ------------------------------------------------------------------------ */
  /* HANDLE SERVICE ERRORS                                                    */
  /* ------------------------------------------------------------------------ */

  private handleError(res: Response, error: unknown) {
    if (error instanceof SubCategoryServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    console.error("[SubCategoryController]", error);

    return res.status(500).json({
      success: false,
      message: "An unexpected server error occurred.",
    });
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  create = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) {
        return;
      }

      /* VALIDATE REQUEST BODY */

      const result = createSubCategorySchema.safeParse(req.body);

      if (!result.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid sub category data.",

          errors: result.error.issues,
        });
      }

      /* CREATE SUB CATEGORY */

      const subCategory = await SubCategoryService.create(
        result.data,
        workspace,
      );

      return res.status(201).json({
        success: true,

        message: "Sub category created successfully.",

        data: subCategory,
      });
    } catch (error: unknown) {
      return this.handleError(res, error);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* GET ALL                                                                  */
  /* ------------------------------------------------------------------------ */

  getAll = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res);

      if (!workspace) {
        return;
      }

      /* VALIDATE QUERY PARAMETERS */

      const result = subCategoryQuerySchema.safeParse(req.query);

      if (!result.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid query parameters.",

          errors: result.error.issues,
        });
      }

      /* GET BUSINESS SUB CATEGORIES */

      const subCategories = await SubCategoryService.getAll(
        result.data,
        workspace,
      );

      return res.status(200).json({
        success: true,

        message: "Sub categories fetched successfully.",

        data: subCategories,
      });
    } catch (error: unknown) {
      return this.handleError(res, error);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* GET BY ID                                                                */
  /* ------------------------------------------------------------------------ */

  getById = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res);

      if (!workspace) {
        return;
      }

      const id = String(req.params.id);

      const subCategory = await SubCategoryService.getById(id, workspace);

      return res.status(200).json({
        success: true,

        message: "Sub category fetched successfully.",

        data: subCategory,
      });
    } catch (error: unknown) {
      return this.handleError(res, error);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  update = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) {
        return;
      }

      const id = String(req.params.id);

      /* VALIDATE REQUEST BODY */

      const result = updateSubCategorySchema.safeParse(req.body);

      if (!result.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid sub category update data.",

          errors: result.error.issues,
        });
      }

      /* UPDATE BUSINESS SUB CATEGORY */

      const subCategory = await SubCategoryService.update(
        id,
        result.data,
        workspace,
      );

      return res.status(200).json({
        success: true,

        message: "Sub category updated successfully.",

        data: subCategory,
      });
    } catch (error: unknown) {
      return this.handleError(res, error);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* DELETE                                                                   */
  /* ------------------------------------------------------------------------ */

  delete = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) {
        return;
      }

      const id = String(req.params.id);

      /* BUSINESS SPECIFIC SOFT DELETE */

      await SubCategoryService.delete(id, workspace);

      return res.status(200).json({
        success: true,

        message: "Sub category deleted successfully.",
      });
    } catch (error: unknown) {
      return this.handleError(res, error);
    }
  };
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new SubCategoryController();
