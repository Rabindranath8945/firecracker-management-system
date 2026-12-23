import mongoose, { Types } from "mongoose";

import { env } from "../config/env.js";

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

function validPrefix(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^[A-Z0-9][A-Z0-9_-]{0,19}$/i.test(value.trim())
  );
}

function validGST(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
}

function validCounter(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

const NUMBERING_FIELDS = [
  "product",
  "customer",
  "supplier",
  "purchase",
  "sale",
  "expense",
] as const;

/* ========================================================================== */
/* AUDIT                                                                      */
/* ========================================================================== */

async function auditPurchaseSettings(): Promise<void> {
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    console.log("\nDATABASE CONNECTED — READ-ONLY AUDIT\n");

    /* ---------------------------------------------------------------------- */
    /* COLLECTIONS                                                            */
    /* ---------------------------------------------------------------------- */

    const collections = await db
      .listCollections({}, { nameOnly: true })
      .toArray();

    const collectionNames = new Set(
      collections.map((collection) => collection.name),
    );

    const requiredCollections = ["businesses", "users", "settings"];

    for (const name of requiredCollections) {
      if (!collectionNames.has(name)) {
        console.log(`MISSING COLLECTION: ${name}`);

        throw new Error("Required collection unavailable.");
      }
    }

    /* ---------------------------------------------------------------------- */
    /* LOAD RECORDS                                                           */
    /* ---------------------------------------------------------------------- */

    const [businesses, users, settings] = await Promise.all([
      db
        .collection("businesses")
        .find({})
        .project({
          _id: 1,
          businessId: 1,
          name: 1,
          owner: 1,
          isActive: 1,
          status: 1,
        })
        .toArray(),

      db
        .collection("users")
        .find({})
        .project({
          _id: 1,
          role: 1,
          owner: 1,
          isOwner: 1,
          isActive: 1,
          status: 1,
        })
        .toArray(),

      db
        .collection("settings")
        .find({})
        .project({
          _id: 1,
          "users.businessId": 1,
          createdBy: 1,
          isActive: 1,
          tax: 1,
          numbering: 1,
          "invoice.prefix": 1,
          "invoice.nextNumber": 1,
          dataManagement: 1,
          "system.decimalPlaces": 1,
        })
        .toArray(),
    ]);

    const userMap = new Map(users.map((user) => [user._id.toString(), user]));

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    const summary = {
      totalBusinesses: businesses.length,
      totalUsers: users.length,
      totalSettings: settings.length,

      activeBusinesses: 0,
      inactiveBusinesses: 0,

      missingBusinessIdentifier: 0,
      duplicateBusinessIdentifierGroups: 0,

      missingBusinessOwner: 0,
      invalidBusinessOwnerType: 0,
      inactiveBusinessOwner: 0,

      missingSettings: 0,
      missingActiveSettings: 0,
      multipleActiveSettings: 0,

      orphanSettings: 0,
      ambiguousSettingsBusiness: 0,
      invalidSettingsOwnerType: 0,
      settingsOwnerMismatch: 0,

      invalidGST: 0,
      invalidGSTStatus: 0,
      invalidTaxType: 0,

      invalidNumberingPrefixes: 0,
      invalidInvoicePrefix: 0,
      invalidInvoiceCounter: 0,

      invalidImportPermission: 0,
      invalidExportPermission: 0,
      invalidBackupPermission: 0,

      invalidDecimalPlaces: 0,
      invalidSettingsStatus: 0,

      settingsWithIssues: 0,
    };

    /* ---------------------------------------------------------------------- */
    /* BUSINESS IDENTIFIER MAP                                                */
    /* ---------------------------------------------------------------------- */

    const businessIdentifierMap = new Map<string, string[]>();

    for (const business of businesses) {
      if (
        typeof business.businessId !== "string" ||
        !business.businessId.trim()
      ) {
        continue;
      }

      const key = business.businessId.trim();

      const ids = businessIdentifierMap.get(key) ?? [];

      ids.push(business._id.toString());

      businessIdentifierMap.set(key, ids);
    }

    const duplicateBusinessIdentifiers = Array.from(
      businessIdentifierMap.entries(),
    )
      .filter(([, ids]) => ids.length > 1)
      .map(([businessId, ids]) => ({
        businessId,
        count: ids.length,
        records: ids.join(", "),
      }));

    summary.duplicateBusinessIdentifierGroups =
      duplicateBusinessIdentifiers.length;

    /* ---------------------------------------------------------------------- */
    /* BUSINESS AUDIT                                                         */
    /* ---------------------------------------------------------------------- */

    const businessResults = [];

    for (const business of businesses) {
      const issues: string[] = [];

      const ownerId = getId(business.owner);

      const owner = ownerId ? userMap.get(ownerId) : undefined;

      const publicBusinessId =
        typeof business.businessId === "string"
          ? business.businessId.trim()
          : "";

      const matchingSettings = publicBusinessId
        ? settings.filter((item) => item.users?.businessId === publicBusinessId)
        : [];

      const activeSettings = matchingSettings.filter(
        (item) => item.isActive === true,
      );

      if (business.isActive === true && business.status === "ACTIVE") {
        summary.activeBusinesses++;
      } else {
        summary.inactiveBusinesses++;
      }

      if (!publicBusinessId) {
        summary.missingBusinessIdentifier++;

        issues.push("MISSING_BUSINESS_IDENTIFIER");
      }

      if ((businessIdentifierMap.get(publicBusinessId)?.length ?? 0) > 1) {
        issues.push("DUPLICATE_BUSINESS_IDENTIFIER");
      }

      if (!owner) {
        summary.missingBusinessOwner++;

        issues.push("MISSING_BUSINESS_OWNER");
      }

      if (!(business.owner instanceof Types.ObjectId)) {
        summary.invalidBusinessOwnerType++;

        issues.push("INVALID_OWNER_TYPE");
      }

      if (owner && (owner.isActive !== true || owner.status !== "ACTIVE")) {
        summary.inactiveBusinessOwner++;

        issues.push("INACTIVE_OR_INVALID_OWNER_STATUS");
      }

      if (matchingSettings.length === 0) {
        summary.missingSettings++;

        issues.push("MISSING_SETTINGS");
      }

      if (activeSettings.length === 0) {
        summary.missingActiveSettings++;

        issues.push("NO_ACTIVE_SETTINGS");
      }

      if (activeSettings.length > 1) {
        summary.multipleActiveSettings++;

        issues.push("MULTIPLE_ACTIVE_SETTINGS");
      }

      businessResults.push({
        mongoBusinessId: business._id.toString(),

        businessId: publicBusinessId || "MISSING",

        businessName: business.name ?? "MISSING",

        ownerId: ownerId ?? "INVALID",

        ownerRole: owner?.role ?? "MISSING",

        status: business.status ?? "MISSING",

        isActive: business.isActive,

        settingsCount: matchingSettings.length,

        activeSettings: activeSettings.length,

        issues: issues.join(", ") || "NONE",
      });
    }

    /* ---------------------------------------------------------------------- */
    /* SETTINGS AUDIT                                                         */
    /* ---------------------------------------------------------------------- */

    const settingsResults = [];

    const numberingResults = [];

    for (const item of settings) {
      const issues: string[] = [];

      const publicBusinessId = item.users?.businessId;

      const matchingBusinesses = businesses.filter(
        (business) =>
          typeof publicBusinessId === "string" &&
          publicBusinessId.trim().length > 0 &&
          business.businessId === publicBusinessId,
      );

      const business =
        matchingBusinesses.length === 1 ? matchingBusinesses[0] : undefined;

      const creatorId = getId(item.createdBy);

      const ownerId = getId(business?.owner);

      if (matchingBusinesses.length === 0) {
        summary.orphanSettings++;

        issues.push("ORPHAN_SETTINGS");
      }

      if (matchingBusinesses.length > 1) {
        summary.ambiguousSettingsBusiness++;

        issues.push("AMBIGUOUS_BUSINESS");
      }

      if (!(item.createdBy instanceof Types.ObjectId)) {
        summary.invalidSettingsOwnerType++;

        issues.push("INVALID_SETTINGS_OWNER_TYPE");
      }

      if (
        business &&
        (!creatorId ||
          !ownerId ||
          creatorId !== ownerId ||
          !userMap.has(creatorId))
      ) {
        summary.settingsOwnerMismatch++;

        issues.push("SETTINGS_OWNER_MISMATCH");
      }

      /* -------------------------------------------------------------------- */
      /* TAX                                                                  */
      /* -------------------------------------------------------------------- */

      if (!validGST(item.tax?.defaultGST)) {
        summary.invalidGST++;

        issues.push("INVALID_DEFAULT_GST");
      }

      if (typeof item.tax?.enabled !== "boolean") {
        summary.invalidGSTStatus++;

        issues.push("INVALID_GST_STATUS");
      }

      if (
        item.tax?.taxType !== "EXCLUSIVE" &&
        item.tax?.taxType !== "INCLUSIVE"
      ) {
        summary.invalidTaxType++;

        issues.push("INVALID_TAX_TYPE");
      }

      /* -------------------------------------------------------------------- */
      /* NUMBERING                                                            */
      /* -------------------------------------------------------------------- */

      for (const field of NUMBERING_FIELDS) {
        if (!validPrefix(item.numbering?.[field])) {
          summary.invalidNumberingPrefixes++;

          issues.push(`INVALID_${field.toUpperCase()}_PREFIX`);
        }
      }

      if (!validPrefix(item.invoice?.prefix)) {
        summary.invalidInvoicePrefix++;

        issues.push("INVALID_INVOICE_PREFIX");
      }

      if (!validCounter(item.invoice?.nextNumber)) {
        summary.invalidInvoiceCounter++;

        issues.push("INVALID_INVOICE_COUNTER");
      }

      /* -------------------------------------------------------------------- */
      /* DATA MANAGEMENT                                                      */
      /* -------------------------------------------------------------------- */

      if (typeof item.dataManagement?.allowImport !== "boolean") {
        summary.invalidImportPermission++;

        issues.push("INVALID_IMPORT_PERMISSION");
      }

      if (typeof item.dataManagement?.allowExport !== "boolean") {
        summary.invalidExportPermission++;

        issues.push("INVALID_EXPORT_PERMISSION");
      }

      if (typeof item.dataManagement?.backupEnabled !== "boolean") {
        summary.invalidBackupPermission++;

        issues.push("INVALID_BACKUP_PERMISSION");
      }

      /* -------------------------------------------------------------------- */
      /* SYSTEM                                                               */
      /* -------------------------------------------------------------------- */

      const decimalPlaces = item.system?.decimalPlaces;

      if (
        typeof decimalPlaces !== "number" ||
        !Number.isInteger(decimalPlaces) ||
        decimalPlaces < 0 ||
        decimalPlaces > 4
      ) {
        summary.invalidDecimalPlaces++;

        issues.push("INVALID_DECIMAL_PLACES");
      }

      if (typeof item.isActive !== "boolean") {
        summary.invalidSettingsStatus++;

        issues.push("INVALID_SETTINGS_STATUS");
      }

      if (issues.length > 0) {
        summary.settingsWithIssues++;
      }

      /* -------------------------------------------------------------------- */
      /* RESULTS                                                              */
      /* -------------------------------------------------------------------- */

      settingsResults.push({
        settingsId: item._id.toString(),

        businessId: publicBusinessId ?? "MISSING",

        businessName: business?.name ?? "UNRESOLVED",

        createdBy: creatorId ?? "INVALID",

        ownerMatches: Boolean(creatorId && ownerId && creatorId === ownerId),

        isActive: item.isActive,

        gstEnabled: item.tax?.enabled,

        defaultGST: item.tax?.defaultGST,

        taxType: item.tax?.taxType,

        decimalPlaces,

        allowImport: item.dataManagement?.allowImport,

        allowExport: item.dataManagement?.allowExport,

        backupEnabled: item.dataManagement?.backupEnabled,

        issues: issues.join(", ") || "NONE",
      });

      numberingResults.push({
        settingsId: item._id.toString(),

        business: business?.name ?? "UNRESOLVED",

        product: item.numbering?.product,

        customer: item.numbering?.customer,

        supplier: item.numbering?.supplier,

        purchase: item.numbering?.purchase,

        sale: item.numbering?.sale,

        expense: item.numbering?.expense,

        invoicePrefix: item.invoice?.prefix,

        nextInvoiceNumber: item.invoice?.nextNumber,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* INDEXES                                                                */
    /* ---------------------------------------------------------------------- */

    const indexes = await db.collection("settings").indexes();

    /* ---------------------------------------------------------------------- */
    /* DISPLAY RESULTS                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nBUSINESS OWNERSHIP AUDIT\n");

    console.table(businessResults);

    console.log("\nSETTINGS OWNERSHIP AND TAX AUDIT\n");

    console.table(settingsResults);

    console.log("\nNUMBERING CONFIGURATION AUDIT\n");

    console.table(numberingResults);

    console.log("\nDUPLICATE BUSINESS IDENTIFIERS\n");

    console.table(duplicateBusinessIdentifiers);

    console.log("\nSETTINGS DATABASE INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,

        key: JSON.stringify(index.key),

        unique: index.unique ?? false,

        sparse: index.sparse ?? false,

        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nRELATED COLLECTION AVAILABILITY\n");

    const relatedCollections = [
      "businesses",
      "users",
      "settings",
      "suppliers",
      "supplierpayments",
      "purchases",
      "products",
      "sales",
      "stocktransactions",
    ];

    const collectionResults = [];

    for (const name of relatedCollections) {
      const exists = collectionNames.has(name);

      collectionResults.push({
        collection: name,

        exists,

        records: exists
          ? await db.collection(name).countDocuments({})
          : "NOT AVAILABLE",
      });
    }

    console.table(collectionResults);

    console.log("\nBUSINESS AND SETTINGS AUDIT SUMMARY\n");

    console.table(summary);

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

auditPurchaseSettings().catch((error: unknown) => {
  console.error(
    "\nBUSINESS AND SETTINGS AUDIT FAILED:",
    error instanceof Error ? error.name : "UnknownError",
  );

  process.exitCode = 1;
});
