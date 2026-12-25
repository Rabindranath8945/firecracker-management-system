import SalesImportExportService from "../../import-export/services/sales-import-export.service.js";
import { Request, Response } from "express";

import SalesService from "../services/sales.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
function scope(req: Request, res: Response): BusinessWorkspace {
  const workspace = res.locals.businessWorkspace as
    | BusinessWorkspace
    | undefined;
  if (!req.user?.userId || !workspace || workspace.userId !== req.user.userId)
    throw new Error("Verified sales business workspace required.");
  return workspace;
}

class SalesController {
  create = async (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const sale = await SalesService.create(req.body, scope(req, res));

    return res.status(201).json({
      success: true,
      message: "Sale created successfully.",
      data: sale,
    });
  };

  getAll = async (req: Request, res: Response) => {
    const parseDay = (value: string, end: boolean): Date => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
        throw new Error("Invalid sale date.");
      const parsed = new Date(value + "T00:00:00.000Z");
      if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value
      )
        throw new Error("Invalid sale date.");
      return new Date(
        parsed.getTime() - 330 * 60 * 1000 + (end ? 86400000 - 1 : 0),
      );
    };
    const fromDate = req.query.fromDate
      ? parseDay(String(req.query.fromDate), false)
      : undefined;
    const toDate = req.query.toDate
      ? parseDay(String(req.query.toDate), true)
      : undefined;

    const sales = await SalesService.getAll(
      {
        page: Number(req.query.page) || 1,

        limit: Number(req.query.limit) || 20,

        search: req.query.search ? String(req.query.search) : undefined,

        customer: req.query.customer ? String(req.query.customer) : undefined,

        paymentStatus: req.query.paymentStatus
          ? String(req.query.paymentStatus)
          : undefined,

        paymentMethod: req.query.paymentMethod
          ? String(req.query.paymentMethod)
          : undefined,

        fromDate,

        toDate,

        sort: req.query.sort ? String(req.query.sort) : undefined,

        order:
          req.query.order === "asc" || req.query.order === "desc"
            ? req.query.order
            : undefined,

        isActive:
          req.query.isActive !== undefined
            ? req.query.isActive === "true"
            : true,
      },
      scope(req, res),
    );

    return res.status(200).json({
      success: true,
      message: "Sales fetched successfully.",
      data: sales,
    });
  };

  getSummary = async (req: Request, res: Response) => {
    const summary = await SalesService.getSummary(scope(req, res));

    return res.status(200).json({
      success: true,
      data: summary,
    });
  };

  getNextCode = async (req: Request, res: Response) => {
    const saleNo = await SalesService.getNextCode(scope(req, res));

    return res.status(200).json({
      success: true,
      data: {
        saleNo,
      },
    });
  };

  getById = async (req: Request, res: Response) => {
    const sale = await SalesService.getById(
      String(req.params.id),
      scope(req, res),
    );

    return res.status(200).json({
      success: true,
      message: "Sale fetched successfully.",
      data: sale,
    });
  };

  update = async (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const sale = await SalesService.update(
      String(req.params.id),
      req.body,
      scope(req, res),
    );

    return res.status(200).json({
      success: true,
      message: "Sale updated successfully.",
      data: sale,
    });
  };

  delete = async (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    await SalesService.delete(String(req.params.id), scope(req, res));

    return res.status(200).json({
      success: true,
      message: "Sale cancelled successfully.",
    });
  };

  exportExcel = async (req: Request, res: Response) => {
    const workspace = scope(req, res);
    const buffer = await SalesImportExportService.exportSales(
      workspace.businessId,
      workspace.userId,
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", 'attachment; filename="sales.xlsx"');
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(buffer);
  };

  importExcel = async (_req: Request, res: Response) => {
    return res.status(501).json({
      success: false,
      message: "Sales import not implemented yet.",
    });
  };
}

export default new SalesController();
