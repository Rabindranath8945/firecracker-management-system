import mongoose from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { BACKUP_COLLECTIONS } from "../constants/backup.constants.js";
import type {
  BackupPayload,
  CollectionName,
  RecordDocument,
} from "../interfaces/backup.interface.js";

const BSON = mongoose.mongo.BSON;
function reject(message: string): never {
  throw new ApiError(409, "Recovery validation: " + message);
}
function id(value: unknown): string {
  if (!(value instanceof BSON.ObjectId)) reject("Expected a BSON ObjectId.");
  return value.toHexString();
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    reject("Missing required unique field.");
  return value;
}
function asDocument(value: unknown): RecordDocument {
  if (
    !value ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    reject("Invalid embedded record.");
  return value as RecordDocument;
}

// Compare identity and relationships only; never recalculate historical values.
export function validateRecoveryDependencies(
  payload: BackupPayload,
): Set<string> {
  const records = payload.collections;
  const maps = new Map<CollectionName, Map<string, RecordDocument>>();
  const authors = new Set<string>();
  for (const name of BACKUP_COLLECTIONS) {
    maps.set(name, new Map(records[name].map((row) => [id(row._id), row])));
    for (const row of records[name]) {
      authors.add(id(row.createdBy));
      for (const field of ["updatedBy", "deletedBy"]) {
        if (row[field] != null) authors.add(id(row[field]));
      }
    }
  }
  const lookup = (name: CollectionName, value: unknown, optional = false) => {
    if (value == null && optional) return undefined;
    const found = maps.get(name)?.get(id(value));
    if (!found) reject("Missing same-business dependency in " + name + ".");
    return found;
  };
  const unique = (
    name: CollectionName,
    key: (row: RecordDocument) => unknown[],
  ) => {
    const seen = new Set<string>();
    for (const row of records[name]) {
      const k = JSON.stringify(key(row));
      if (seen.has(k)) reject("Duplicate business key in " + name + ".");
      seen.add(k);
    }
  };
  const optionalId = (v: unknown) => (v == null ? null : id(v));
  const uniqueString = (name: CollectionName, field: string) =>
    unique(name, (row) => [text(row[field])]);
  uniqueString("categories", "categoryCode");
  uniqueString("categories", "name");
  uniqueString("subcategories", "subCategoryCode");
  unique("subcategories", (row) => [id(row.category), text(row.name)]);
  uniqueString("products", "productCode");
  unique("products", (row) => [
    optionalId(row.category),
    optionalId(row.subCategory),
    text(row.name),
  ]);
  const barcodes = new Set<string>();
  for (const row of records.products) {
    if (row.barcode != null && typeof row.barcode !== "string")
      reject("Invalid barcode.");
    if (typeof row.barcode === "string" && row.barcode !== "") {
      if (barcodes.has(row.barcode)) reject("Duplicate barcode.");
      barcodes.add(row.barcode);
    }
  }
  uniqueString("customers", "customerCode");
  uniqueString("customers", "mobile");
  uniqueString("suppliers", "supplierCode");
  uniqueString("sales", "saleNo");
  uniqueString("sales", "invoiceNo");
  uniqueString("purchases", "purchaseNo");
  uniqueString("purchases", "invoiceNo");
  uniqueString("expenses", "expenseNo");

  const checkCategoryPair = (row: RecordDocument) => {
    lookup("categories", row.category, true);
    const sub = lookup("subcategories", row.subCategory, true);
    if (sub && (row.category == null || id(sub.category) !== id(row.category)))
      reject("Subcategory does not belong to category.");
  };
  for (const row of records.subcategories) lookup("categories", row.category);
  for (const row of records.products) checkCategoryPair(row);
  for (const name of ["sales", "purchases"] as const) {
    for (const row of records[name]) {
      if (name === "sales") lookup("customers", row.customer, true);
      else lookup("suppliers", row.supplier);
      if (!Array.isArray(row.items) || !row.items.length)
        reject("Missing transaction items.");
      for (const raw of row.items) {
        const item = asDocument(raw);
        lookup("products", item.product);
        if (name === "sales") checkCategoryPair(item);
      }
    }
  }
  for (const row of records.customerpayments) {
    lookup("customers", row.customer);
    const sale = lookup("sales", row.referenceSale, true);
    if (
      sale &&
      (sale.customer == null || id(sale.customer) !== id(row.customer))
    )
      reject("Customer payment does not match sale customer.");
  }
  for (const row of records.supplierpayments) {
    lookup("suppliers", row.supplier);
    const purchase = lookup("purchases", row.referencePurchase, true);
    if (purchase && id(purchase.supplier) !== id(row.supplier))
      reject("Supplier payment does not match purchase supplier.");
  }
  for (const row of records.stocktransactions) {
    lookup("products", row.product);
    let transaction: RecordDocument | undefined;
    switch (row.type) {
      case "SALE":
      case "SALE_RETURN":
        transaction = lookup("sales", row.referenceId);
        break;
      case "PURCHASE":
      case "PURCHASE_RETURN":
        transaction = lookup("purchases", row.referenceId);
        break;
      case "OPENING":
      case "ADJUSTMENT":
        if (row.referenceId != null)
          reject("Unsupported opening/adjustment reference.");
        break;
      default:
        reject("Unsupported stock transaction type.");
    }
    if (
      transaction &&
      !(transaction.items as unknown[]).some(
        (item) => id(asDocument(item).product) === id(row.product),
      )
    )
      reject("Stock movement product missing from referenced transaction.");
  }
  return authors;
}
