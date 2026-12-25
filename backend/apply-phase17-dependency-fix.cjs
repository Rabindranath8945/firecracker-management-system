// Manifest-only update. No database, network, subprocess, Git or lockfile writes.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = __dirname;
const manifestPath = path.join(root, "package.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
assert.equal(manifest.name, "backend", "Run inside the OneHub backend directory.");
assert.ok(manifest.dependencies?.exceljs, "Existing exceljs dependency required.");
for (const required of [
  "src/common/excel/utils/financial-workbook.ts",
  "src/scripts/check-phase17-production-config.ts",
  "src/scripts/test-phase17-spreadsheet-dependencies.ts",
]) assert.ok(fs.existsSync(path.join(root, required)), "Extract all ZIP files first: " + required);

const remaining = [];
function inspect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) inspect(full);
    else if (/\.(?:[cm]?[jt]sx?)$/i.test(entry.name)) {
      const code = fs.readFileSync(full, "utf8");
      if (/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["']xlsx(?:\/[^"']*)?["']/.test(code))
        remaining.push(path.relative(root, full));
    }
  }
}
inspect(path.join(root, "src"));
assert.equal(remaining.length, 0, "Legacy xlsx imports remain: " + remaining.join(", "));
manifest.overrides ??= {};
assert.ok(typeof manifest.overrides === "object" && !Array.isArray(manifest.overrides), "Unexpected overrides format.");
assert.ok(!Object.keys(manifest.overrides).some(key => key.startsWith("exceljs@")), "Review existing version-specific exceljs overrides first.");
manifest.overrides.exceljs ??= {};
assert.ok(typeof manifest.overrides.exceljs === "object" && !Array.isArray(manifest.overrides.exceljs), "Review existing exceljs override first.");
for (const [name, version] of Object.entries({ unzipper: "0.12.5", uuid: "11.1.1" })) {
  const old = manifest.overrides.exceljs[name];
  assert.ok(old === undefined || old === version, "Review conflicting exceljs override: " + name);
  assert.ok(!Object.keys(manifest.overrides.exceljs).some(key => key.startsWith(name + "@")), "Review version-specific override: " + name);
  manifest.overrides.exceljs[name] = version;
}
for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
  if (manifest[section]) delete manifest[section].xlsx;
}
const backup = path.join(root, "package.phase17-before.json");
if (!fs.existsSync(backup)) fs.copyFileSync(manifestPath, backup, fs.constants.COPYFILE_EXCL);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("Manifest updated; original backed up to package.phase17-before.json.");
console.log("Next: npm install, then test-phase17-release-security.cmd.");
