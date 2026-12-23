import mongoose, { Types } from "mongoose";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { env } from "../config/env.js";

import {
  assertValidMigrationPlan,
  assertOwnershipMigrationPolicy,
  createMigrationBackup,
  createMigrationChecksum,
  createMigrationPlanChecksum,
  hasOwnField,
  loadMigrationBackup,
  serializeMigrationData,
} from "../common/migration/index.js";

import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";

import type {
  MigrationIndexSnapshot,
  MigrationPlan,
  MigrationPlanItem,
} from "../common/migration/index.js";

/**
 * OneHub business ownership migration preparation.
 *
 * Reads the same evidence as the reviewed preview and checks an exact
 * record/field manifest checksum. Captures complete original BSON documents
 * and index metadata and creates a verified, local migration backup.
 *
 * No database writes, index changes, or migration apply/rollback operations.
 */

const COLLECTIONS = [
  "suppliers",
  "supplierpayments",
  "purchases",
  "sales",
  "stocktransactions",
] as const;

type CollectionName = (typeof COLLECTIONS)[number];

type RawDocument = {
  _id: Types.ObjectId;
  [key: string]: unknown;
};

type Scope = {
  businessId: string | null;
  issues: string[];
};

type Action = "UPDATE" | "ALREADY_MIGRATED" | "SKIP" | "CONFLICT";

type PreviewRow = {
  collection: CollectionName;
  documentId: string;
  identifier: string;
  candidateBusinessId: string | null;
  action: Action;
  assignBusiness: boolean;
  assignDirection: "IN" | "OUT" | null;
  reasons: string[];
};

const EPSILON = 0.0000001;

const EXPECTED_DATABASE = "firecracker_management";
const EXPECTED_BUSINESS = "6a64e270d5255ec23faeec6c";
const EXPECTED_OWNER = "6a4e039ddb52c4dba3b0dcd1";

const EXPECTED_COUNTS: Readonly<Record<CollectionName, number>> = Object.freeze(
  {
    suppliers: 4,
    supplierpayments: 3,
    purchases: 8,
    sales: 31,
    stocktransactions: 81,
  },
);

const EXPECTED_INWARD = 15;
const EXPECTED_OUTWARD = 66;

// SHA-256 of the 127 verified rows in the reviewed preview output.
const REVIEWED_MANIFEST_CHECKSUM =
  "2dc9908585e9042226d86ec8c5038fa0b4f0b5be21859011165da09e945889df";

const BACKUP_DIRECTORY = resolve(process.cwd(), "migration-backups");

function isTargetCollection(value: string): value is CollectionName {
  return COLLECTIONS.some((collection) => collection === value);
}

function objectId(value: unknown): string | null {
  return value instanceof Types.ObjectId ? value.toHexString() : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalize(value: unknown): string {
  return text(value).toUpperCase();
}

function number(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value))
  );
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function getDocument(
  map: Map<string, RawDocument>,
  value: unknown,
): RawDocument | undefined {
  const id = objectId(value);
  return id ? map.get(id) : undefined;
}

function copyScope(scope: Scope): Scope {
  return { businessId: scope.businessId, issues: [...scope.issues] };
}

function compareScope(
  scope: Scope,
  other: Scope | undefined,
  label: string,
): void {
  if (!other?.businessId || other.issues.length > 0) {
    scope.issues.push(`${label}_NOT_VERIFIED`);
    return;
  }

  if (scope.businessId !== other.businessId) {
    scope.issues.push(`${label}_BUSINESS_CONFLICT`);
  }
}

async function main(): Promise<void> {
  const targetId = process.argv[2];

  if (
    process.argv.length !== 3 ||
    !targetId ||
    !/^[a-fA-F0-9]{24}$/.test(targetId)
  ) {
    throw new Error(
      "Usage: npx tsx src/scripts/prepare-business-ownership-migration.ts <businessObjectId>",
    );
  }

  const selectedBusinessId = targetId.toLowerCase();

  if (selectedBusinessId !== EXPECTED_BUSINESS) {
    throw new Error(
      "Selected business differs from the reviewed migration target.",
    );
  }

  console.log("\nONEHUB BUSINESS OWNERSHIP MIGRATION PREPARATION");
  console.log("MODE: PREPARE LOCAL BACKUP ONLY");
  console.log("DATABASE WRITES: DISABLED BY SCRIPT");
  console.log("MIGRATION APPLY: DISABLED");

  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 10000,
      readPreference: "primary",
    });

    const database = mongoose.connection.db;

    if (!database) {
      throw new Error("Database unavailable.");
    }

    if (database.databaseName !== EXPECTED_DATABASE) {
      throw new Error("Connected database differs from the reviewed database.");
    }

    const available = new Set(
      (await database.listCollections({}, { nameOnly: true }).toArray()).map(
        (entry) => entry.name,
      ),
    );

    for (const collection of [
      ...COLLECTIONS,
      "businesses",
      "users",
      "products",
    ]) {
      if (!available.has(collection)) {
        throw new Error(`Required collection not found: ${collection}`);
      }
    }

    const rawDocuments = new Map<CollectionName, Map<string, RawDocument>>();

    const readSnapshots = new Map<
      string,
      { projection: Record<string, 1>; serialized: string }
    >();

    async function readFromDatabase(
      collection: string,
      projection: Record<string, 1>,
    ): Promise<RawDocument[]> {
      const options = isTargetCollection(collection)
        ? { promoteValues: false, promoteLongs: false, bsonRegExp: true }
        : {
            projection,
            promoteValues: false,
            promoteLongs: false,
            bsonRegExp: true,
          };

      return database!
        .collection<RawDocument>(collection)
        .find({}, options)
        .sort({ _id: 1 })
        .toArray();
    }

    async function read(
      collection: string,
      projection: Record<string, 1>,
    ): Promise<RawDocument[]> {
      const originals = await readFromDatabase(collection, projection);

      const serialized = serializeMigrationData(originals);

      readSnapshots.set(collection, { projection, serialized });

      if (isTargetCollection(collection)) {
        const documents = new Map<string, RawDocument>();

        for (const doc of originals) {
          const id = objectId(doc._id);

          if (!id || documents.has(id)) {
            throw new Error(
              "Invalid or duplicate document identity: " + collection,
            );
          }

          documents.set(id, doc);
        }

        rawDocuments.set(collection, documents);
      }

      // Only evidence checks use the relaxed view. The backup plan receives
      // the original BSON documents, never the relaxed view.
      const evidenceView: unknown = mongoose.mongo.BSON.EJSON.parse(
        serialized,
        {
          relaxed: true,
        },
      );

      if (
        !Array.isArray(evidenceView) ||
        evidenceView.length !== originals.length
      ) {
        throw new Error("Invalid evidence view: " + collection);
      }

      return evidenceView as RawDocument[];
    }

    async function verifyCurrentReadSnapshots(): Promise<void> {
      for (const [collection, snapshot] of readSnapshots) {
        const current = await readFromDatabase(collection, snapshot.projection);

        if (serializeMigrationData(current) !== snapshot.serialized) {
          throw new Error(
            "Records or ownership evidence changed during preparation: " +
              collection,
          );
        }
      }
    }

    async function captureIndexes(): Promise<MigrationIndexSnapshot[]> {
      return Promise.all(
        COLLECTIONS.map(async (collection) => ({
          collection,
          indexes: await database!
            .collection(collection)
            .listIndexes({
              promoteValues: false,
              promoteLongs: false,
              bsonRegExp: true,
            })
            .toArray(),
        })),
      );
    }

    const actorFields = { businessId: 1, createdBy: 1 } as const;

    const [
      businesses,
      users,
      products,
      suppliers,
      payments,
      purchases,
      sales,
      customers,
      stockTransactions,
    ] = await Promise.all([
      read("businesses", { name: 1, owner: 1, isActive: 1, status: 1 }),
      read("users", { role: 1, isOwner: 1, owner: 1, isActive: 1 }),
      read("products", { ...actorFields, productCode: 1 }),
      read("suppliers", { ...actorFields, supplierCode: 1 }),
      read("supplierpayments", {
        ...actorFields,
        supplier: 1,
        referencePurchase: 1,
        paymentType: 1,
      }),
      read("purchases", {
        ...actorFields,
        purchaseNo: 1,
        supplier: 1,
        items: 1,
      }),
      read("sales", { ...actorFields, saleNo: 1, customer: 1, items: 1 }),
      read("customers", { ...actorFields }),
      read("stocktransactions", {
        ...actorFields,
        product: 1,
        referenceId: 1,
        referenceNo: 1,
        type: 1,
        quantity: 1,
        previousStock: 1,
        currentStock: 1,
        direction: 1,
      }),
    ]);

    function byId(rows: RawDocument[]): Map<string, RawDocument> {
      return new Map(rows.map((doc) => [doc._id.toHexString(), doc]));
    }

    const businessMap = byId(businesses);
    const userMap = byId(users);
    const productMap = byId(products);
    const supplierMap = byId(suppliers);
    const purchaseMap = byId(purchases);
    const saleMap = byId(sales);
    const customerMap = byId(customers);

    const target = businessMap.get(selectedBusinessId);

    if (
      !target ||
      target.isActive === false ||
      (typeof target.status === "string" && target.status !== "ACTIVE")
    ) {
      throw new Error("Selected business not found or not active.");
    }

    const ownerId = objectId(target.owner);
    const owner = ownerId ? userMap.get(ownerId) : undefined;

    if (
      !ownerId ||
      ownerId !== EXPECTED_OWNER ||
      !owner ||
      owner.role !== "OWNER" ||
      owner.isActive === false
    ) {
      throw new Error("Selected business owner could not be verified.");
    }

    console.log("\nSELECTED BUSINESS");
    console.table({
      database: database.databaseName,
      businessId: selectedBusinessId,
      businessName: text(target.name),
      ownerId,
    });

    /*
     * Conservative creator evidence: only an OWNER with exactly one
     * owned business is considered unambiguous automatically.
     * Staff and multi-business ownership need explicit review.
     */
    function baseScope(doc: RawDocument): Scope {
      const issues: string[] = [];
      const creatorId = objectId(doc.createdBy);
      const creator = creatorId ? userMap.get(creatorId) : undefined;

      let candidate: string | null = null;

      if (!creator || creator.isActive === false || creator.role !== "OWNER") {
        issues.push("CREATOR_REQUIRES_REVIEW");
      } else {
        const owned = businesses.filter(
          (business) => objectId(business.owner) === creatorId,
        );

        if (owned.length !== 1) {
          issues.push("CREATOR_BUSINESS_AMBIGUOUS");
        } else {
          candidate = objectId(owned[0]?._id);
        }
      }

      if (doc.businessId !== undefined && doc.businessId !== null) {
        const assigned = objectId(doc.businessId);

        if (!assigned || !businessMap.has(assigned)) {
          issues.push("INVALID_EXISTING_BUSINESS");
        } else if (candidate !== null && candidate !== assigned) {
          issues.push("EXISTING_BUSINESS_CONFLICT");
        } else if (candidate === null) {
          // Retain visible evidence, but the creator issue still blocks UPDATE.
          candidate = assigned;
        }
      }

      if (!candidate) {
        issues.push("BUSINESS_NOT_VERIFIED");
      }

      return { businessId: candidate, issues };
    }

    /*
     * A migrated product's explicit businessId must exist and agree with
     * its creator evidence. Missing product ownership blocks the dependent
     * document instead of being guessed.
     */
    function productScope(value: unknown): Scope | undefined {
      const product = getDocument(productMap, value);
      if (!product) return undefined;

      const scope = baseScope(product);

      if (!objectId(product.businessId)) {
        scope.issues.push("PRODUCT_BUSINESS_NOT_ASSIGNED");
      }

      return scope;
    }

    function checkItems(doc: RawDocument, scope: Scope): void {
      if (!Array.isArray(doc.items) || doc.items.length === 0) {
        scope.issues.push("ITEMS_NOT_VERIFIED");
        return;
      }

      for (const value of doc.items) {
        const item = record(value);

        if (!item || !number(item.quantity) || item.quantity <= 0) {
          scope.issues.push("INVALID_DOCUMENT_ITEM");
          continue;
        }

        compareScope(scope, productScope(item.product), "PRODUCT");
      }
    }

    const initialSupplierScopes = new Map(
      suppliers.map((supplier) => [
        supplier._id.toHexString(),
        baseScope(supplier),
      ]),
    );

    const purchaseScopes = new Map<string, Scope>();

    for (const purchase of purchases) {
      const scope = baseScope(purchase);
      checkItems(purchase, scope);

      const supplier = getDocument(supplierMap, purchase.supplier);
      compareScope(
        scope,
        supplier
          ? initialSupplierScopes.get(supplier._id.toHexString())
          : undefined,
        "SUPPLIER",
      );

      purchaseScopes.set(purchase._id.toHexString(), scope);
    }

    const saleScopes = new Map<string, Scope>();

    for (const sale of sales) {
      const scope = baseScope(sale);
      checkItems(sale, scope);

      // Walk-in sales have no customer. Named customers are checked.
      if (sale.customer !== undefined && sale.customer !== null) {
        const customer = getDocument(customerMap, sale.customer);
        compareScope(
          scope,
          customer ? baseScope(customer) : undefined,
          "CUSTOMER",
        );
      }

      saleScopes.set(sale._id.toHexString(), scope);
    }

    const paymentScopes = new Map<string, Scope>();

    for (const payment of payments) {
      const scope = baseScope(payment);

      const supplier = getDocument(supplierMap, payment.supplier);
      compareScope(
        scope,
        supplier
          ? initialSupplierScopes.get(supplier._id.toHexString())
          : undefined,
        "SUPPLIER",
      );

      if (
        payment.referencePurchase !== undefined &&
        payment.referencePurchase !== null
      ) {
        const purchase = getDocument(purchaseMap, payment.referencePurchase);

        compareScope(
          scope,
          purchase ? purchaseScopes.get(purchase._id.toHexString()) : undefined,
          "PURCHASE_REFERENCE",
        );

        if (
          !purchase ||
          objectId(purchase.supplier) !== objectId(payment.supplier)
        ) {
          scope.issues.push("PURCHASE_SUPPLIER_MISMATCH");
        }
      } else if (payment.paymentType === "CURRENT_PURCHASE") {
        scope.issues.push("CURRENT_PURCHASE_REFERENCE_MISSING");
      }

      if (
        payment.paymentType !== "CURRENT_PURCHASE" &&
        payment.paymentType !== "PREVIOUS_DUE"
      ) {
        scope.issues.push("PAYMENT_TYPE_NOT_VERIFIED");
      }

      paymentScopes.set(payment._id.toHexString(), scope);
    }

    /*
     * Reverse-check supplier ownership against every related purchase/payment.
     * Any conflicting or unresolved reference blocks that supplier as well.
     */
    const supplierScopes = new Map<string, Scope>();

    for (const supplier of suppliers) {
      const supplierId = supplier._id.toHexString();
      const scope = copyScope(initialSupplierScopes.get(supplierId)!);

      for (const purchase of purchases) {
        if (objectId(purchase.supplier) === supplierId) {
          compareScope(
            scope,
            purchaseScopes.get(purchase._id.toHexString()),
            "LINKED_PURCHASE",
          );
        }
      }

      for (const payment of payments) {
        if (objectId(payment.supplier) === supplierId) {
          compareScope(
            scope,
            paymentScopes.get(payment._id.toHexString()),
            "LINKED_PAYMENT",
          );
        }
      }

      supplierScopes.set(supplierId, scope);
    }

    // Once the supplier reverse-check runs, block its dependent documents too.
    for (const purchase of purchases) {
      const scope = purchaseScopes.get(purchase._id.toHexString())!;
      const supplierId = objectId(purchase.supplier);

      compareScope(
        scope,
        supplierId ? supplierScopes.get(supplierId) : undefined,
        "FINAL_SUPPLIER",
      );
    }

    for (const payment of payments) {
      const scope = paymentScopes.get(payment._id.toHexString())!;
      const supplierId = objectId(payment.supplier);
      const purchaseId = objectId(payment.referencePurchase);

      compareScope(
        scope,
        supplierId ? supplierScopes.get(supplierId) : undefined,
        "FINAL_SUPPLIER",
      );

      if (purchaseId) {
        compareScope(scope, purchaseScopes.get(purchaseId), "FINAL_PURCHASE");
      }
    }

    const rows: PreviewRow[] = [];

    function addRow(
      collection: CollectionName,
      doc: RawDocument,
      identifier: string,
      scope: Scope,
      direction: "IN" | "OUT" | null = null,
    ): void {
      const reasons = [...new Set(scope.issues)];

      let action: Action;
      let assignBusiness = false;
      let assignDirection: "IN" | "OUT" | null = null;

      if (reasons.length > 0 || !scope.businessId) {
        action = "CONFLICT";
      } else if (scope.businessId !== selectedBusinessId) {
        action = "SKIP";
        reasons.push("BELONGS_TO_ANOTHER_BUSINESS");
      } else {
        assignBusiness =
          doc.businessId === null || doc.businessId === undefined;

        if (
          direction &&
          (doc.direction === null || doc.direction === undefined)
        ) {
          assignDirection = direction;
        }

        action =
          assignBusiness || assignDirection ? "UPDATE" : "ALREADY_MIGRATED";

        reasons.push("OWNERSHIP_VERIFIED");

        if (direction) reasons.push(`VERIFIED_DIRECTION_${direction}`);
      }

      rows.push({
        collection,
        documentId: doc._id.toHexString(),
        identifier: identifier || doc._id.toHexString(),
        candidateBusinessId: scope.businessId,
        action,
        assignBusiness,
        assignDirection,
        reasons,
      });
    }

    for (const doc of suppliers) {
      addRow(
        "suppliers",
        doc,
        text(doc.supplierCode),
        supplierScopes.get(doc._id.toHexString())!,
      );
    }

    for (const doc of payments) {
      addRow(
        "supplierpayments",
        doc,
        doc._id.toHexString(),
        paymentScopes.get(doc._id.toHexString())!,
      );
    }

    for (const doc of purchases) {
      addRow(
        "purchases",
        doc,
        text(doc.purchaseNo),
        purchaseScopes.get(doc._id.toHexString())!,
      );
    }

    for (const doc of sales) {
      addRow(
        "sales",
        doc,
        text(doc.saleNo),
        saleScopes.get(doc._id.toHexString())!,
      );
    }

    /*
     * Only ordinary PURCHASE and SALE movements are proposed here.
     * Opening, adjustment and return movements require separate review.
     */
    for (const movement of stockTransactions) {
      const scope = baseScope(movement);
      compareScope(scope, productScope(movement.product), "PRODUCT");

      const type = movement.type;
      let expectedDirection: "IN" | "OUT" | null = null;

      if (type === "PURCHASE" || type === "SALE") {
        expectedDirection = type === "PURCHASE" ? "IN" : "OUT";

        const doc = getDocument(
          type === "PURCHASE" ? purchaseMap : saleMap,
          movement.referenceId,
        );

        const docScope = doc
          ? (type === "PURCHASE" ? purchaseScopes : saleScopes).get(
              doc._id.toHexString(),
            )
          : undefined;

        compareScope(scope, docScope, "REFERENCE_DOCUMENT");

        if (!doc) {
          scope.issues.push("DOCUMENT_REFERENCE_MISSING");
        } else {
          const expectedNo = normalize(
            type === "PURCHASE" ? doc.purchaseNo : doc.saleNo,
          );

          if (!expectedNo || normalize(movement.referenceNo) !== expectedNo) {
            scope.issues.push("REFERENCE_NUMBER_MISMATCH");
          }

          if (
            !Array.isArray(doc.items) ||
            !doc.items.some(
              (item) =>
                objectId(record(item)?.product) === objectId(movement.product),
            )
          ) {
            scope.issues.push("REFERENCE_PRODUCT_MISMATCH");
          }
        }

        const { quantity, previousStock, currentStock } = movement;

        if (
          !number(quantity) ||
          quantity <= 0 ||
          !number(previousStock) ||
          previousStock < 0 ||
          !number(currentStock) ||
          currentStock < 0
        ) {
          scope.issues.push("STOCK_VALUES_NOT_VERIFIED");
        } else {
          const delta = currentStock - previousStock;

          if (
            Math.abs(delta) < EPSILON ||
            Math.abs(Math.abs(delta) - quantity) >= EPSILON
          ) {
            scope.issues.push("STOCK_QUANTITY_DELTA_MISMATCH");
          }

          if ((delta > 0 ? "IN" : "OUT") !== expectedDirection) {
            scope.issues.push("STOCK_DIRECTION_MISMATCH");
          }
        }

        if (
          movement.direction !== undefined &&
          movement.direction !== null &&
          movement.direction !== expectedDirection
        ) {
          scope.issues.push("EXISTING_DIRECTION_CONFLICT");
        }
      } else {
        scope.issues.push("STOCK_TYPE_REQUIRES_MANUAL_REVIEW");
      }

      addRow(
        "stocktransactions",
        movement,
        text(movement.referenceNo),
        scope,
        expectedDirection,
      );
    }

    const table = rows.map((row) => ({
      collection: row.collection,
      documentId: row.documentId,
      identifier: row.identifier,
      candidateBusinessId: row.candidateBusinessId ?? "UNVERIFIED",
      action: row.action,
      businessId: row.assignBusiness ? "ASSIGN" : "UNCHANGED",
      direction: row.assignDirection ?? "UNCHANGED",
      reasons: row.reasons.join(", "),
    }));

    console.log("\nPROPOSED OWNERSHIP CHANGES\n");
    console.table(table);

    console.log("\nCOLLECTION SUMMARY\n");

    console.table(
      COLLECTIONS.map((collection) => {
        const group = rows.filter((row) => row.collection === collection);

        return {
          collection,
          inspected: group.length,
          pending: group.filter((row) => row.action === "UPDATE").length,
          alreadyMigrated: group.filter(
            (row) => row.action === "ALREADY_MIGRATED",
          ).length,
          skipped: group.filter((row) => row.action === "SKIP").length,
          conflicts: group.filter((row) => row.action === "CONFLICT").length,
          businessAssignments: group.filter((row) => row.assignBusiness).length,
          directionAssignments: group.filter(
            (row) => row.assignDirection !== null,
          ).length,
        };
      }),
    );

    console.log("\nMANUAL REVIEW RECORDS\n");
    console.table(table.filter((row) => row.action === "CONFLICT"));

    const conflicts = rows.filter((row) => row.action === "CONFLICT").length;

    console.log("\nPREVIEW SUMMARY\n");

    console.table({
      inspectedRecords: rows.length,
      proposedUpdates: rows.filter((row) => row.action === "UPDATE").length,
      alreadyMigrated: rows.filter((row) => row.action === "ALREADY_MIGRATED")
        .length,
      skipped: rows.filter((row) => row.action === "SKIP").length,
      conflicts,
      businessAssignments: rows.filter((row) => row.assignBusiness).length,
      inwardDirections: rows.filter((row) => row.assignDirection === "IN")
        .length,
      outwardDirections: rows.filter((row) => row.assignDirection === "OUT")
        .length,
      databaseModifications: 0,
      backupFilesCreated: 0,
      indexesCreated: 0,
      indexesDropped: 0,
    });

    /* ====================================================================== */
    /* REQUIRE EXACT REVIEWED MIGRATION SCOPE                                  */
    /* ====================================================================== */

    const expectedTotal = Object.values(EXPECTED_COUNTS).reduce(
      (total, count) => total + count,
      0,
    );

    if (
      rows.length !== expectedTotal ||
      conflicts !== 0 ||
      rows.some(
        (row) =>
          row.action !== "UPDATE" ||
          !row.assignBusiness ||
          row.candidateBusinessId !== selectedBusinessId,
      )
    ) {
      throw new Error(
        "Current records differ from the reviewed pending migration scope.",
      );
    }

    for (const collection of COLLECTIONS) {
      const group = rows.filter((row) => row.collection === collection);

      if (group.length !== EXPECTED_COUNTS[collection]) {
        throw new Error("Reviewed record count changed: " + collection);
      }
    }

    if (
      rows.filter((row) => row.assignDirection === "IN").length !==
        EXPECTED_INWARD ||
      rows.filter((row) => row.assignDirection === "OUT").length !==
        EXPECTED_OUTWARD ||
      rows.some(
        (row) => row.collection === "stocktransactions" && !row.assignDirection,
      )
    ) {
      throw new Error("Reviewed stock direction assignments changed.");
    }

    const manifest = rows
      .map((row) =>
        [
          row.collection,
          row.documentId,
          row.identifier,
          row.candidateBusinessId,
          row.action,
          row.assignBusiness ? "ASSIGN" : "UNCHANGED",
          row.assignDirection ?? "UNCHANGED",
        ].join("|"),
      )
      .sort()
      .join("\n");

    const manifestChecksum = createMigrationChecksum(manifest);

    if (manifestChecksum !== REVIEWED_MANIFEST_CHECKSUM) {
      throw new Error(
        "Current document identities or proposed changes differ from the reviewed preview.",
      );
    }

    /* ====================================================================== */
    /* BUILD THE CANONICAL MIGRATION PLAN                                     */
    /* ====================================================================== */

    const approvedBusiness = new Types.ObjectId(selectedBusinessId);

    const records: MigrationPlanItem[] = rows.map((row) => {
      const previous = rawDocuments.get(row.collection)?.get(row.documentId);

      if (!previous) {
        throw new Error(
          "Missing canonical original document: " + row.documentId,
        );
      }

      const set: Record<string, unknown> = {
        businessId: approvedBusiness,
      };

      if (row.assignDirection) {
        set.direction = row.assignDirection;
      }

      const allowedFields = Object.keys(set);

      return {
        collection: row.collection,
        documentId: previous._id,
        identifier: row.identifier,
        action: "UPDATE",
        previous,
        changes: { set, unset: [] },
        allowedFields,
        missingFields: allowedFields.filter(
          (field) => !hasOwnField(previous, field),
        ),
        reasons: row.reasons,
      };
    });

    const plan: MigrationPlan = {
      version: 1,
      migrationId: randomUUID(),
      migrationName: "transaction-business-ownership",
      createdAt: new Date(),
      databaseName: database.databaseName,
      target: {
        businessId: approvedBusiness,
        ownerId: new Types.ObjectId(ownerId),
        businessName: text(target.name),
      },
      collections: COLLECTIONS.map((collection) => ({
        collection,
        inspected: EXPECTED_COUNTS[collection],
        pending: EXPECTED_COUNTS[collection],
        alreadyMigrated: 0,
        skipped: 0,
        conflicts: 0,
      })),
      records,
    };

    assertValidMigrationPlan(plan);
    assertOwnershipMigrationPolicy(plan);

    const planChecksum = createMigrationPlanChecksum(plan);

    console.log("\nPLAN VALIDATION PASSED");

    console.table({
      migrationId: plan.migrationId,
      expectedRecords: expectedTotal,
      allowedFields: "businessId, direction (stock only)",
      manifestChecksum,
      planChecksum,
      policy: "PASSED",
      integrity: "PASSED",
    });

    /* ====================================================================== */
    /* CAPTURE INDEXES AND CHECK READ CONSISTENCY                             */
    /* ====================================================================== */

    const indexSnapshots = await captureIndexes();

    const beforeIndexData = serializeMigrationData(
      encodeMigrationIndexSnapshots(indexSnapshots),
    );

    await verifyCurrentReadSnapshots();

    const currentIndexes = await captureIndexes();

    if (
      serializeMigrationData(encodeMigrationIndexSnapshots(currentIndexes)) !==
      beforeIndexData
    ) {
      throw new Error("Index metadata changed during preparation.");
    }

    /* ====================================================================== */
    /* CREATE AND VERIFY LOCAL BACKUP                                         */
    /* ====================================================================== */

    const backup = await createMigrationBackup(
      plan,
      indexSnapshots,
      BACKUP_DIRECTORY,
    );

    const verified = await loadMigrationBackup(backup.backupPath);

    assertValidMigrationPlan(verified.payload.plan);
    assertOwnershipMigrationPolicy(verified.payload.plan);

    if (
      !backup.verified ||
      verified.checksum !== backup.checksum ||
      verified.payload.planChecksum !== planChecksum ||
      createMigrationPlanChecksum(verified.payload.plan) !== planChecksum ||
      verified.payload.plan.records.length !== expectedTotal ||
      verified.payload.plan.databaseName !== EXPECTED_DATABASE ||
      objectId(verified.payload.plan.target.businessId) !== EXPECTED_BUSINESS ||
      objectId(verified.payload.plan.target.ownerId) !== EXPECTED_OWNER ||
      serializeMigrationData(
        encodeMigrationIndexSnapshots(verified.payload.indexes),
      ) !== beforeIndexData
    ) {
      throw new Error(
        "Prepared backup verification failed. Do not apply this backup.",
      );
    }

    // Detect any intervening change before reporting the backup as ready
    // for review. It remains a historical snapshot if a change is detected.
    await verifyCurrentReadSnapshots();

    if (
      serializeMigrationData(
        encodeMigrationIndexSnapshots(await captureIndexes()),
      ) !== beforeIndexData
    ) {
      throw new Error(
        "Index metadata changed after backup creation. Do not apply this backup.",
      );
    }

    console.log("\nVERIFIED MIGRATION BACKUP SUMMARY\n");

    console.table({
      migrationId: plan.migrationId,
      database: plan.databaseName,
      business: plan.target.businessName,
      records: verified.payload.plan.records.length,
      businessAssignments: expectedTotal,
      inwardDirections: EXPECTED_INWARD,
      outwardDirections: EXPECTED_OUTWARD,
      formatVersion: verified.payload.formatVersion,
      indexSnapshots: verified.payload.indexes.length,
      indexDefinitions: verified.payload.indexes.reduce(
        (count, snapshot) => count + snapshot.indexes.length,
        0,
      ),
      backupSizeBytes: backup.sizeBytes,
      verified: backup.verified,
      databaseModifications: 0,
      indexesCreated: 0,
      indexesDropped: 0,
      backupFilesCreated: 1,
    });

    console.log("Backup path:", backup.backupPath);
    console.log("Backup checksum:", backup.checksum);
    console.log("Plan checksum:", planChecksum);
    console.log("Reviewed manifest checksum:", manifestChecksum);
    console.log("\nBACKUP PREPARATION COMPLETE — NO MIGRATION APPLIED.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error";

  console.error("\nOWNERSHIP MIGRATION PREPARATION FAILED:", message);
  process.exitCode = 1;
});
