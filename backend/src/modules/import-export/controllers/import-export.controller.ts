import type { Request, Response, NextFunction } from "express";

import { ApiError } from "../../../common/errors/ApiErrors.js";

import ImportExportService from "../services/import-export.service.js";

import type { ImportExportEntity } from "../types/import-export.types.js";

/* ========================================================================== */
/* SUPPORTED ENTITIES                                                         */
/* ========================================================================== */

const IMPORT_EXPORT_ENTITIES = new Set<string>(["PRODUCT", "SALE", "PURCHASE"]);

/* ========================================================================== */
/* CONTROLLER                                                                 */
/* ========================================================================== */

class ImportExportController {
  /* ------------------------------------------------------------------------ */
  /* VALIDATE ENTITY                                                          */
  /* ------------------------------------------------------------------------ */

  private parseEntity(value: unknown): ImportExportEntity {
    if (typeof value !== "string") {
      throw new ApiError(400, "Import/export entity is required.");
    }

    const entity = value.trim().toUpperCase();

    if (!IMPORT_EXPORT_ENTITIES.has(entity)) {
      throw new ApiError(400, "Supported entities: PRODUCT, SALE, PURCHASE.");
    }

    return entity as ImportExportEntity;
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE BUSINESS ID                                                     */
  /* ------------------------------------------------------------------------ */

  private parseBusinessId(value: unknown): string | undefined {
    if (value === undefined || value === null || value === "") {
      return undefined;
    }

    if (typeof value !== "string") {
      throw new ApiError(400, "Invalid business ID.");
    }

    const businessId = value.trim();

    if (!businessId) {
      return undefined;
    }

    if (!/^[a-fA-F0-9]{24}$/.test(businessId)) {
      throw new ApiError(400, "Invalid business ID.");
    }

    return businessId.toLowerCase();
  }

  /* ------------------------------------------------------------------------ */
  /* IMPORT                                                                   */
  /* ------------------------------------------------------------------------ */

  importFile = async (
    req: Request,

    res: Response,

    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.userId;

      if (!userId) {
        throw new ApiError(401, "Authentication required.");
      }

      if (!req.file) {
        throw new ApiError(400, "Excel file is required.");
      }

      const entity = this.parseEntity(req.body?.entity);

      const bodyBusinessId = this.parseBusinessId(req.body?.businessId);

      const queryBusinessId = this.parseBusinessId(req.query.businessId);

      if (
        bodyBusinessId &&
        queryBusinessId &&
        bodyBusinessId !== queryBusinessId
      ) {
        throw new ApiError(400, "Conflicting business IDs.");
      }

      const result = await ImportExportService.importFile(
        entity,

        userId,

        bodyBusinessId ?? queryBusinessId,

        req.file,
      );

      /* -------------------------------------------------------------------- */
      /* NO RECORDS IMPORTED                                                  */
      /* -------------------------------------------------------------------- */

      if (result.imported === 0) {
        res.status(400).json({
          success: false,

          message: "No records were imported.",

          data: result,
        });

        return;
      }

      /* -------------------------------------------------------------------- */
      /* SUCCESS OR PARTIAL SUCCESS                                           */
      /* -------------------------------------------------------------------- */

      const hasRejectedRows = result.skipped > 0 || result.failed > 0;

      res.status(200).json({
        success: true,

        message: hasRejectedRows
          ? `${entity} imported with rejected records.`
          : `${entity} imported successfully.`,

        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* EXPORT                                                                   */
  /* ------------------------------------------------------------------------ */

  exportData = async (
    req: Request,

    res: Response,

    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.userId;

      if (!userId) {
        throw new ApiError(401, "Authentication required.");
      }

      const entity = this.parseEntity(req.query.entity);

      const businessId = this.parseBusinessId(req.query.businessId);

      const buffer = await ImportExportService.exportFile(
        entity,

        userId,

        businessId,
      );

      res.setHeader(
        "Content-Type",

        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );

      res.setHeader(
        "Content-Disposition",

        `attachment; filename="${entity.toLowerCase()}s.xlsx"`,
      );

      res.setHeader(
        "Cache-Control",

        "no-store",
      );

      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ImportExportController();
