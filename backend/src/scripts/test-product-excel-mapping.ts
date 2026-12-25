import { mapExcelRows } from "../common/excel/importers/excel-mapper.js";
import { PRODUCT_COLUMN_MAPPING } from "../modules/product/excel/product-column-mapping.js";
import { transformProductRows } from "../modules/product/excel/product-transformer.js";
import { validateProductRows } from "../modules/product/excel/product-validator.js";
const required = [
  "productCode",
  "name",
  "unit",
  "purchasePrice",
  "sellingPrice",
];
const canonical = {
  productCode: "P001",
  name: "Test product",
  unit: "PCS",
  purchasePrice: 10,
  sellingPrice: 15,
  stock: 3,
  isActive: false,
};
const friendly = {
  "Product Code": "P001",
  "Product Name": "Test product",
  Unit: "PCS",
  "Purchase Price": 10,
  "Selling Price": 15,
  "Current Stock": 3,
  Status: "INACTIVE",
};
const parse = (row: Record<string, unknown>) =>
  transformProductRows(mapExcelRows([row], PRODUCT_COLUMN_MAPPING, required));
const a = parse(canonical),
  b = parse(friendly);
if (
  JSON.stringify(a) !== JSON.stringify(b) ||
  validateProductRows(a).length ||
  a[0]?.isActive !== false
)
  throw new Error("Format compatibility failed");
for (const row of [
  { ...canonical, "Product Code": "P002" },
  { ...canonical, productCode: undefined, name: "Test", unit: "PCS" },
]) {
  if ("Product Code" in row) {
    let rejected = false;
    try {
      parse(row);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("Ambiguous aliases accepted");
  } else if (!validateProductRows(parse(row)).length)
    throw new Error("Missing value accepted");
}
let missing = false;
try {
  parse({ name: "Test" });
} catch {
  missing = true;
}
if (!missing) throw new Error("Missing required header accepted");
console.log("ALL PRODUCT EXCEL MAPPING TESTS PASSED — NO DATABASE CONNECTION");
