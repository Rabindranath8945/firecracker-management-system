import type { Express } from "express";

import { ApiError } from "../../../common/errors/ApiErrors.js";

import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type {
  ImportExportEntity,
  ImportResult,
} from "../types/import-export.types.js";

import SalesImportExportService from "./sales-import-export.service.js";
import PurchaseImportExportService from "./purchase-import-export.service.js";
import ProductImportExportService from "./product-import-export.service.js";

/* ========================================================================== */
/* ENTITY PERMISSIONS                                                         */
/* ========================================================================== */

const ENTITY_PERMISSIONS = {
  PRODUCT: "PRODUCTS",

  SALE: "SALES",

  PURCHASE: "PURCHASES",
} as const;

/* ========================================================================== */
/* SERVICE                                                                    */
/* ========================================================================== */

class ImportExportService {
  /* ------------------------------------------------------------------------ */
  /* RESOLVE AUTHORIZED WORKSPACE                                             */
  /* ------------------------------------------------------------------------ */

  private async getWorkspace(
    entity: ImportExportEntity,

    userId: string,

    requestedBusinessId?: string,
  ): Promise<BusinessWorkspace> {
    if (!userId) {
      throw new ApiError(401, "Authentication required.");
    }

    const permission = ENTITY_PERMISSIONS[entity];

    if (!permission) {
      throw new ApiError(400, "Unsupported import/export entity.");
    }

    const workspace = await resolveBusinessWorkspace(
      userId,

      permission,
    );

    if (!workspace) {
      throw new ApiError(
        403,
        "Business access denied or insufficient permissions.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* PREVENT BUSINESS OVERRIDE                                              */
    /* ---------------------------------------------------------------------- */

    if (requestedBusinessId && requestedBusinessId !== workspace.businessId) {
      throw new ApiError(
        403,
        "Requested business does not match the active workspace.",
      );
    }

    return workspace;
  }

  /* ------------------------------------------------------------------------ */
  /* IMPORT                                                                   */
  /* ------------------------------------------------------------------------ */

  async importFile(
    entity: ImportExportEntity,

    userId: string,

    businessId: string | undefined,

    file: Express.Multer.File,
  ): Promise<ImportResult> {
    const workspace = await this.getWorkspace(
      entity,

      userId,

      businessId,
    );

    switch (entity) {
      case "PRODUCT":
        return ProductImportExportService.importProducts(
          workspace,

          file,
        );

      case "SALE":
      case "PURCHASE":
        throw new ApiError(
          503,
          "This import operation is temporarily unavailable.",
        );

      default:
        throw new ApiError(400, "Unsupported import entity.");
    }
  }

  /* ------------------------------------------------------------------------ */
  /* EXPORT                                                                   */
  /* ------------------------------------------------------------------------ */

  async exportFile(
    entity: ImportExportEntity,

    userId: string,

    businessId?: string,
  ): Promise<Buffer> {
    const workspace = await this.getWorkspace(
      entity,

      userId,

      businessId,
    );

    switch (entity) {
      case "PRODUCT":
        return ProductImportExportService.exportProducts(workspace);

      case "SALE":
        return SalesImportExportService.exportSales(
          workspace.businessId,
          userId,
        );
      case "PURCHASE":
        return PurchaseImportExportService.exportPurchases(
          workspace.businessId,
          userId,
        );

      default:
        throw new ApiError(400, "Unsupported export entity.");
    }
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ImportExportService();
