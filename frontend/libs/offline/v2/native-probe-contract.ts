// Pure fixture helpers. No real workspace ID, token, backend call or API import.
export const PROBE_KEY = "onehub_native_probe_v1";
export const diagnosticsEnabled = () =>
  process.env.NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS === "true";
export function probeNames(token: string): [string, string] {
  if (!/^[a-f0-9]{32}$/.test(token))
    throw new Error("Invalid diagnostic identifier.");
  return [
    "onehub_native_probe_" + token + "_a",
    "onehub_native_probe_" + token + "_b",
  ];
}
export const fixtures = [
  {
    user: "a".repeat(24),
    business: "1".repeat(24),
    id: "11111111-1111-4111-8111-111111111111",
    label: "Native test A",
  },
  {
    user: "b".repeat(24),
    business: "2".repeat(24),
    id: "22222222-2222-4222-8222-222222222222",
    label: "Native test B",
  },
] as const;
export type ProbeFixture = (typeof fixtures)[number];
export function fixtureRequest(f: ProbeFixture) {
  return {
    id: f.id,
    entity: "CATEGORY",
    operation: "CREATE",
    createdAt: "2026-01-01T00:00:00.000Z",
    data: { name: f.label, isActive: true },
  };
}
export function verifyFixture(owner: unknown, rows: unknown, f: ProbeFixture) {
  if (
    !owner ||
    typeof owner !== "object" ||
    !("user_id" in owner) ||
    !("business_id" in owner) ||
    owner.user_id !== f.user ||
    owner.business_id !== f.business
  )
    throw new Error("Native probe ownership mismatch.");
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new Error("Native probe expected exactly one draft.");
  const r = rows[0];
  if (
    !r ||
    r.id !== f.id ||
    r.state !== "DRAFT" ||
    r.request !== JSON.stringify(fixtureRequest(f))
  )
    throw new Error("Native outbox persistence or isolation mismatch.");
}
