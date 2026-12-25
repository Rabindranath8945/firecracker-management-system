import type { BACKUP_COLLECTIONS } from "../constants/backup.constants.js";

export type CollectionName = (typeof BACKUP_COLLECTIONS)[number];
export type RecordDocument = Record<string, unknown>;
export type BackupPayload = {
  businessId: string;
  ownerId: string;
  createdAt: string;
  collections: Record<CollectionName, RecordDocument[]>;
};

export interface RestorePreview {
  verified: true;
  createdAt: string;
  collections: Array<{
    collection: CollectionName;
    backupRecords: number;
    currentRecords: number;
  }>;
  restoreAllowed: false;
  reason: string;
}
