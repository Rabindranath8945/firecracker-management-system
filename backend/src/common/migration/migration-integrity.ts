import mongoose from "mongoose";

import { serializeMigrationData } from "./migration-backup.js";

import type {
  MigrationDocument,
  MigrationChanges,
  MigrationPlan,
  MigrationPlanItem,
  MigrationIntegrityIssue,
  MigrationIntegrityResult,
} from "./migration.types.js";

import {
  assertSafeMigrationBson,
  cloneMigrationBson,
} from "./migration-bson.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const PROTECTED_FIELDS = new Set([
  "_id",
  "__v",
  "createdAt",
  "updatedAt",
  "createdBy",
  "updatedBy",
]);

const UNSAFE_FIELDS = new Set(["__proto__", "prototype", "constructor"]);

/* ========================================================================== */
/* BASIC HELPERS                                                              */
/* ========================================================================== */

export function hasOwnField(document: object, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(document, field);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isObjectId(value: unknown): value is mongoose.Types.ObjectId {
  return value instanceof mongoose.Types.ObjectId;
}

function isSafeField(field: unknown): field is string {
  return (
    typeof field === "string" &&
    /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field) &&
    !UNSAFE_FIELDS.has(field)
  );
}

function isSafeCollection(collection: unknown): collection is string {
  return (
    typeof collection === "string" &&
    /^[a-zA-Z][a-zA-Z0-9_]*$/.test(collection) &&
    !UNSAFE_FIELDS.has(collection)
  );
}

/* ========================================================================== */
/* BSON VALUE COMPARISON                                                      */
/* ========================================================================== */

export function areMigrationValuesEqual(
  first: unknown,
  second: unknown,
): boolean {
  if (first === undefined || second === undefined) {
    return first === second;
  }

  return serializeMigrationData(first) === serializeMigrationData(second);
}

/* ========================================================================== */
/* DOCUMENT COMPARISON                                                        */
/* ========================================================================== */

export function areMigrationDocumentsEqual(
  first: MigrationDocument,
  second: MigrationDocument,
): boolean {
  assertSafeMigrationBson(first);
  assertSafeMigrationBson(second);

  const firstFields = Object.keys(first).sort();

  const secondFields = Object.keys(second).sort();

  if (firstFields.length !== secondFields.length) {
    return false;
  }

  for (const field of firstFields) {
    if (!hasOwnField(second, field)) {
      return false;
    }

    if (!areMigrationValuesEqual(first[field], second[field])) {
      return false;
    }
  }

  return true;
}

/* ========================================================================== */
/* ISSUE GENERATION                                                           */
/* ========================================================================== */

function createIssue(
  item: MigrationPlanItem,
  code: string,
  message: string,
  field?: string,
): MigrationIntegrityIssue {
  return {
    collection: item.collection,

    documentId: isObjectId(item.documentId)
      ? item.documentId.toHexString()
      : "INVALID_ID",

    code,

    message,

    severity: "ERROR",

    ...(field !== undefined ? { field } : {}),
  };
}

/* ========================================================================== */
/* RESULT GENERATION                                                          */
/* ========================================================================== */

function createIntegrityResult(
  checkedRecords: number,
  issues: MigrationIntegrityIssue[],
): MigrationIntegrityResult {
  const errors = issues.filter((issue) => issue.severity === "ERROR").length;

  const warnings = issues.filter(
    (issue) => issue.severity === "WARNING",
  ).length;

  return {
    valid: errors === 0,

    checkedRecords,

    errors,

    warnings,

    issues,
  };
}

/* ========================================================================== */
/* VALIDATE MIGRATION PLAN ITEM                                               */
/* ========================================================================== */

export function validateMigrationPlanItem(
  item: MigrationPlanItem,
): MigrationIntegrityResult {
  const issues: MigrationIntegrityIssue[] = [];

  /* ------------------------------------------------------------------------ */
  /* COLLECTION AND IDENTIFIERS                                               */
  /* ------------------------------------------------------------------------ */

  if (!isSafeCollection(item.collection)) {
    issues.push(
      createIssue(
        item,
        "INVALID_COLLECTION",
        "Invalid migration collection name.",
      ),
    );
  }

  if (!isObjectId(item.documentId)) {
    issues.push(
      createIssue(
        item,
        "INVALID_DOCUMENT_ID",
        "Migration document ID must be an ObjectId.",
      ),
    );
  }

  if (typeof item.identifier !== "string" || !item.identifier.trim()) {
    issues.push(
      createIssue(
        item,
        "INVALID_IDENTIFIER",
        "Migration identifier is required.",
      ),
    );
  }

  if (!isRecord(item.previous) || !isObjectId(item.previous._id)) {
    issues.push(
      createIssue(
        item,
        "INVALID_ORIGINAL_DOCUMENT",
        "Original document is missing or invalid.",
      ),
    );

    return createIntegrityResult(1, issues);
  }

  if (
    isObjectId(item.documentId) &&
    !item.previous._id.equals(item.documentId)
  ) {
    issues.push(
      createIssue(
        item,
        "DOCUMENT_ID_MISMATCH",
        "Original document ID does not match migration ID.",
        "_id",
      ),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE ACTION                                                          */
  /* ------------------------------------------------------------------------ */

  const validActions = new Set([
    "UPDATE",
    "ALREADY_MIGRATED",
    "SKIP",
    "CONFLICT",
  ]);

  if (!validActions.has(item.action)) {
    issues.push(
      createIssue(
        item,
        "INVALID_MIGRATION_ACTION",
        "Unsupported migration action.",
      ),
    );
  }

  if (item.action === "CONFLICT") {
    issues.push(
      createIssue(
        item,
        "UNRESOLVED_MIGRATION_CONFLICT",
        "Migration plan contains an unresolved conflict.",
      ),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE FIELD ARRAYS                                                    */
  /* ------------------------------------------------------------------------ */

  if (
    !Array.isArray(item.allowedFields) ||
    !Array.isArray(item.missingFields) ||
    !Array.isArray(item.reasons) ||
    !item.reasons.every((reason) => typeof reason === "string")
  ) {
    issues.push(
      createIssue(
        item,
        "INVALID_MIGRATION_METADATA",
        "Invalid migration field metadata.",
      ),
    );

    return createIntegrityResult(1, issues);
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE CHANGE SET                                                      */
  /* ------------------------------------------------------------------------ */

  if (
    !isRecord(item.changes) ||
    !isRecord(item.changes.set) ||
    !Array.isArray(item.changes.unset)
  ) {
    issues.push(
      createIssue(
        item,
        "INVALID_CHANGE_SET",
        "Invalid migration set or unset operations.",
      ),
    );

    return createIntegrityResult(1, issues);
  }

  /* ========================================================================== */
  /* RECURSIVE BSON SAFETY                                                      */
  /* ========================================================================== */

  try {
    assertSafeMigrationBson(item.previous);
  } catch (error) {
    issues.push(
      createIssue(
        item,
        "UNSAFE_ORIGINAL_BSON",
        error instanceof Error
          ? error.message
          : "Original document contains unsafe BSON values.",
      ),
    );
  }

  try {
    assertSafeMigrationBson(item.changes.set);
  } catch (error) {
    issues.push(
      createIssue(
        item,
        "UNSAFE_CHANGE_BSON",
        error instanceof Error
          ? error.message
          : "Migration changes contain unsafe BSON values.",
      ),
    );
  }

  if (issues.length > 0) {
    return createIntegrityResult(1, issues);
  }

  const allowedFields = new Set(item.allowedFields);

  const missingFields = new Set(item.missingFields);

  const setFields = Object.keys(item.changes.set);

  const unsetFields = item.changes.unset;

  const changedFields = [...setFields, ...unsetFields];

  /* ------------------------------------------------------------------------ */
  /* DUPLICATE FIELD VALIDATION                                               */
  /* ------------------------------------------------------------------------ */

  if (allowedFields.size !== item.allowedFields.length) {
    issues.push(
      createIssue(
        item,
        "DUPLICATE_ALLOWED_FIELDS",
        "Duplicate allowed fields detected.",
      ),
    );
  }

  if (missingFields.size !== item.missingFields.length) {
    issues.push(
      createIssue(
        item,
        "DUPLICATE_MISSING_FIELDS",
        "Duplicate missing fields detected.",
      ),
    );
  }

  if (new Set(changedFields).size !== changedFields.length) {
    issues.push(
      createIssue(
        item,
        "DUPLICATE_CHANGE_FIELDS",
        "A field appears in multiple migration operations.",
      ),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE ALLOWED FIELDS                                                  */
  /* ------------------------------------------------------------------------ */

  for (const field of allowedFields) {
    if (!isSafeField(field)) {
      issues.push(
        createIssue(
          item,
          "UNSAFE_ALLOWED_FIELD",
          "Unsafe migration field name.",
        ),
      );

      continue;
    }

    if (PROTECTED_FIELDS.has(field)) {
      issues.push(
        createIssue(
          item,
          "PROTECTED_FIELD_ALLOWED",
          "Protected fields cannot be migrated.",
          field,
        ),
      );
    }

    const originallyMissing = !hasOwnField(item.previous, field);

    if (originallyMissing !== missingFields.has(field)) {
      issues.push(
        createIssue(
          item,
          "MISSING_FIELD_METADATA_MISMATCH",
          "Missing-field metadata does not match original document.",
          field,
        ),
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE MISSING FIELDS                                                  */
  /* ------------------------------------------------------------------------ */

  for (const field of missingFields) {
    if (
      !isSafeField(field) ||
      !allowedFields.has(field) ||
      hasOwnField(item.previous, field)
    ) {
      issues.push(
        createIssue(
          item,
          "INVALID_MISSING_FIELD",
          "Invalid original missing-field declaration.",
          typeof field === "string" ? field : undefined,
        ),
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE EVERY CHANGE                                                    */
  /* ------------------------------------------------------------------------ */

  for (const field of changedFields) {
    if (!isSafeField(field)) {
      issues.push(
        createIssue(item, "UNSAFE_CHANGE_FIELD", "Unsafe migration operation."),
      );

      continue;
    }

    if (PROTECTED_FIELDS.has(field)) {
      issues.push(
        createIssue(
          item,
          "PROTECTED_FIELD_MODIFICATION",
          "Migration cannot modify protected fields.",
          field,
        ),
      );
    }

    if (!allowedFields.has(field)) {
      issues.push(
        createIssue(
          item,
          "UNAUTHORIZED_FIELD_MODIFICATION",
          "Field is not approved for migration.",
          field,
        ),
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE SET VALUES                                                      */
  /* ------------------------------------------------------------------------ */

  for (const field of setFields) {
    const value = item.changes.set[field];

    if (value === undefined) {
      issues.push(
        createIssue(
          item,
          "UNDEFINED_SET_VALUE",
          "Use an explicit unset operation instead of undefined.",
          field,
        ),
      );

      continue;
    }

    if (typeof value === "number" && !Number.isFinite(value)) {
      issues.push(
        createIssue(
          item,
          "INVALID_NUMERIC_VALUE",
          "Migration cannot assign non-finite numbers.",
          field,
        ),
      );
    }

    if (
      hasOwnField(item.previous, field) &&
      areMigrationValuesEqual(item.previous[field], value)
    ) {
      issues.push(
        createIssue(
          item,
          "UNCHANGED_SET_VALUE",
          "Set operation would not change the original value.",
          field,
        ),
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE UNSET VALUES                                                    */
  /* ------------------------------------------------------------------------ */

  for (const field of unsetFields) {
    if (isSafeField(field) && !hasOwnField(item.previous, field)) {
      issues.push(
        createIssue(
          item,
          "UNSET_MISSING_FIELD",
          "Cannot unset an already missing field.",
          field,
        ),
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE ACTION CONSISTENCY                                              */
  /* ------------------------------------------------------------------------ */

  if (item.action === "UPDATE" && changedFields.length === 0) {
    issues.push(
      createIssue(
        item,
        "EMPTY_UPDATE",
        "Update action requires at least one change.",
      ),
    );
  }

  if (item.action !== "UPDATE" && changedFields.length > 0) {
    issues.push(
      createIssue(
        item,
        "UNEXPECTED_CHANGE_SET",
        "Non-update actions cannot contain changes.",
      ),
    );
  }

  return createIntegrityResult(1, issues);
}

/* ========================================================================== */
/* VALIDATE COMPLETE MIGRATION PLAN                                           */
/* ========================================================================== */

export function validateMigrationIntegrity(
  plan: MigrationPlan,
): MigrationIntegrityResult {
  const issues: MigrationIntegrityIssue[] = [];

  const seenRecords = new Set<string>();

  const seenCollections = new Set<string>();

  if (
    !isRecord(plan) ||
    !Array.isArray(plan.records) ||
    !Array.isArray(plan.collections)
  ) {
    return createIntegrityResult(0, [
      {
        collection: "MIGRATION_PLAN",

        code: "INVALID_PLAN",

        message: "Invalid migration plan structure.",

        severity: "ERROR",
      },
    ]);
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE COLLECTION SUMMARIES                                            */
  /* ------------------------------------------------------------------------ */

  for (const summary of plan.collections) {
    if (!isRecord(summary) || !isSafeCollection(summary.collection)) {
      issues.push({
        collection: "MIGRATION_PLAN",

        code: "INVALID_COLLECTION_SUMMARY",

        message: "Invalid collection summary.",

        severity: "ERROR",
      });

      continue;
    }

    if (seenCollections.has(summary.collection)) {
      issues.push({
        collection: summary.collection,

        code: "DUPLICATE_COLLECTION_SUMMARY",

        message: "Duplicate collection summary.",

        severity: "ERROR",
      });
    }

    seenCollections.add(summary.collection);
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE RECORDS                                                         */
  /* ------------------------------------------------------------------------ */

  for (const item of plan.records) {
    if (!isRecord(item)) {
      issues.push({
        collection: "MIGRATION_PLAN",

        code: "INVALID_PLAN_ITEM",

        message: "Invalid migration plan item.",

        severity: "ERROR",
      });

      continue;
    }

    const result = validateMigrationPlanItem(item);

    issues.push(...result.issues);

    if (!seenCollections.has(item.collection)) {
      issues.push(
        createIssue(
          item,
          "UNDECLARED_COLLECTION",
          "Record collection is missing from migration summary.",
        ),
      );
    }

    if (!isObjectId(item.documentId)) {
      continue;
    }

    const recordKey = `${item.collection}:` + item.documentId.toHexString();

    if (seenRecords.has(recordKey)) {
      issues.push(
        createIssue(
          item,
          "DUPLICATE_MIGRATION_RECORD",
          "Document appears more than once in the migration plan.",
        ),
      );
    }

    seenRecords.add(recordKey);
  }

  /* ------------------------------------------------------------------------ */
  /* RECONCILE COLLECTION COUNTS                                              */
  /* ------------------------------------------------------------------------ */

  for (const summary of plan.collections) {
    if (!isRecord(summary) || !isSafeCollection(summary.collection)) {
      continue;
    }

    const records = plan.records.filter(
      (item) => isRecord(item) && item.collection === summary.collection,
    );

    const expected = {
      inspected: records.length,

      pending: records.filter((item) => item.action === "UPDATE").length,

      alreadyMigrated: records.filter(
        (item) => item.action === "ALREADY_MIGRATED",
      ).length,

      skipped: records.filter((item) => item.action === "SKIP").length,

      conflicts: records.filter((item) => item.action === "CONFLICT").length,
    };

    for (const field of Object.keys(expected) as Array<keyof typeof expected>) {
      if (summary[field] !== expected[field]) {
        issues.push({
          collection: summary.collection,

          field,

          code: "COLLECTION_COUNT_MISMATCH",

          message: `Expected ${expected[field]} ` + `for ${field}.`,

          severity: "ERROR",
        });
      }
    }
  }

  return createIntegrityResult(plan.records.length, issues);
}

/* ========================================================================== */
/* ASSERT VALID MIGRATION ITEM                                                */
/* ========================================================================== */

export function assertValidMigrationItem(item: MigrationPlanItem): void {
  const result = validateMigrationPlanItem(item);

  if (!result.valid) {
    throw new Error(
      `Invalid migration item: ` +
        `${item.collection}/${item.identifier}. ` +
        result.issues.map((issue) => issue.code).join(", "),
    );
  }
}

/* ========================================================================== */
/* ASSERT VALID MIGRATION PLAN                                                */
/* ========================================================================== */

export function assertValidMigrationPlan(plan: MigrationPlan): void {
  const result = validateMigrationIntegrity(plan);

  if (!result.valid) {
    throw new Error(
      `Migration integrity validation failed ` +
        `with ${result.errors} error(s).`,
    );
  }
}

/* ========================================================================== */
/* BUILD INDEPENDENT EXPECTED DOCUMENT                                        */
/* ========================================================================== */

export function buildExpectedMigrationDocument(
  item: MigrationPlanItem,
): MigrationDocument {
  assertValidMigrationItem(item);

  const expected = cloneMigrationBson(item.previous) as MigrationDocument;

  if (item.action !== "UPDATE") {
    return expected;
  }

  for (const [field, value] of Object.entries(item.changes.set)) {
    expected[field] = cloneMigrationBson(value);
  }

  for (const field of item.changes.unset) {
    delete expected[field];
  }

  assertSafeMigrationBson(expected);

  return expected;
}

/* ========================================================================== */
/* VERIFY MIGRATED DOCUMENT                                                   */
/* ========================================================================== */

export function verifyMigratedDocument(
  item: MigrationPlanItem,

  actual: MigrationDocument,
): MigrationIntegrityResult {
  const issues: MigrationIntegrityIssue[] = [];

  const expected = buildExpectedMigrationDocument(item);

  const changedFields = new Set([
    ...Object.keys(item.changes.set),
    ...item.changes.unset,
  ]);

  const fields = new Set([...Object.keys(expected), ...Object.keys(actual)]);

  for (const field of fields) {
    const expectedExists = hasOwnField(expected, field);

    const actualExists = hasOwnField(actual, field);

    const valuesMatch =
      expectedExists === actualExists &&
      (!expectedExists ||
        areMigrationValuesEqual(expected[field], actual[field]));

    if (!valuesMatch) {
      issues.push(
        createIssue(
          item,

          changedFields.has(field)
            ? "MIGRATION_VALUE_MISMATCH"
            : "PROTECTED_DATA_CHANGED",

          changedFields.has(field)
            ? "Migrated field differs from expected value."
            : "Original document data was unexpectedly modified.",

          field,
        ),
      );
    }
  }

  return createIntegrityResult(1, issues);
}

/* ========================================================================== */
/* ASSERT MIGRATED DOCUMENT                                                   */
/* ========================================================================== */

export function assertMigratedDocument(
  item: MigrationPlanItem,

  actual: MigrationDocument,
): void {
  const result = verifyMigratedDocument(item, actual);

  if (!result.valid) {
    throw new Error(
      `Post-migration verification failed: ` +
        `${item.collection}/${item.identifier}. ` +
        result.issues
          .map((issue) => `${issue.code}:${issue.field ?? ""}`)
          .join(", "),
    );
  }
}

/* ========================================================================== */
/* BUILD INDEPENDENT ROLLBACK CHANGES                                          */
/* ========================================================================== */

export function buildRollbackChanges(
  item: MigrationPlanItem,
): MigrationChanges {
  assertValidMigrationItem(item);

  const changes: MigrationChanges = {
    set: {},
    unset: [],
  };

  if (item.action !== "UPDATE") {
    return changes;
  }

  const changedFields = new Set([
    ...Object.keys(item.changes.set),
    ...item.changes.unset,
  ]);

  for (const field of changedFields) {
    if (hasOwnField(item.previous, field)) {
      const originalValue = item.previous[field];

      if (originalValue === undefined) {
        throw new Error(`Cannot safely restore undefined field: ${field}`);
      }

      changes.set[field] = cloneMigrationBson(originalValue);
    } else {
      changes.unset.push(field);
    }
  }

  assertSafeMigrationBson(changes.set);

  return changes;
}

/* ========================================================================== */
/* VERIFY ROLLBACK RESULT                                                     */
/* ========================================================================== */

export function verifyRestoredDocument(
  item: MigrationPlanItem,

  restored: MigrationDocument,
): MigrationIntegrityResult {
  assertValidMigrationItem(item);

  const issues: MigrationIntegrityIssue[] = [];

  const fields = new Set([
    ...Object.keys(item.previous),
    ...Object.keys(restored),
  ]);

  for (const field of fields) {
    const originalExists = hasOwnField(item.previous, field);

    const restoredExists = hasOwnField(restored, field);

    if (
      originalExists !== restoredExists ||
      (originalExists &&
        !areMigrationValuesEqual(item.previous[field], restored[field]))
    ) {
      issues.push(
        createIssue(
          item,
          "ROLLBACK_VALUE_MISMATCH",
          "Restored document differs from original backup.",
          field,
        ),
      );
    }
  }

  return createIntegrityResult(1, issues);
}

/* ========================================================================== */
/* ASSERT RESTORED DOCUMENT                                                   */
/* ========================================================================== */

export function assertRestoredDocument(
  item: MigrationPlanItem,

  restored: MigrationDocument,
): void {
  const result = verifyRestoredDocument(item, restored);

  if (!result.valid) {
    throw new Error(
      `Rollback verification failed: ` +
        `${item.collection}/${item.identifier}.`,
    );
  }
}
