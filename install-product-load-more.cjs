const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const rootArg = process.argv[2];
if (!rootArg) {
  console.error('Usage: install-product-load-more.cmd "D:\\firecracker-management-system"');
  process.exit(1);
}
const root = path.resolve(rootArg);
const file = "frontend/features/products/pages/ProductsPage.tsx";
const files = [
  [file, "6a4ebe8d552d4a92fc38ef0a77ca6ee1cc947f87b4603ec4170d047f542802f5"],
  ["frontend/features/products/hooks/useProductListing.ts", null],
  ["frontend/features/products/hooks/product-listing.contract.ts", null],
  ["frontend/scripts/test-product-load-more.mjs", null],
];
const hash = p => crypto.createHash("sha256")
  .update(fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n")).digest("hex");
if (!fs.existsSync(path.join(root, "frontend", "package.json"))) {
  console.error("INSTALL STOPPED — specify the ERP project root.");
  process.exit(1);
}
const conflicts = [];
const pending = [];
for (const [name, original] of files) {
  const target = path.join(root, name);
  const source = path.join(__dirname, name);
  if (fs.existsSync(target)) {
    if (hash(target) === hash(source)) continue;
    if (original === null || hash(target) !== original) { conflicts.push(name); continue; }
  } else if (original !== null) { conflicts.push(name); continue; }
  pending.push({ target, source, name, existed: fs.existsSync(target) });
}
if (conflicts.length) {
  console.error("INSTALL STOPPED — local files differ; nothing copied. Request a targeted merge:");
  for (const name of conflicts) console.error(name);
  process.exit(1);
}
if (!pending.length) { console.log("Product Load More is already installed."); process.exit(0); }
const backup = path.join(root, "OneHub-Product-Listing-backup-" + Date.now());
for (const row of pending) {
  if (!row.existed) continue;
  const dest = path.join(backup, row.name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(row.target, dest);
}
const written = [];
try {
  for (const row of pending) {
    fs.mkdirSync(path.dirname(row.target), { recursive: true });
    written.push(row);
    fs.copyFileSync(row.source, row.target);
    if (hash(row.target) !== hash(row.source)) throw new Error("Verification failed: " + row.name);
  }
} catch (error) {
  for (const row of written.reverse()) {
    if (row.existed) fs.copyFileSync(path.join(backup, row.name), row.target);
    else fs.rmSync(row.target, { force: true });
  }
  console.error("INSTALL FAILED — changes rolled back.", error.message);
  process.exit(1);
}
console.log("PRODUCT LOAD MORE INSTALLED — frontend only, no database connection.");
if (fs.existsSync(backup)) console.log("Original files backed up at: " + backup);
