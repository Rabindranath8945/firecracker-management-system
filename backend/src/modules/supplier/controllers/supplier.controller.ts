import type { Request, Response } from "express";
import SupplierService from "../services/supplier.service.js";
import { excelService } from "../../../common/excel/index.js";
import type { SupplierExcelRow } from "../../../common/excel/types/supplier-excel-row.types.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { transformSupplierRows } from "../excel/supplier-transformer.js";
import { validateSupplierRows } from "../excel/supplier-validator.js";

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

class SupplierController {
  create = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const supplier = await SupplierService.create(req.body, workspace);
    return res.status(201).json({
      success: true,
      message: "Supplier created successfully.",
      data: supplier,
    });
  };

  getAll = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const suppliers = await SupplierService.getAll(
      {
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 20,
        search:
          typeof req.query.search === "string" ? req.query.search : undefined,
        sort: typeof req.query.sort === "string" ? req.query.sort : undefined,
        order:
          req.query.order === "asc" || req.query.order === "desc"
            ? req.query.order
            : undefined,
        isActive:
          req.query.isActive !== undefined
            ? req.query.isActive === "true"
            : true,
      },
      workspace,
    );
    return res.status(200).json({
      success: true,
      message: "Suppliers fetched successfully.",
      data: suppliers,
    });
  };

  getById = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const supplier = await SupplierService.getById(
      String(req.params.id),
      workspace,
    );
    return res.status(200).json({
      success: true,
      message: "Supplier fetched successfully.",
      data: supplier,
    });
  };

  getBalance = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const balance = await SupplierService.getBalance(
      String(req.params.id),
      workspace,
    );
    return res.status(200).json({
      success: true,
      message: "Supplier balance fetched successfully.",
      data: balance,
    });
  };

  update = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const supplier = await SupplierService.update(
      String(req.params.id),
      req.body,
      workspace,
    );
    return res.status(200).json({
      success: true,
      message: "Supplier updated successfully.",
      data: supplier,
    });
  };

  delete = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    await SupplierService.delete(String(req.params.id), workspace);
    return res
      .status(200)
      .json({ success: true, message: "Supplier deleted successfully." });
  };

  exportExcel = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    const suppliers = await SupplierService.exportExcel(workspace);
    const buffer = await excelService.export({
      fileName: "Suppliers",
      sheetName: "Suppliers",
      columns: [
        {
          header: "Supplier Code",
          key: "supplierCode",
          width: 18,
          type: "string",
        },
        { header: "Supplier Name", key: "name", width: 30, type: "string" },
        { header: "Mobile", key: "mobile", width: 18, type: "string" },
        {
          header: "Alternate Mobile",
          key: "alternateMobile",
          width: 18,
          type: "string",
        },
        { header: "Email", key: "email", width: 30, type: "string" },
        { header: "GST No", key: "gstNo", width: 20, type: "string" },
        { header: "Address", key: "address", width: 40, type: "string" },
        { header: "City", key: "city", width: 20, type: "string" },
        { header: "State", key: "state", width: 20, type: "string" },
        { header: "PIN Code", key: "pinCode", width: 12, type: "string" },
        {
          header: "Opening Balance",
          key: "openingBalance",
          width: 18,
          type: "currency",
        },
        { header: "Notes", key: "notes", width: 40, type: "string" },
        { header: "Status", key: "status", width: 14, type: "string" },
        { header: "Created At", key: "createdAt", width: 22, type: "date" },
        { header: "Updated At", key: "updatedAt", width: 22, type: "date" },
      ],
      data: suppliers.map((supplier) => ({
        ...supplier,
        status: supplier.isActive ? "Active" : "Inactive",
      })),
    });
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="Suppliers.xlsx"',
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Cache-Control", "no-store");
    return res.end(buffer);
  };

  importExcel = async (req: Request, res: Response) => {
    const workspace = workspaceFor(req, res);
    if (!workspace) return;
    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, message: "Excel file is required." });
    }
    await SupplierService.assertExcelAllowed(workspace, "import");
    const result = await excelService.import<SupplierExcelRow>(
      req.file,
      {
        "Supplier Code": "supplierCode",
        "Supplier Name": "name",
        Mobile: "mobile",
        "Alternate Mobile": "alternateMobile",
        Email: "email",
        "GST No": "gstNo",
        Address: "address",
        City: "city",
        State: "state",
        "PIN Code": "pinCode",
        "Opening Balance": "openingBalance",
        Notes: "notes",
        Status: "status",
      },
      transformSupplierRows,
      validateSupplierRows,
    );
    if (!result.success) return res.status(400).json(result);
    const summary = await SupplierService.bulkImport(result.rows, workspace);
    return res.status(summary.imported === 0 ? 400 : 200).json({
      success: summary.imported > 0,
      message:
        summary.imported === 0
          ? "No supplier records imported."
          : summary.skipped > 0
            ? "Supplier import completed with rejected rows."
            : "Supplier import completed.",
      summary,
    });
  };
}
export default new SupplierController();
