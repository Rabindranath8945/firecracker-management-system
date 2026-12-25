/* ========================================================================== */
/* HEADER NORMALIZATION                                                       */
/* ========================================================================== */

function normalizeHeader(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/* ========================================================================== */
/* SAFE FIELD VALIDATION                                                      */
/* ========================================================================== */

function isSafeField(field: string): boolean {
  return (
    /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field) &&
    !["__proto__", "prototype", "constructor"].includes(field)
  );
}

/* ========================================================================== */
/* EXCEL ROW MAPPER                                                           */
/* ========================================================================== */

export function mapExcelRows(
  rows: Record<string, unknown>[],

  mapping: Record<string, string>,

  requiredFields: readonly string[] = [],
): Record<string, unknown>[] {
  if (!Array.isArray(rows)) {
    throw new Error("Invalid Excel rows.");
  }

  if (rows.length === 0) {
    return [];
  }

  const mappingEntries = Object.entries(mapping);

  if (mappingEntries.length === 0) {
    throw new Error("Excel column mapping is required.");
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE MAPPING CONFIGURATION                                           */
  /* ------------------------------------------------------------------------ */

  const normalizedMappings = new Set<string>();

  for (const [header, field] of mappingEntries) {
    const normalized = normalizeHeader(header);

    if (!normalized) {
      throw new Error("Invalid Excel mapping header.");
    }

    if (normalizedMappings.has(normalized)) {
      throw new Error(`Duplicate mapping header: ${header}.`);
    }

    normalizedMappings.add(normalized);

    if (!isSafeField(field)) {
      throw new Error(`Invalid Excel mapping field: ${field}.`);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* READ AVAILABLE HEADERS                                                   */
  /* ------------------------------------------------------------------------ */

  const availableHeaders = new Map<string, string>();

  for (const header of Object.keys(rows[0] ?? {})) {
    const normalized = normalizeHeader(header);

    if (availableHeaders.has(normalized)) {
      throw new Error(`Duplicate normalized Excel header: ${header}.`);
    }

    availableHeaders.set(normalized, header);
  }

  /* ------------------------------------------------------------------------ */
  /* RESOLVE COLUMN MAPPING                                                   */
  /* ------------------------------------------------------------------------ */

  const candidates = mappingEntries.map(([excelColumn, field]) => ({
    excelColumn,

    field,

    actualHeader: availableHeaders.get(normalizeHeader(excelColumn)),
  }));

  // Aliases are allowed, but two supplied columns for one field are ambiguous.
  const resolvedMapping = candidates.filter(
    (entry) => entry.actualHeader !== undefined,
  );
  const suppliedFields = new Set<string>();
  for (const entry of resolvedMapping) {
    if (suppliedFields.has(entry.field)) {
      throw new Error(
        `Multiple Excel columns supplied for field: ${entry.field}.`,
      );
    }
    suppliedFields.add(entry.field);
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE REQUIRED FIELDS                                                 */
  /* ------------------------------------------------------------------------ */

  for (const requiredField of requiredFields) {
    const column = candidates.find((entry) => entry.field === requiredField);

    if (!column) {
      throw new Error(`Required field is not configured: ${requiredField}.`);
    }

    if (!suppliedFields.has(requiredField)) {
      throw new Error(
        `Required Excel column is missing: ${column.excelColumn}.`,
      );
    }
  }

  if (!resolvedMapping.some((entry) => entry.actualHeader !== undefined)) {
    throw new Error("No recognized Excel columns were found.");
  }

  /* ------------------------------------------------------------------------ */
  /* MAP ROWS                                                                 */
  /* ------------------------------------------------------------------------ */

  return rows.map((row) => {
    const item: Record<string, unknown> = Object.create(null);

    for (const entry of resolvedMapping) {
      item[entry.field] =
        entry.actualHeader !== undefined ? row[entry.actualHeader] : undefined;
    }

    return item;
  });
}
