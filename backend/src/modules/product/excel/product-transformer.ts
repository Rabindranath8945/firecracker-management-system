import type { ProductExcelRow } from "../../../common/excel/types/excel-row.types.js";

/* ========================================================================== */
/* TEXT NORMALIZATION                                                         */
/* ========================================================================== */

function normalizeText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") {
    return "";
  }

  return String(value).trim();
}

/* ========================================================================== */
/* OPTIONAL TEXT                                                              */
/* ========================================================================== */

function normalizeOptionalText(value: unknown): string | undefined {
  const text = normalizeText(value);

  return text || undefined;
}

/* ========================================================================== */
/* EMPTY VALUE CHECK                                                          */
/* ========================================================================== */

function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  );
}

/* ========================================================================== */
/* NUMERIC NORMALIZATION                                                      */
/* ========================================================================== */

function normalizeNumber(value: unknown, defaultValue = Number.NaN): number {
  if (isEmptyValue(value)) {
    return defaultValue;
  }

  if (typeof value !== "number" && typeof value !== "string") {
    return Number.NaN;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : Number.NaN;
}

/* ========================================================================== */
/* OPTIONAL NUMERIC NORMALIZATION                                             */
/* ========================================================================== */

function normalizeOptionalNumber(value: unknown): number | undefined {
  if (isEmptyValue(value)) {
    return undefined;
  }

  return normalizeNumber(value);
}

/* ========================================================================== */
/* STATUS NORMALIZATION                                                       */
/* ========================================================================== */

function normalizeStatus(value: unknown): boolean | undefined {
  if (isEmptyValue(value)) {
    return true;
  }

  if (typeof value === "boolean") {
    return value;
  }

  const status = normalizeText(value).toLowerCase();

  switch (status) {
    case "active":
    case "true":
    case "yes":
    case "1":
      return true;

    case "inactive":
    case "false":
    case "no":
    case "0":
      return false;

    default:
      return undefined;
  }
}

/* ========================================================================== */
/* PRODUCT EXCEL TRANSFORMER                                                  */
/* ========================================================================== */

export function transformProductRows(
  rows: Record<string, unknown>[],
): ProductExcelRow[] {
  return rows.map((row) => {
    const statusValue = isEmptyValue(row.status) ? row.isActive : row.status;

    const product: ProductExcelRow = {
      /* ------------------------------------------------------------------ */
      /* PRODUCT INFORMATION                                                */
      /* ------------------------------------------------------------------ */

      productCode: normalizeText(row.productCode).toUpperCase(),

      name: normalizeText(row.name),

      category: normalizeOptionalText(row.category),

      subCategory: normalizeOptionalText(row.subCategory),

      barcode: normalizeOptionalText(row.barcode),

      hsnCode: normalizeOptionalText(row.hsnCode)?.toUpperCase(),

      brand: normalizeOptionalText(row.brand),

      unit: normalizeText(row.unit).toUpperCase(),

      /* ------------------------------------------------------------------ */
      /* PRICING                                                            */
      /* ------------------------------------------------------------------ */

      purchasePrice: normalizeNumber(row.purchasePrice),

      sellingPrice: normalizeNumber(row.sellingPrice),

      /* ------------------------------------------------------------------ */
      /* INVENTORY                                                          */
      /* ------------------------------------------------------------------ */

      stock: normalizeNumber(row.stock, 0),

      minimumStock: normalizeNumber(row.minimumStock, 0),

      /* ------------------------------------------------------------------ */
      /* GST                                                                */
      /* ------------------------------------------------------------------ */

      tax: normalizeOptionalNumber(row.tax),

      /* ------------------------------------------------------------------ */
      /* ADDITIONAL INFORMATION                                             */
      /* ------------------------------------------------------------------ */

      description: normalizeOptionalText(row.description),

      image: normalizeOptionalText(row.image),

      /* ------------------------------------------------------------------ */
      /* STATUS                                                             */
      /* ------------------------------------------------------------------ */

      isActive: normalizeStatus(statusValue),
    };

    return product;
  });
}
