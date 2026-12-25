import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { randomUUID } from "node:crypto";

type Target = {
  path: string;
  business: string;
  owner: string;
  session?: string;
};
const targets: Target[] = [
  {
    path: "src/modules/purchase/services/purchase.service.ts",
    business: "workspace.businessId",
    owner: "workspace.ownerId",
    session: "session",
  },
  {
    path: "src/modules/sales/builders/sale.builder.ts",
    business: "workspace.businessId",
    owner: "workspace.ownerId",
    session: "session",
  },
  {
    path: "src/modules/sales/pdf/invoice.service.ts",
    business: "workspace.businessId",
    owner: "workspace.ownerId",
  },
  {
    path: "src/modules/sales/services/sales.service.ts",
    business: "businessId",
    owner: "ownerId",
  },
  {
    path: "src/modules/sales/workflows/create-sale.workflow.ts",
    business: "businessId",
    owner: "ownerId",
    session: "session",
  },
];
const modulePath = "../../settings/helpers/settings-scope.js";
const marker = `import { settingsScopeForBusiness } from "${modulePath}";`;
const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function patch(source: string, target: Target): string {
  const args = [target.business, target.owner, target.session]
    .filter(Boolean)
    .join(", ");
  const replacement = `await settingsScopeForBusiness(${args})`;
  const regex = new RegExp(
    `\\{\\s*["']users\\.businessId["']\\s*:\\s*${esc(target.business)}\\s*,\\s*createdBy\\s*:\\s*${esc(target.owner)}\\s*,\\s*isActive\\s*:\\s*true\\s*,?\\s*\\}`,
    "g",
  );
  const matches = [...source.matchAll(regex)];
  if (
    matches.length === 0 &&
    source.includes("settingsScopeForBusiness(") &&
    source.includes(modulePath)
  )
    return source;
  if (matches.length !== 1)
    throw new Error(
      "Expected exactly one reviewed unscoped settings filter in " +
        target.path +
        "; no files changed.",
    );
  let output = source.replace(regex, replacement);
  if (!output.includes(modulePath)) {
    const settingsImport =
      /import\s+Settings\s+from\s+["']\.\.\/\.\.\/settings\/models\/settings\.model\.js["'];/;
    if (!settingsImport.test(output))
      throw new Error("Settings import differs: " + target.path);
    output = output.replace(settingsImport, (found) => found + "\n" + marker);
  }
  if (
    output.includes('"users.businessId"') ||
    output.includes("'users.businessId'")
  )
    throw new Error(
      "Additional raw settings filter needs manual review: " + target.path,
    );
  return output;
}
async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--check", "--apply"].includes(args[0]!))
    throw new Error("Use --check or --apply (source only; no database).");
  const apply = args[0] === "--apply";
  const edits: { path: string; before: string; after: string }[] = [];
  for (const target of targets) {
    const before = await readFile(resolve(target.path), "utf8");
    const after = patch(before, target);
    edits.push({ path: target.path, before, after });
  }
  console.table(
    edits.map((edit) => ({
      file: edit.path,
      change:
        edit.before !== edit.after ? "REVIEWED REPLACEMENT" : "ALREADY PATCHED",
    })),
  );
  const changed = edits.filter((edit) => edit.before !== edit.after);
  if (!apply || !changed.length) {
    console.log(
      apply
        ? "ALL SETTINGS CALLERS ALREADY PATCHED"
        : "SETTINGS CALLER PATCH CHECK PASSED — NO FILE CHANGES",
    );
    return;
  }

  // Snapshot every affected source file before changing any. Keep the user's
  // other edits intact, changing only the matched settings filter and import.
  const folder = resolve(
    "migration-backups",
    "settings-callers-source-" + randomUUID(),
  );
  for (const edit of changed) {
    const backup = resolve(folder, edit.path);
    await mkdir(dirname(backup), { recursive: true });
    await writeFile(backup, edit.before, { encoding: "utf8", flag: "wx" });
  }
  for (const edit of changed) {
    if ((await readFile(resolve(edit.path), "utf8")) !== edit.before)
      throw new Error("Source changed concurrently; no source edits applied.");
  }
  for (const edit of changed) {
    const path = resolve(edit.path);
    const temp = path + "." + randomUUID() + ".tmp";
    await writeFile(temp, edit.after, { encoding: "utf8", flag: "wx" });
    await rename(temp, path);
  }
  console.log("Source backup:", folder);
  console.log("SETTINGS CALLER PATCH APPLIED — NO DATABASE CONNECTION");
}
main().catch((error: unknown) => {
  console.error(
    "SETTINGS CALLER PATCH STOPPED:",
    error instanceof Error ? error.message : "Unknown error",
  );
  console.error("Inspect source and backup before retrying.");
  process.exitCode = 1;
});
