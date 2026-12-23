import type { Request, Response } from "express";

import CategoryService from "../services/category.service.js";

import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import {
  createCategorySchema,
  updateCategorySchema,
} from "../validators/category.validator.js";

/* -------------------------------------------------------------------------- */
/* VALIDATORS                                                                 */
/* -------------------------------------------------------------------------- */

const createSchema = createCategorySchema.omit({
  categoryCode: true,
});

const updateSchema = updateCategorySchema.omit({
  categoryCode: true,
});

/* -------------------------------------------------------------------------- */
/* WORKSPACE GUARD                                                            */
/* -------------------------------------------------------------------------- */

async function getWorkspace(req: Request, res: Response, writeAccess = false) {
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
      message: "Business access denied.",
    });

    return null;
  }

  return workspace;
}

/* -------------------------------------------------------------------------- */
/* CONTROLLER                                                                 */
/* -------------------------------------------------------------------------- */

class CategoryController {
  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  create = async (req: Request, res: Response) => {
    const workspace = await getWorkspace(req, res, true);

    if (!workspace) return;

    const parsed = createSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,

        message: "Invalid category data.",

        errors: parsed.error.issues,
      });
    }

    const category = await CategoryService.create(parsed.data, workspace);

    return res.status(201).json({
      success: true,

      message: "Category created successfully.",

      data: category,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* GET ALL                                                                  */
  /* ------------------------------------------------------------------------ */

  getAll = async (req: Request, res: Response) => {
    const workspace = await getWorkspace(req, res);

    if (!workspace) return;

    const isActive =
      req.query.isActive === undefined
        ? undefined
        : String(req.query.isActive) === "true";

    const requestedPage = Number(req.query.page);

    const requestedLimit = Number(req.query.limit);

    const allowedSortFields = [
      "name",
      "categoryCode",
      "createdAt",
      "updatedAt",
    ];

    const requestedSort = String(req.query.sort ?? "name");

    const categories = await CategoryService.getAll(
      {
        page:
          Number.isSafeInteger(requestedPage) && requestedPage > 0
            ? requestedPage
            : 1,

        limit:
          Number.isSafeInteger(requestedLimit) && requestedLimit > 0
            ? Math.min(requestedLimit, 100)
            : 20,

        search:
          req.query.search !== undefined ? String(req.query.search) : undefined,

        sort: allowedSortFields.includes(requestedSort)
          ? requestedSort
          : "name",

        order: req.query.order === "desc" ? "desc" : "asc",

        isActive,
      },

      workspace.businessId,
    );

    return res.status(200).json({
      success: true,

      message: "Categories fetched successfully.",

      data: categories,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* GET BY ID                                                                */
  /* ------------------------------------------------------------------------ */

  getById = async (req: Request, res: Response) => {
    const workspace = await getWorkspace(req, res);

    if (!workspace) return;

    const category = await CategoryService.getById(
      String(req.params.id),

      workspace.businessId,
    );

    if (!category) {
      return res.status(404).json({
        success: false,

        message: "Category not found.",
      });
    }

    return res.status(200).json({
      success: true,

      message: "Category fetched successfully.",

      data: category,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  update = async (req: Request, res: Response) => {
    const workspace = await getWorkspace(req, res, true);

    if (!workspace) return;

    const parsed = updateSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,

        message: "Invalid category data.",

        errors: parsed.error.issues,
      });
    }

    const category = await CategoryService.update(
      String(req.params.id),

      parsed.data,

      workspace,
    );

    if (!category) {
      return res.status(404).json({
        success: false,

        message: "Category not found.",
      });
    }

    return res.status(200).json({
      success: true,

      message: "Category updated successfully.",

      data: category,
    });
  };

  /* ------------------------------------------------------------------------ */
  /* DELETE                                                                   */
  /* ------------------------------------------------------------------------ */

  delete = async (req: Request, res: Response) => {
    const workspace = await getWorkspace(req, res, true);

    if (!workspace) return;

    const category = await CategoryService.delete(
      String(req.params.id),

      workspace,
    );

    if (!category) {
      return res.status(404).json({
        success: false,

        message: "Category not found.",
      });
    }

    return res.status(200).json({
      success: true,

      message: "Category deleted successfully.",
    });
  };
}

export default new CategoryController();
