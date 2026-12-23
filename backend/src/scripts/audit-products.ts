import mongoose, { Types } from "mongoose";

import { connectDatabase } from "../config/database.js";

/* ========================================================================== */
/* HELPERS                                                                    */
/* ========================================================================== */

function getId(value: unknown): string | null {
  if (value instanceof Types.ObjectId) {
    return value.toString();
  }

  if (typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value)) {
    return value.toLowerCase();
  }

  return null;
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validNumber(value: unknown, min = 0, max = Number.MAX_VALUE): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

function addDuplicate(
  map: Map<string, string[]>,
  key: string,
  productCode: string,
): void {
  const existing = map.get(key) ?? [];

  existing.push(productCode);

  map.set(key, existing);
}

function getDuplicates(map: Map<string, string[]>) {
  return Array.from(map.entries())
    .filter(([, products]) => products.length > 1)
    .map(([key, products]) => ({
      key,
      count: products.length,
      products: products.join(", "),
    }));
}

/* ========================================================================== */
/* PRODUCT AUDIT                                                              */
/* ========================================================================== */

async function auditProducts(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    /* ---------------------------------------------------------------------- */
    /* LOAD DATABASE RECORDS                                                  */
    /* ---------------------------------------------------------------------- */

    const [products, categories, subCategories, businesses, users, indexes] =
      await Promise.all([
        db.collection("products").find({}).toArray(),

        db.collection("categories").find({}).toArray(),

        db.collection("subcategories").find({}).toArray(),

        db.collection("businesses").find({}).toArray(),

        db.collection("users").find({}).toArray(),

        db.collection("products").indexes(),
      ]);

    /* ---------------------------------------------------------------------- */
    /* LOOKUP MAPS                                                            */
    /* ---------------------------------------------------------------------- */

    const categoryMap = new Map(
      categories.map((item) => [item._id.toString(), item]),
    );

    const subCategoryMap = new Map(
      subCategories.map((item) => [item._id.toString(), item]),
    );

    const businessMap = new Map(
      businesses.map((item) => [item._id.toString(), item]),
    );

    const userMap = new Map(users.map((item) => [item._id.toString(), item]));

    /* ---------------------------------------------------------------------- */
    /* DUPLICATE TRACKING                                                     */
    /* ---------------------------------------------------------------------- */

    const codeMap = new Map<string, string[]>();

    const barcodeMap = new Map<string, string[]>();

    const nameMap = new Map<string, string[]>();

    /* ---------------------------------------------------------------------- */
    /* SUMMARY COUNTERS                                                       */
    /* ---------------------------------------------------------------------- */

    const summary = {
      totalProducts: products.length,

      activeProducts: 0,

      inactiveProducts: 0,

      deletedProducts: 0,

      assignedBusiness: 0,

      missingBusiness: 0,

      invalidBusiness: 0,

      ownershipCandidates: 0,

      unresolvedOwnership: 0,

      ownershipConflicts: 0,

      missingCreator: 0,

      orphanCategories: 0,

      orphanSubCategories: 0,

      missingParentCategory: 0,

      invalidCategoryRelationship: 0,

      inactiveParentReferences: 0,

      invalidStock: 0,

      invalidMinimumStock: 0,

      invalidPurchasePrice: 0,

      invalidSellingPrice: 0,

      invalidTax: 0,

      missingProductCode: 0,

      missingProductName: 0,

      missingUnit: 0,

      missingIsDeleted: 0,

      missingDeletedAt: 0,

      missingDeletedBy: 0,
    };

    const results = [];

    /* ---------------------------------------------------------------------- */
    /* AUDIT EACH PRODUCT                                                     */
    /* ---------------------------------------------------------------------- */

    for (const product of products) {
      const issues: string[] = [];

      const productCode =
        typeof product.productCode === "string" && product.productCode.trim()
          ? product.productCode
          : product._id.toString();

      const businessId = getId(product.businessId);

      const categoryId = getId(product.category);

      const subCategoryId = getId(product.subCategory);

      const creatorId = getId(product.createdBy);

      const category = categoryId ? categoryMap.get(categoryId) : undefined;

      const subCategory = subCategoryId
        ? subCategoryMap.get(subCategoryId)
        : undefined;

      const creator = creatorId ? userMap.get(creatorId) : undefined;

      /* ------------------------------------------------------------------ */
      /* PRODUCT STATUS                                                      */
      /* ------------------------------------------------------------------ */

      if (product.isActive === true) {
        summary.activeProducts++;
      }

      if (product.isActive === false) {
        summary.inactiveProducts++;
      }

      if (product.isDeleted === true) {
        summary.deletedProducts++;
      }

      /* ------------------------------------------------------------------ */
      /* EXISTING BUSINESS                                                   */
      /* ------------------------------------------------------------------ */

      if (product.businessId == null) {
        summary.missingBusiness++;

        issues.push("MISSING_BUSINESS");
      } else if (
        !businessId ||
        !businessMap.has(businessId) ||
        !(product.businessId instanceof Types.ObjectId)
      ) {
        summary.invalidBusiness++;

        issues.push("INVALID_BUSINESS");
      } else {
        summary.assignedBusiness++;
      }

      /* ------------------------------------------------------------------ */
      /* CREATOR VALIDATION                                                  */
      /* ------------------------------------------------------------------ */

      if (!creator) {
        summary.missingCreator++;

        issues.push("MISSING_CREATOR");
      }

      /* ------------------------------------------------------------------ */
      /* CATEGORY VALIDATION                                                 */
      /* ------------------------------------------------------------------ */

      if (product.category != null && !category) {
        summary.orphanCategories++;

        issues.push("ORPHAN_CATEGORY");
      }

      if (product.subCategory != null && !subCategory) {
        summary.orphanSubCategories++;

        issues.push("ORPHAN_SUB_CATEGORY");
      }

      if (subCategory && !categoryId) {
        summary.missingParentCategory++;

        issues.push("MISSING_PARENT_CATEGORY");
      }

      if (
        category &&
        subCategory &&
        getId(subCategory.category) !== categoryId
      ) {
        summary.invalidCategoryRelationship++;

        issues.push("INVALID_CATEGORY_RELATIONSHIP");
      }

      if (category?.isActive === false || subCategory?.isActive === false) {
        summary.inactiveParentReferences++;

        issues.push("INACTIVE_PARENT_REFERENCE");
      }

      /* ------------------------------------------------------------------ */
      /* OWNERSHIP EVIDENCE                                                  */
      /* ------------------------------------------------------------------ */

      const categoryBusinessId = getId(category?.businessId);

      const subCategoryBusinessId = getId(subCategory?.businessId);

      const creatorBusinesses = creator
        ? businesses.filter((business) => {
            const ownerId = getId(business.owner);

            if (!ownerId) {
              return false;
            }

            if (creator.role === "OWNER") {
              return ownerId === creatorId;
            }

            return (
              creator.isOwner === false && getId(creator.owner) === ownerId
            );
          })
        : [];

      const creatorBusinessIds = creatorBusinesses.map((business) =>
        business._id.toString(),
      );

      const evidence = new Set<string>();

      if (businessId) {
        evidence.add(businessId);
      }

      if (categoryBusinessId) {
        evidence.add(categoryBusinessId);
      }

      if (subCategoryBusinessId) {
        evidence.add(subCategoryBusinessId);
      }

      if (creatorBusinessIds.length === 1) {
        evidence.add(creatorBusinessIds[0]);
      }

      const evidenceIds = Array.from(evidence);

      const candidateBusinessId =
        evidenceIds.length === 1 ? evidenceIds[0] : null;

      const candidateBusiness = candidateBusinessId
        ? businessMap.get(candidateBusinessId)
        : undefined;

      const creatorAuthorized = Boolean(
        candidateBusinessId && creatorBusinessIds.includes(candidateBusinessId),
      );

      const invalidParentOwnership = Boolean(
        (category &&
          (!categoryBusinessId || !businessMap.has(categoryBusinessId))) ||
        (subCategory &&
          (!subCategoryBusinessId || !businessMap.has(subCategoryBusinessId))),
      );

      const ownershipConflict =
        evidenceIds.length > 1 ||
        invalidParentOwnership ||
        Boolean(candidateBusinessId && creator && !creatorAuthorized);

      if (ownershipConflict) {
        summary.ownershipConflicts++;

        issues.push("OWNERSHIP_CONFLICT");
      }

      let ownershipStatus = "UNRESOLVED";

      if (ownershipConflict) {
        ownershipStatus = "CONFLICT";
      } else if (
        businessId &&
        businessMap.has(businessId) &&
        product.businessId instanceof Types.ObjectId &&
        creatorAuthorized
      ) {
        ownershipStatus = "ASSIGNED";
      } else if (
        product.businessId == null &&
        candidateBusiness &&
        creatorAuthorized
      ) {
        ownershipStatus = "CANDIDATE";

        summary.ownershipCandidates++;
      }

      if (ownershipStatus === "UNRESOLVED") {
        summary.unresolvedOwnership++;

        issues.push("UNRESOLVED_OWNERSHIP");
      }

      /* ------------------------------------------------------------------ */
      /* INVENTORY VALIDATION                                                */
      /* ------------------------------------------------------------------ */

      if (!validNumber(product.stock)) {
        summary.invalidStock++;

        issues.push("INVALID_STOCK");
      }

      if (!validNumber(product.minimumStock)) {
        summary.invalidMinimumStock++;

        issues.push("INVALID_MINIMUM_STOCK");
      }

      if (!validNumber(product.purchasePrice)) {
        summary.invalidPurchasePrice++;

        issues.push("INVALID_PURCHASE_PRICE");
      }

      if (!validNumber(product.sellingPrice)) {
        summary.invalidSellingPrice++;

        issues.push("INVALID_SELLING_PRICE");
      }

      if (!validNumber(product.tax, 0, 100)) {
        summary.invalidTax++;

        issues.push("INVALID_TAX");
      }

      /* ------------------------------------------------------------------ */
      /* REQUIRED FIELDS                                                     */
      /* ------------------------------------------------------------------ */

      if (!normalize(product.productCode)) {
        summary.missingProductCode++;

        issues.push("MISSING_PRODUCT_CODE");
      }

      if (!normalize(product.name)) {
        summary.missingProductName++;

        issues.push("MISSING_PRODUCT_NAME");
      }

      if (!normalize(product.unit)) {
        summary.missingUnit++;

        issues.push("MISSING_UNIT");
      }

      /* ------------------------------------------------------------------ */
      /* SOFT DELETE FIELDS                                                  */
      /* ------------------------------------------------------------------ */

      if (product.isDeleted === undefined) {
        summary.missingIsDeleted++;

        issues.push("MISSING_IS_DELETED");
      }

      if (product.deletedAt === undefined) {
        summary.missingDeletedAt++;
      }

      if (product.deletedBy === undefined) {
        summary.missingDeletedBy++;
      }

      /* ------------------------------------------------------------------ */
      /* DUPLICATE TRACKING                                                  */
      /* ------------------------------------------------------------------ */

      const scope = candidateBusinessId ?? "UNRESOLVED";

      const normalizedCode = normalize(product.productCode);

      const normalizedBarcode = normalize(product.barcode);

      const normalizedName = normalize(product.name);

      if (normalizedCode) {
        addDuplicate(codeMap, `${scope}|${normalizedCode}`, productCode);
      }

      if (normalizedBarcode) {
        addDuplicate(barcodeMap, `${scope}|${normalizedBarcode}`, productCode);
      }

      if (normalizedName) {
        addDuplicate(
          nameMap,
          JSON.stringify([scope, categoryId, subCategoryId, normalizedName]),
          productCode,
        );
      }

      /* ------------------------------------------------------------------ */
      /* AUDIT RESULT                                                        */
      /* ------------------------------------------------------------------ */

      results.push({
        productId: product._id.toString(),

        productCode,

        name: product.name ?? "MISSING",

        business: businessId
          ? (businessMap.get(businessId)?.name ?? "INVALID")
          : "MISSING",

        candidateBusiness: candidateBusiness?.name ?? "UNRESOLVED",

        ownershipStatus,

        category:
          category?.name ?? (product.category != null ? "ORPHAN" : "NONE"),

        subCategory:
          subCategory?.name ??
          (product.subCategory != null ? "ORPHAN" : "NONE"),

        stock: product.stock,

        isActive: product.isActive,

        isDeleted: product.isDeleted ?? "MISSING",

        issues: issues.join(", ") || "NONE",
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DUPLICATE RESULTS                                                      */
    /* ---------------------------------------------------------------------- */

    const duplicateCodes = getDuplicates(codeMap);

    const duplicateBarcodes = getDuplicates(barcodeMap);

    const duplicateNames = getDuplicates(nameMap);

    /* ---------------------------------------------------------------------- */
    /* DISPLAY RESULTS                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nPRODUCT OWNERSHIP AUDIT\n");

    console.table(results);

    console.log("\nPRODUCT AUDIT SUMMARY\n");

    console.table({
      ...summary,

      duplicateCodeGroups: duplicateCodes.length,

      duplicateBarcodeGroups: duplicateBarcodes.length,

      duplicateNameGroups: duplicateNames.length,
    });

    console.log("\nDUPLICATE PRODUCT CODES\n");

    console.table(duplicateCodes);

    console.log("\nDUPLICATE BARCODES\n");

    console.table(duplicateBarcodes);

    console.log("\nDUPLICATE PRODUCT NAMES\n");

    console.table(duplicateNames);

    /* ---------------------------------------------------------------------- */
    /* EXISTING INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    console.log("\nPRODUCT DATABASE INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,

        key: JSON.stringify(index.key),

        unique: index.unique ?? false,

        sparse: index.sparse ?? false,

        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nCOLLECTION SUMMARY\n");

    console.table({
      products: products.length,

      categories: categories.length,

      subCategories: subCategories.length,

      businesses: businesses.length,

      users: users.length,

      productIndexes: indexes.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditProducts().catch((error: unknown) => {
  console.error("\nPRODUCT AUDIT FAILED:", error);

  process.exitCode = 1;
});
