import type { Types } from "mongoose";

/* ========================================================================== */
/* MIGRATION MODES                                                            */
/* ========================================================================== */

export type MigrationMode = "PREVIEW" | "APPLY" | "ROLLBACK";

/* ========================================================================== */
/* MIGRATION ACTIONS                                                          */
/* ========================================================================== */

export type MigrationAction =
  | "UPDATE"
  | "ALREADY_MIGRATED"
  | "SKIP"
  | "CONFLICT";

/* ========================================================================== */
/* MIGRATION STATUS                                                           */
/* ========================================================================== */

export type MigrationStatus =
  | "PENDING"
  | "VALIDATED"
  | "BACKUP_CREATED"
  | "BACKUP_VERIFIED"
  | "APPLIED"
  | "VERIFIED"
  | "ROLLED_BACK"
  | "FAILED";

/* ========================================================================== */
/* DATABASE DOCUMENT                                                          */
/* ========================================================================== */

export interface MigrationDocument {
  _id: Types.ObjectId;

  [key: string]: unknown;
}

/* ========================================================================== */
/* MIGRATION TARGET                                                           */
/* ========================================================================== */

export interface MigrationTarget {
  businessId: Types.ObjectId;

  businessName: string;

  ownerId: Types.ObjectId;
}

/* ========================================================================== */
/* MIGRATION CHANGES                                                          */
/* ========================================================================== */

export interface MigrationChanges {
  set: Record<string, unknown>;

  unset: string[];
}

/* ========================================================================== */
/* MIGRATION PLAN ITEM                                                        */
/* ========================================================================== */

export interface MigrationPlanItem<
  T extends MigrationDocument = MigrationDocument,
> {
  collection: string;

  documentId: Types.ObjectId;

  identifier: string;

  action: MigrationAction;

  previous: T;

  changes: MigrationChanges;

  allowedFields: string[];

  missingFields: string[];

  reasons: string[];
}

/* ========================================================================== */
/* MIGRATION COLLECTION SUMMARY                                               */
/* ========================================================================== */

export interface MigrationCollectionSummary {
  collection: string;

  inspected: number;

  pending: number;

  alreadyMigrated: number;

  skipped: number;

  conflicts: number;
}

/* ========================================================================== */
/* MIGRATION PLAN                                                             */
/* ========================================================================== */

export interface MigrationPlan {
  version: 1;

  migrationId: string;

  migrationName: string;

  createdAt: Date;

  databaseName: string;

  target: MigrationTarget;

  collections: MigrationCollectionSummary[];

  records: MigrationPlanItem[];
}

/* ========================================================================== */
/* INDEX SNAPSHOT                                                             */
/* ========================================================================== */

export interface MigrationIndexSnapshot {
  collection: string;

  indexes: Record<string, unknown>[];
}

/* ========================================================================== */
/* BACKUP PAYLOAD                                                             */
/* ========================================================================== */

export interface MigrationBackupPayload {
  formatVersion: 1 | 2;

  createdAt: Date;

  migrationId: string;

  migrationName: string;

  databaseName: string;

  planChecksum: string;

  plan: MigrationPlan;

  indexes: MigrationIndexSnapshot[];
}

/* ========================================================================== */
/* BACKUP ENVELOPE                                                            */
/* ========================================================================== */

export interface MigrationBackupEnvelope {
  format: "ONEHUB_MIGRATION_BACKUP";

  formatVersion: 1 | 2;

  encoding: "CANONICAL_EXTENDED_JSON";

  checksumAlgorithm: "SHA-256";

  checksum: string;

  payload: string;
}

/* ========================================================================== */
/* BACKUP RESULT                                                              */
/* ========================================================================== */

export interface MigrationBackupResult {
  backupPath: string;

  checksum: string;

  sizeBytes: number;

  recordCount: number;

  verified: boolean;

  createdAt: Date;
}

/* ========================================================================== */
/* VERIFIED BACKUP                                                            */
/* ========================================================================== */

export interface VerifiedMigrationBackup {
  backupPath: string;

  checksum: string;

  payload: MigrationBackupPayload;
}

/* ========================================================================== */
/* INTEGRITY ISSUE                                                            */
/* ========================================================================== */

export type MigrationIssueSeverity = "WARNING" | "ERROR";

export interface MigrationIntegrityIssue {
  collection: string;

  documentId?: string;

  field?: string;

  code: string;

  message: string;

  severity: MigrationIssueSeverity;
}

/* ========================================================================== */
/* INTEGRITY RESULT                                                           */
/* ========================================================================== */

export interface MigrationIntegrityResult {
  valid: boolean;

  checkedRecords: number;

  errors: number;

  warnings: number;

  issues: MigrationIntegrityIssue[];
}

/* ========================================================================== */
/* MIGRATION EXECUTION RESULT                                                 */
/* ========================================================================== */

export interface MigrationExecutionResult {
  migrationId: string;

  mode: MigrationMode;

  status: MigrationStatus;

  inspectedRecords: number;

  modifiedRecords: number;

  unchangedRecords: number;

  skippedRecords: number;

  conflictRecords: number;

  startedAt: Date;

  completedAt: Date;

  backupPath?: string;

  backupChecksum?: string;
}

/* ========================================================================== */
/* ROLLBACK RESULT                                                            */
/* ========================================================================== */

export interface MigrationRollbackResult {
  migrationId: string;

  backupPath: string;

  inspectedRecords: number;

  restoredRecords: number;

  unchangedRecords: number;

  conflictRecords: number;

  startedAt: Date;

  completedAt: Date;

  verified: boolean;
}
