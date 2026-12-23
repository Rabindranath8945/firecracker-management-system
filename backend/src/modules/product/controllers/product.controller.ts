import type { Request, Response } from "express";

import ProductService, {
  ProductServiceError,
} from "../services/product.service.js";

import { uploadService } from "../../../common/uploads/index.js";

import {
  excelService,
  ExcelServiceError,
} from "../../../common/excel/index.js";

import type { ProductExcelRow } from "../../../common/excel/types/excel-row.types.js";

import { transformProductRows } from "../excel/product-transformer.js";

import { validateProductRows } from "../excel/product-validator.js";

import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import {
  createProductSchema,
  updateProductSchema,
  productQuerySchema,
  productIdSchema,
} from "../validators/product.validator.js";

/* ========================================================================== */
/* PRODUCT CONTROLLER                                                         */
/* ========================================================================== */

class ProductController {
  /* ======================================================================== */
  /* WORKSPACE AUTHORIZATION                                                  */
  /* ======================================================================== */

  private async getWorkspace(
    req: Request,
    res: Response,
    requirePermission = false,
  ): Promise<BusinessWorkspace | null> {
    if (!req.user?.userId) {
      res.status(401).json({
        success: false,

        message: "Authentication required.",
      });

      return null;
    }

    const workspace = await resolveBusinessWorkspace(
      req.user.userId,

      requirePermission ? "PRODUCTS" : undefined,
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

  /* ========================================================================== */
  /* ERROR HANDLING                                                             */
  /* ========================================================================== */

  private handleError(res: Response, error: unknown) {
    if (
      error instanceof ProductServiceError ||
      error instanceof ExcelServiceError
    ) {
      return res.status(error.statusCode).json({
        success: false,

        message: error.message,
      });
    }

    console.error("Product controller error:", error);

    return res.status(500).json({
      success: false,

      message: "Unable to complete Product operation.",
    });
  }

  /* ======================================================================== */
  /* POPULATED DOCUMENT NAME                                                  */
  /* ======================================================================== */

  private getReferenceName(reference: unknown): string {
    if (
      typeof reference === "object" &&
      reference !== null &&
      "name" in reference &&
      typeof reference.name === "string"
    ) {
      return reference.name;
    }

    return "";
  }

  /* ======================================================================== */
  /* CREATE PRODUCT                                                           */
  /* ======================================================================== */

  create = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      const parsed = createProductSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product data.",

          errors: parsed.error.issues,
        });
      }

      const product = await ProductService.create(
        parsed.data,

        workspace,
      );

      return res.status(201).json({
        success: true,

        message: "Product created successfully.",

        data: product,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* GET ALL PRODUCTS                                                         */
  /* ======================================================================== */

  getAll = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res);

      if (!workspace) return;

      const parsed = productQuerySchema.safeParse(req.query);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product query.",

          errors: parsed.error.issues,
        });
      }

      const products = await ProductService.getAll(
        parsed.data,

        workspace,
      );

      return res.status(200).json({
        success: true,

        data: products,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* GET PRODUCT BY ID                                                        */
  /* ======================================================================== */

  getById = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res);

      if (!workspace) return;

      const parsed = productIdSchema.safeParse(req.params.id);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product ID.",
        });
      }

      const product = await ProductService.getById(
        parsed.data,

        workspace,
      );

      return res.status(200).json({
        success: true,

        data: product,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* GET NEXT PRODUCT CODE                                                    */
  /* ======================================================================== */

  getNextCode = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      const productCode = await ProductService.getNextCode(workspace);

      return res.status(200).json({
        success: true,

        data: {
          productCode,
        },
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* UPDATE PRODUCT                                                           */
  /* ======================================================================== */

  update = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      const parsedId = productIdSchema.safeParse(req.params.id);

      if (!parsedId.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product ID.",
        });
      }

      const parsedBody = updateProductSchema.safeParse(req.body);

      if (!parsedBody.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product update data.",

          errors: parsedBody.error.issues,
        });
      }

      const product = await ProductService.update(
        parsedId.data,

        parsedBody.data,

        workspace,
      );

      return res.status(200).json({
        success: true,

        message: "Product updated successfully.",

        data: product,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* DELETE PRODUCT                                                           */
  /* ======================================================================== */

  delete = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      const parsed = productIdSchema.safeParse(req.params.id);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product ID.",
        });
      }

      await ProductService.delete(
        parsed.data,

        workspace,
      );

      return res.status(200).json({
        success: true,

        message: "Product deleted successfully.",
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* UPLOAD PRODUCT IMAGE                                                     */
  /* ======================================================================== */

  uploadImage = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      if (!req.file) {
        return res.status(400).json({
          success: false,

          message: "Product image is required.",
        });
      }

      const image = await uploadService.getImage(req.file);

      return res.status(200).json({
        success: true,

        message: "Image uploaded successfully.",

        data: image,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* EXPORT PRODUCTS TO EXCEL                                                 */
  /* ======================================================================== */

  exportExcel = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      const parsed = productQuerySchema.safeParse(req.query);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,

          message: "Invalid Product export query.",

          errors: parsed.error.issues,
        });
      }

      /* ------------------------------------------------------------------ */
      /* LOAD BUSINESS PRODUCTS                                             */
      /* ------------------------------------------------------------------ */

      const products = await ProductService.exportProducts(
        parsed.data,

        workspace,
      );

      /* ------------------------------------------------------------------ */
      /* MAP EXCEL DATA                                                     */
      /* ------------------------------------------------------------------ */

      const exportRows = products.map((product) => ({
        productCode: product.productCode,

        name: product.name,

        categoryName: this.getReferenceName(product.category),

        subCategoryName: this.getReferenceName(product.subCategory),

        barcode: product.barcode ?? "",

        hsnCode: product.hsnCode ?? "",

        brand: product.brand ?? "",

        unit: product.unit,

        purchasePrice: product.purchasePrice,

        sellingPrice: product.sellingPrice,

        stock: product.stock,

        minimumStock: product.minimumStock,

        tax: product.tax,

        status: product.isActive ? "ACTIVE" : "INACTIVE",

        description: product.description ?? "",

        createdAt: product.createdAt,

        updatedAt: product.updatedAt,
      }));

      /* ------------------------------------------------------------------ */
      /* GENERATE EXCEL FILE                                                */
      /* ------------------------------------------------------------------ */

      const buffer = await excelService.export({
        fileName: "Products",

        sheetName: "Products",

        columns: [
          {
            header: "Product Code",
            key: "productCode",
            width: 18,
            type: "string",
          },

          {
            header: "Product Name",
            key: "name",
            width: 35,
            type: "string",
          },

          {
            header: "Category",
            key: "categoryName",
            width: 25,
            type: "string",
          },

          {
            header: "Sub Category",
            key: "subCategoryName",
            width: 25,
            type: "string",
          },

          {
            header: "Barcode",
            key: "barcode",
            width: 22,
            type: "string",
          },

          {
            header: "HSN Code",
            key: "hsnCode",
            width: 15,
            type: "string",
          },

          {
            header: "Brand",
            key: "brand",
            width: 20,
            type: "string",
          },

          {
            header: "Unit",
            key: "unit",
            width: 12,
            type: "string",
          },

          {
            header: "Purchase Price",
            key: "purchasePrice",
            width: 18,
            type: "currency",
          },

          {
            header: "Selling Price",
            key: "sellingPrice",
            width: 18,
            type: "currency",
          },

          {
            header: "Current Stock",
            key: "stock",
            width: 16,
            type: "number",
          },

          {
            header: "Minimum Stock",
            key: "minimumStock",
            width: 18,
            type: "number",
          },

          {
            header: "GST (%)",
            key: "tax",
            width: 12,
            type: "number",
          },

          {
            header: "Status",
            key: "status",
            width: 18,
            type: "string",
          },

          {
            header: "Description",
            key: "description",
            width: 40,
            type: "string",
          },

          {
            header: "Created At",
            key: "createdAt",
            width: 22,
            type: "date",
          },

          {
            header: "Updated At",
            key: "updatedAt",
            width: 22,
            type: "date",
          },
        ],

        data: exportRows,
      });

      /* ------------------------------------------------------------------ */
      /* DOWNLOAD RESPONSE                                                  */
      /* ------------------------------------------------------------------ */

      res.setHeader(
        "Content-Disposition",

        'attachment; filename="Products.xlsx"',
      );

      res.setHeader(
        "Content-Type",

        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );

      return res.end(buffer);
    } catch (error) {
      return this.handleError(res, error);
    }
  };

  /* ======================================================================== */
  /* IMPORT PRODUCTS FROM EXCEL                                               */
  /* ======================================================================== */

  importExcel = async (req: Request, res: Response) => {
    try {
      const workspace = await this.getWorkspace(req, res, true);

      if (!workspace) return;

      /* ------------------------------------------------------------------ */
      /* VALIDATE FILE                                                      */
      /* ------------------------------------------------------------------ */

      if (!req.file) {
        return res.status(400).json({
          success: false,

          message: "Excel file is required.",
        });
      }

      /* ------------------------------------------------------------------ */
      /* READ AND VALIDATE EXCEL                                            */
      /* ------------------------------------------------------------------ */

      const result = await excelService.import<ProductExcelRow>(
        req.file,

        {
          "Product Code": "productCode",

          "Product Name": "name",

          Category: "category",

          "Sub Category": "subCategory",

          Barcode: "barcode",

          "HSN Code": "hsnCode",

          Brand: "brand",

          Unit: "unit",

          "Purchase Price": "purchasePrice",

          "Selling Price": "sellingPrice",

          "Current Stock": "stock",

          "Minimum Stock": "minimumStock",

          "GST (%)": "tax",

          Status: "status",

          Description: "description",

          "Created At": "createdAt",

          "Updated At": "updatedAt",
        },

        transformProductRows,

        validateProductRows,

        {
          maxRows: 5000,

          requiredFields: [
            "productCode",

            "name",

            "unit",

            "purchasePrice",

            "sellingPrice",
          ],
        },
      );

      /* ------------------------------------------------------------------ */
      /* EXCEL VALIDATION ERRORS                                            */
      /* ------------------------------------------------------------------ */

      if (!result.success) {
        return res.status(400).json({
          success: false,

          message: "Excel validation failed.",

          errors: result.errors,

          summary: result.summary,
        });
      }

      if (result.rows.length === 0) {
        return res.status(400).json({
          success: false,

          message: "Excel file contains no Product records.",
        });
      }

      /* ------------------------------------------------------------------ */
      /* BUSINESS-SCOPED PRODUCT IMPORT                                     */
      /* ------------------------------------------------------------------ */

      const imported = await ProductService.bulkImport(
        result.rows,

        workspace,
      );

      /* ------------------------------------------------------------------ */
      /* IMPORT RESPONSE                                                    */
      /* ------------------------------------------------------------------ */

      const importedCount = imported.summary.imported;

      const skippedCount = imported.summary.skipped;

      if (importedCount === 0) {
        return res.status(400).json({
          success: false,

          message: "No Products were imported.",

          summary: imported,
        });
      }

      return res.status(201).json({
        success: true,

        message:
          skippedCount > 0
            ? "Products imported with skipped records."
            : "Products imported successfully.",

        summary: imported,
      });
    } catch (error) {
      return this.handleError(res, error);
    }
  };
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ProductController();
