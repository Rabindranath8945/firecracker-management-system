import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  BACKUP_COLLECTIONS,
  MAX_RECORDS,
  MAX_PAYLOAD_BYTES,
} from "../constants/backup.constants.js";
import type {
  BackupPayload,
  RecordDocument,
  RestorePreview,
} from "../interfaces/backup.interface.js";
import { authorizeBackupWorkspace } from "../helpers/backup-workspace.js";
import {
  decodeBackup,
  encodeBackup,
  signingKey,
} from "../helpers/backup.codec.js";
import { denied, sizeExceeded } from "../helpers/backup-errors.js";
import { database, snapshot } from "../repositories/backup.repositories.js";

export async function createBusinessBackup(
  workspace: BusinessWorkspace,
): Promise<Buffer> {
  const key = signingKey();
  return snapshot(async (session) => {
    const businessId = await authorizeBackupWorkspace(workspace, session);
    const collections = {} as BackupPayload["collections"];
    let count = 0;
    let bytes = 0;
    for (const name of BACKUP_COLLECTIONS) {
      const docs: RecordDocument[] = [];
      const cursor = database()
        .collection(name)
        .find({ businessId }, { session, promoteValues: false, batchSize: 100 })
        .sort({ _id: 1 });
      try {
        for await (const doc of cursor) {
          if (++count > MAX_RECORDS) sizeExceeded();
          bytes += Buffer.byteLength(serializeSafeMigrationBson(doc));
          if (bytes > MAX_PAYLOAD_BYTES) sizeExceeded();
          docs.push(doc);
        }
      } finally {
        await cursor.close();
      }
      collections[name] = docs;
    }
    return encodeBackup(
      {
        businessId: workspace.businessId,
        ownerId: workspace.ownerId,
        createdAt: new Date().toISOString(),
        collections,
      },
      key,
    );
  });
}

export async function previewBusinessRestore(
  workspace: BusinessWorkspace,
  file: Buffer,
): Promise<RestorePreview> {
  const key = signingKey();
  return snapshot(async (session) => {
    const businessId = await authorizeBackupWorkspace(workspace, session);
    const backup = decodeBackup(file, key);
    if (
      backup.businessId !== workspace.businessId ||
      backup.ownerId !== workspace.ownerId
    )
      denied();
    const collections: RestorePreview["collections"] = [];
    for (const name of BACKUP_COLLECTIONS) {
      collections.push({
        collection: name,
        backupRecords: backup.collections[name].length,
        currentRecords: await database()
          .collection(name)
          .countDocuments({ businessId }, { session }),
      });
    }
    return {
      verified: true,
      createdAt: backup.createdAt,
      collections,
      restoreAllowed: false,
      reason:
        "Restore execution is disabled pending a verified recovery workflow. Counts do not prove that records match.",
    };
  });
}
