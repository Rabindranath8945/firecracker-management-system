// Read-only configuration audit. No mongoose import, database connection,
// outbound requests, secret logging, environment mutation or file writes.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

const file = resolve(process.cwd(), ".env");
const values: Record<string, string> = existsSync(file)
  ? parse(readFileSync(file))
  : {};
const get = (name: string) => process.env[name] ?? values[name] ?? "";
let failures = 0;
function check(label: string, ok: boolean) {
  console.log((ok ? "[PASS] " : "[BLOCK] ") + label);
  if (!ok) failures++;
}
function warn(label: string) {
  console.log("[REVIEW] " + label);
}
console.log("ONEHUB PHASE 17 PRODUCTION CONFIG CHECK — NO DATABASE CONNECTION");
check("NODE_ENV is production", get("NODE_ENV") === "production");
const mongo = get("MONGODB_URI");
check(
  "MongoDB URI is configured",
  /^mongodb(?:\+srv)?:\/\/[^\s]+$/.test(mongo),
);
const access = get("ACCESS_TOKEN_SECRET"),
  refresh = get("REFRESH_TOKEN_SECRET");
check("Access secret is at least 32 bytes", Buffer.byteLength(access) >= 32);
check("Refresh secret is at least 32 bytes", Buffer.byteLength(refresh) >= 32);
check(
  "Access and refresh secrets differ",
  !!access && !!refresh && access !== refresh,
);
check("Google client ID configured", get("GOOGLE_CLIENT_ID").trim().length > 0);
const port = get("PORT") || "5000";
check(
  "Valid TCP port",
  /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535,
);
const origins = get("CORS_ORIGINS")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
function validOrigin(value: string) {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.origin === value &&
      !parsed.username &&
      !parsed.password &&
      !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}
check(
  "Explicit HTTPS frontend origins for web production",
  origins.length > 0 && origins.every(validOrigin),
);
for (const name of new Set([
  ...Object.keys(process.env),
  ...Object.keys(values),
])) {
  if (/^ONEHUB_SYNC_[A-Z0-9_]+$/.test(name)) {
    const value = get(name);
    check(
      name + " has explicit boolean value",
      value === "true" || value === "false",
    );
    if (value === "true")
      warn(
        name +
          " enabled; confirm staging authorization and index readiness before deploy.",
      );
  }
}
warn(
  "Actual TLS, reverse-proxy trust, distributed rate limits and Google OAuth must be verified in staging.",
);
warn(
  "Confirm required indexes and explicit collection provisioning from migration records. No live index inspection here.",
);
warn(
  "Review public upload paths, data retention, backups and production access policies.",
);
warn(
  "Run npm audit --omit=dev separately if authorized to query the package registry.",
);
if (failures) {
  console.log(
    "PRODUCTION CONFIG CHECK BLOCKED: " +
      failures +
      " item(s). This is separate from local regression.",
  );
  process.exitCode = 1;
} else
  console.log(
    "PRODUCTION CONFIG STATIC CHECK PASSED; staging verification still required.",
  );
