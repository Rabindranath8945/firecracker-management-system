import type { ProductExcelRow } from "../../../common/excel/types/excel-row.types.js";

/* ========================================================================== */
/* IMPORT ERROR                                                               */
/* ========================================================================== */

export interface ProductImportError {
  row: number;

  field: string;

  message: string;
}

/* ========================================================================== */
/* PRODUCT EXCEL VALIDATOR                                                    */
/* ========================================================================== */

export function validateProductRows(
  rows: ProductExcelRow[],
): ProductImportError[] {
  const errors: ProductImportError[] = [];

  const productCodes = new Set<string>();

  const barcodes = new Set<string>();

  const productNames = new Set<string>();

  rows.forEach((row, index) => {
    const rowNumber = index + 2;

    /* -------------------------------------------------------------------- */
    /* ERROR HELPER                                                         */
    /* -------------------------------------------------------------------- */

    const addError = (field: string, message: string) => {
      errors.push({
        row: rowNumber,

        field,

        message,
      });
    };

    /* -------------------------------------------------------------------- */
    /* NUMBER VALIDATION                                                    */
    /* -------------------------------------------------------------------- */

    const validateNumber = (
      field: string,
      value: unknown,
      label: string,
      max = Number.MAX_VALUE,
    ) => {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        addError(field, `${label} must be a valid number.`);

        return;
      }

      if (value < 0 || value > max) {
        addError(
          field,

          max === Number.MAX_VALUE
            ? `${label} cannot be negative.`
            : `${label} must be between 0 and ${max}.`,
        );
      }
    };

    /* -------------------------------------------------------------------- */
    /* OPTIONAL TEXT VALIDATION                                             */
    /* -------------------------------------------------------------------- */

    const validateOptionalText = (
      field: string,
      value: unknown,
      label: string,
      maxLength: number,
    ) => {
      if (value === undefined) {
        return;
      }

      if (typeof value !== "string") {
        addError(field, `${label} must be text.`);

        return;
      }

      if (value.length > maxLength) {
        addError(
          field,

          `${label} cannot exceed ${maxLength} characters.`,
        );
      }
    };

    /* -------------------------------------------------------------------- */
    /* PRODUCT CODE                                                         */
    /* -------------------------------------------------------------------- */

    if (typeof row.productCode !== "string" || !row.productCode.trim()) {
      addError(
        "productCode",

        "Product Code is required.",
      );
    } else {
      const code = row.productCode.trim().toUpperCase();

      if (code.length > 30) {
        addError(
          "productCode",

          "Product Code cannot exceed 30 characters.",
        );
      }

      if (productCodes.has(code)) {
        addError(
          "productCode",

          "Duplicate Product Code in Excel file.",
        );
      } else {
        productCodes.add(code);
      }
    }

    /* -------------------------------------------------------------------- */
    /* PRODUCT NAME                                                         */
    /* -------------------------------------------------------------------- */

    if (typeof row.name !== "string" || row.name.trim().length < 2) {
      addError(
        "name",

        "Product Name must contain at least 2 characters.",
      );
    } else if (row.name.length > 150) {
      addError(
        "name",

        "Product Name cannot exceed 150 characters.",
      );
    }

    /* -------------------------------------------------------------------- */
    /* CATEGORY AND SUBCATEGORY                                             */
    /* -------------------------------------------------------------------- */

    validateOptionalText("category", row.category, "Category", 150);

    validateOptionalText("subCategory", row.subCategory, "Subcategory", 150);

    if (row.subCategory && !row.category) {
      addError(
        "category",

        "Category is required when Subcategory is supplied.",
      );
    }

    /* -------------------------------------------------------------------- */
    /* DUPLICATE PRODUCT NAME                                               */
    /* -------------------------------------------------------------------- */

    if (typeof row.name === "string" && row.name.trim()) {
      const nameKey = JSON.stringify([
        typeof row.category === "string"
          ? row.category.trim().toLowerCase()
          : "",

        typeof row.subCategory === "string"
          ? row.subCategory.trim().toLowerCase()
          : "",

        row.name.trim().toLowerCase(),
      ]);

      if (productNames.has(nameKey)) {
        addError(
          "name",

          "Duplicate Product Name in the same Category and Subcategory.",
        );
      } else {
        productNames.add(nameKey);
      }
    }

    /* -------------------------------------------------------------------- */
    /* BARCODE                                                              */
    /* -------------------------------------------------------------------- */

    validateOptionalText("barcode", row.barcode, "Barcode", 100);

    if (typeof row.barcode === "string" && row.barcode.trim()) {
      const barcode = row.barcode.trim();

      if (barcodes.has(barcode)) {
        addError(
          "barcode",

          "Duplicate Barcode in Excel file.",
        );
      } else {
        barcodes.add(barcode);
      }
    }

    /* -------------------------------------------------------------------- */
    /* HSN CODE AND BRAND                                                   */
    /* -------------------------------------------------------------------- */

    validateOptionalText("hsnCode", row.hsnCode, "HSN Code", 30);

    validateOptionalText("brand", row.brand, "Brand", 100);

    /* -------------------------------------------------------------------- */
    /* UNIT                                                                 */
    /* -------------------------------------------------------------------- */

    if (typeof row.unit !== "string" || !row.unit.trim()) {
      addError(
        "unit",

        "Product Unit is required.",
      );
    } else if (row.unit.length > 30) {
      addError(
        "unit",

        "Product Unit cannot exceed 30 characters.",
      );
    }

    /* -------------------------------------------------------------------- */
    /* PRICING                                                              */
    /* -------------------------------------------------------------------- */

    validateNumber("purchasePrice", row.purchasePrice, "Purchase Price");

    validateNumber("sellingPrice", row.sellingPrice, "Selling Price");

    /* -------------------------------------------------------------------- */
    /* INVENTORY                                                            */
    /* -------------------------------------------------------------------- */

    validateNumber("stock", row.stock, "Stock");

    validateNumber("minimumStock", row.minimumStock, "Minimum Stock");

    /* -------------------------------------------------------------------- */
    /* GST                                                                  */
    /* -------------------------------------------------------------------- */

    if (row.tax !== undefined) {
      validateNumber("tax", row.tax, "GST", 100);
    }

    /* -------------------------------------------------------------------- */
    /* DESCRIPTION                                                          */
    /* -------------------------------------------------------------------- */

    validateOptionalText("description", row.description, "Description", 2000);

    /* -------------------------------------------------------------------- */
    /* STATUS                                                               */
    /* -------------------------------------------------------------------- */

    if (typeof row.isActive !== "boolean") {
      addError(
        "isActive",

        "Invalid Product Status. Use Active or Inactive.",
      );
    }
  });

  return errors;
}
