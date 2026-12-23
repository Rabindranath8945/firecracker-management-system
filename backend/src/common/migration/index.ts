/* ========================================================================== */
/* MIGRATION TYPES                                                            */
/* ========================================================================== */

export type * from "./migration.types.js";

/* ========================================================================== */
/* BACKUP ENGINE                                                              */
/* ========================================================================== */

export {
  serializeMigrationData,
  deserializeMigrationData,
  createMigrationChecksum,
  verifyMigrationChecksum,
  createMigrationPlanChecksum,
  createMigrationBackup,
  loadMigrationBackup,
  getMigrationBackupSummary,
} from "./migration-backup.js";

/* ========================================================================== */
/* INTEGRITY ENGINE                                                           */
/* ========================================================================== */

export {
  hasOwnField,
  areMigrationValuesEqual,
  areMigrationDocumentsEqual,
  validateMigrationPlanItem,
  validateMigrationIntegrity,
  assertValidMigrationItem,
  assertValidMigrationPlan,
  buildExpectedMigrationDocument,
  verifyMigratedDocument,
  assertMigratedDocument,
  buildRollbackChanges,
  verifyRestoredDocument,
  assertRestoredDocument,
} from "./migration-integrity.js";

/* ========================================================================== */
/* TRANSACTION ENGINE                                                         */
/* ========================================================================== */

export {
  executeMigrationTransaction,
  executeMigrationRollback,
} from "./migration-transaction.js";

/* ========================================================================== */
/* TRANSACTION TYPES                                                          */
/* ========================================================================== */

export type {
  MigrationTransactionOptions,
  MigrationRollbackOptions,
} from "./migration-transaction.js";

/* ========================================================================== */
/* OWNERSHIP MIGRATION POLICY                                                 */
/* ========================================================================== */

export { assertOwnershipMigrationPolicy } from "./migration-policy.js";

/* ========================================================================== */
/* BSON SAFETY                                                                */
/* ========================================================================== */

export {
  assertSafeMigrationBson,
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
  cloneMigrationBson,
} from "./migration-bson.js";

/* ========================================================================== */
/* INDEX SNAPSHOT VALIDATION                                                  */
/* ========================================================================== */

export { assertValidMigrationIndexSnapshots } from "./migration-index.js";

/* ========================================================================== */
/* INDEX EXPRESSION CODEC                                                     */
/* ========================================================================== */

export {
  encodeMigrationIndexExpression,
  decodeMigrationIndexExpression,
  serializeMigrationIndexExpression,
  deserializeMigrationIndexExpression,
} from "./migration-index-codec.js";
