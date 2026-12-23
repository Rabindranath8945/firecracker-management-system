import type { Express } from "express";

import ProductService from "../../product/services/product.service.js";

import {
  excelService,
  ExcelServiceError,
} from "../../../common/excel/index.js";

import type { ExcelColumn } from "../../../common/excel/index.js";

import type { ProductExcelRow } from "../../../common/excel/types/excel-row.types.js";

import { transformProductRows } from "../../product/excel/product-transformer.js";

import { validateProductRows } from "../../product/excel/product-validator.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type { ImportResult } from "../types/import-export.types.js";

/* ========================================================================== */
/* PRODUCT EXPORT ROW                                                         */
/* ========================================================================== */

interface ProductExportRow {
  productCode: string;
  name: string;
  barcode: string;
  category: string;
  subCategory: string;
  purchasePrice: number;
  sellingPrice: number;
  stock: number;
  minimumStock: number;
  unit: string;
  brand: string;
  hsnCode: string;
  tax: number;
  description: string;
  isActive: boolean;
}

/* ========================================================================== */
/* EXCEL COLUMNS                                                              */
/* ========================================================================== */

const PRODUCT_COLUMNS: ExcelColumn[] = [
  {
    header: "productCode",
    key: "productCode",
    width: 20,
    type: "string",
  },
  {
    header: "name",
    key: "name",
    width: 35,
    type: "string",
  },
  {
    header: "barcode",
    key: "barcode",
    width: 22,
    type: "string",
  },
  {
    header: "category",
    key: "category",
    width: 25,
    type: "string",
  },
  {
    header: "subCategory",
    key: "subCategory",
    width: 25,
    type: "string",
  },
  {
    header: "purchasePrice",
    key: "purchasePrice",
    width: 18,
    type: "currency",
  },
  {
    header: "sellingPrice",
    key: "sellingPrice",
    width: 18,
    type: "currency",
  },
  {
    header: "stock",
    key: "stock",
    width: 15,
    type: "number",
  },
  {
    header: "minimumStock",
    key: "minimumStock",
    width: 18,
    type: "number",
  },
  {
    header: "unit",
    key: "unit",
    width: 12,
    type: "string",
  },
  {
    header: "brand",
    key: "brand",
    width: 20,
    type: "string",
  },
  {
    header: "hsnCode",
    key: "hsnCode",
    width: 18,
    type: "string",
  },
  {
    header: "tax",
    key: "tax",
    width: 12,
    type: "number",
  },
  {
    header: "description",
    key: "description",
    width: 40,
    type: "string",
  },
  {
    header: "isActive",
    key: "isActive",
    width: 15,
  },
];

/* ========================================================================== */
/* IMPORT COLUMN MAPPING                                                      */
/* ========================================================================== */

const PRODUCT_COLUMN_MAPPING: Record<string, string> = {
  productCode: "productCode",
  name: "name",
  barcode: "barcode",
  category: "category",
  subCategory: "subCategory",
  purchasePrice: "purchasePrice",
  sellingPrice: "sellingPrice",
  stock: "stock",
  minimumStock: "minimumStock",
  unit: "unit",
  brand: "brand",
  hsnCode: "hsnCode",
  tax: "tax",
  description: "description",
  isActive: "isActive",
};

/* ========================================================================== */
/* SERVICE                                                                    */
/* ========================================================================== */

class ProductImportExportService {
  /* ------------------------------------------------------------------------ */
  /* REFERENCE NAME                                                           */
  /* ------------------------------------------------------------------------ */

  private getReferenceName(reference: unknown): string {
    if (
      reference &&
      typeof reference === "object" &&
      "name" in reference &&
      typeof reference.name === "string"
    ) {
      return reference.name;
    }

    return "";
  }

  /* ------------------------------------------------------------------------ */
  /* EXPORT PRODUCTS                                                          */
  /* ------------------------------------------------------------------------ */

  async exportProducts(workspace: BusinessWorkspace): Promise<Buffer> {
    const products = await ProductService.exportProducts(
      {
        page: 1,
        limit: 100,
        sort: "NAME_ASC",
        isActive: true,
      },
      workspace,
    );

    const rows: ProductExportRow[] = products.map((product) => ({
      productCode: product.productCode,

      name: product.name,

      barcode: product.barcode ?? "",

      category: this.getReferenceName(product.category),

      subCategory: this.getReferenceName(product.subCategory),

      purchasePrice: product.purchasePrice,

      sellingPrice: product.sellingPrice,

      stock: product.stock,

      minimumStock: product.minimumStock,

      unit: product.unit,

      brand: product.brand ?? "",

      hsnCode: product.hsnCode ?? "",

      tax: product.tax,

      description: product.description ?? "",

      isActive: product.isActive,
    }));

    return excelService.export<ProductExportRow>({
      fileName: "products.xlsx",

      sheetName: "Products",

      columns: PRODUCT_COLUMNS,

      data: rows,
    });
  }

  /* ------------------------------------------------------------------------ */
  /* IMPORT PRODUCTS                                                          */
  /* ------------------------------------------------------------------------ */

  async importProducts(
    workspace: BusinessWorkspace,

    file: Express.Multer.File,
  ): Promise<ImportResult> {
    if (!file) {
      throw new ExcelServiceError(400, "Excel file is required.");
    }

    /* ---------------------------------------------------------------------- */
    /* PARSE AND VALIDATE EXCEL                                               */
    /* ---------------------------------------------------------------------- */

    const result = await excelService.import<ProductExcelRow>(
      file,

      PRODUCT_COLUMN_MAPPING,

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

    /* ---------------------------------------------------------------------- */
    /* VALIDATION FAILURE                                                     */
    /* ---------------------------------------------------------------------- */

    if (!result.success) {
      return {
        entity: "PRODUCT",

        total: result.totalRows,

        imported: 0,

        skipped: 0,

        failed: result.totalRows,

        errors: result.errors.map((error) => ({
          row: error.row,

          field: error.field,

          message: error.message,
        })),
      };
    }

    /* ---------------------------------------------------------------------- */
    /* BUSINESS-SCOPED PRODUCT IMPORT                                         */
    /* ---------------------------------------------------------------------- */

    const imported = await ProductService.bulkImport(
      result.rows,

      workspace,
    );

    /* ---------------------------------------------------------------------- */
    /* PRESERVE LEGACY RESPONSE STRUCTURE                                     */
    /* ---------------------------------------------------------------------- */

    return {
      entity: "PRODUCT",

      total: imported.summary.total,

      imported: imported.summary.imported,

      skipped: imported.summary.skipped,

      failed: 0,

      errors: imported.errors.map((error) => ({
        row: error.row,

        message: error.message,
      })),
    };
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ProductImportExportService();
