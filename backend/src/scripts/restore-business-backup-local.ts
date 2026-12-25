// Usage only on a separately prepared local recovery database. No dotenv.
import mongoose from "mongoose";
import { open } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { MAX_BACKUP_BYTES } from "../modules/backup/constants/backup.constants.js";
import {
  RECOVERY_DB_PATTERN,
  recoverBusinessRecords,
} from "../modules/backup/services/recovery.service.js";

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 5)
    throw new Error(
      "Usage: <recovery-db> <business-id> <owner-id> <absolute-backup-file> <absolute-safety-file>",
    );
  const [dbName, businessId, ownerId, inputPath, safetyPath] = args;
  if (
    !RECOVERY_DB_PATTERN.test(dbName) ||
    !/^[a-f0-9]{24}$/.test(businessId) ||
    !/^[a-f0-9]{24}$/.test(ownerId) ||
    !isAbsolute(inputPath) ||
    !isAbsolute(safetyPath) ||
    resolve(inputPath).toLowerCase() === resolve(safetyPath).toLowerCase()
  )
    throw new Error("Invalid recovery arguments. Refusing to connect.");
  const source = await open(inputPath, "r");
  let file: Buffer;
  try {
    const info = await source.stat();
    if (!info.isFile() || !info.size || info.size > MAX_BACKUP_BYTES)
      throw new Error("Invalid backup file size.");
    file = Buffer.alloc(info.size);
    const { bytesRead } = await source.read(file, 0, file.length, 0);
    if (bytesRead !== file.length || (await source.stat()).size !== info.size)
      throw new Error("Backup file changed while reading.");
  } finally {
    await source.close();
  }
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    {
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    },
  );
  console.log("LOCAL RECOVERY ONLY:", dbName);
  const result = await recoverBusinessRecords(
    { businessId, ownerId, userId: ownerId },
    file,
    safetyPath,
  );
  console.log("RECOVERY COMMITTED:", result);
  console.log("Safety backup retained at:", safetyPath);
}
main()
  .catch((error) => {
    console.error(
      "Recovery did not report success. Inspect the local receipt before retrying.",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
