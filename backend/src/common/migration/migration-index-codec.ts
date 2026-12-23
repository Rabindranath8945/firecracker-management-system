import {
  assertSafeMigrationBson,
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
} from "./migration-bson.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const MAX_DEPTH = 50;
const MAX_NODES = 100_000;

const UNSAFE_KEYS = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "_bsontype",
]);

const SUPPORTED_OPERATORS = new Set([
  "$eq",
  "$gt",
  "$gte",
  "$lt",
  "$lte",
  "$exists",
  "$type",
  "$and",
  "$or",
  "$in",
]);

const KEY_PREFIX = "k_";

interface CodecState {
  nodes: number;
  ancestors: WeakSet<object>;
}

/* ========================================================================== */
/* ERROR HANDLING                                                             */
/* ========================================================================== */

function reject(path: string, reason: string): never {
  throw new Error(`Invalid migration index expression at ${path}: ${reason}`);
}

/* ========================================================================== */
/* RECORD VALIDATION                                                          */
/* ========================================================================== */

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

/* ========================================================================== */
/* CODEC STATE                                                                */
/* ========================================================================== */

function createState(): CodecState {
  return {
    nodes: 0,
    ancestors: new WeakSet<object>(),
  };
}

function validateLimits(state: CodecState, depth: number, path: string): void {
  state.nodes++;

  if (state.nodes > MAX_NODES) {
    reject(path, "Maximum node count exceeded.");
  }

  if (depth > MAX_DEPTH) {
    reject(path, "Maximum nesting depth exceeded.");
  }
}

/* ========================================================================== */
/* PROPERTY VALIDATION                                                        */
/* ========================================================================== */

function validateExpressionKey(key: string, path: string): void {
  assertSafeMigrationBson(key);

  if (key.length === 0 || key.includes("\0") || UNSAFE_KEYS.has(key)) {
    reject(path, "Unsafe expression property.");
  }

  if (key.startsWith("$")) {
    if (!SUPPORTED_OPERATORS.has(key)) {
      reject(path, `Unsupported operator: ${key}`);
    }

    return;
  }

  for (const segment of key.split(".")) {
    if (
      segment.length === 0 ||
      segment.startsWith("$") ||
      UNSAFE_KEYS.has(segment)
    ) {
      reject(path, "Unsafe expression field path.");
    }
  }
}

/* ========================================================================== */
/* REVERSIBLE PROPERTY ENCODING                                               */
/* ========================================================================== */

function encodeKey(key: string, path: string): string {
  validateExpressionKey(key, path);

  return KEY_PREFIX + Buffer.from(key, "utf8").toString("hex");
}

function decodeKey(key: string, path: string): string {
  if (!/^k_(?:[0-9a-f]{2})+$/.test(key)) {
    reject(path, "Invalid encoded property.");
  }

  const decoded = Buffer.from(key.slice(KEY_PREFIX.length), "hex").toString(
    "utf8",
  );

  validateExpressionKey(decoded, path);

  if (encodeKey(decoded, path) !== key) {
    reject(path, "Non-canonical property encoding.");
  }

  return decoded;
}

/* ========================================================================== */
/* SAFE PROPERTY ACCESS                                                       */
/* ========================================================================== */

function readProperty(value: object, key: string, path: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);

  if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
    reject(path, "Accessor or hidden property is unsupported.");
  }

  return descriptor.value;
}

/* ========================================================================== */
/* RECURSIVE CODEC                                                            */
/* ========================================================================== */

function transform(
  value: unknown,
  mode: "ENCODE" | "DECODE",
  path: string,
  depth: number,
  state: CodecState,
): unknown {
  validateLimits(state, depth, path);

  if (value === null || typeof value !== "object") {
    assertSafeMigrationBson(value);

    return value;
  }

  if (state.ancestors.has(value)) {
    reject(path, "Circular reference detected.");
  }

  state.ancestors.add(value);

  try {
    /* ---------------------------------------------------------------------- */
    /* ARRAY HANDLING                                                         */
    /* ---------------------------------------------------------------------- */

    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        reject(path, "Unsupported array prototype.");
      }

      if (value.length > MAX_NODES) {
        reject(path, "Array exceeds supported size.");
      }

      for (const key of Reflect.ownKeys(value)) {
        if (key === "length") {
          continue;
        }

        if (
          typeof key !== "string" ||
          !/^(0|[1-9]\d*)$/.test(key) ||
          Number(key) >= value.length
        ) {
          reject(path, "Unexpected array property.");
        }
      }

      const result: unknown[] = [];

      for (let index = 0; index < value.length; index++) {
        const childPath = `${path}[${index}]`;

        const child = readProperty(value, String(index), childPath);

        result.push(transform(child, mode, childPath, depth + 1, state));
      }

      return result;
    }

    /* ---------------------------------------------------------------------- */
    /* BSON SCALAR HANDLING                                                   */
    /* ---------------------------------------------------------------------- */

    if (!isPlainRecord(value)) {
      assertSafeMigrationBson(value);

      return value;
    }

    /* ---------------------------------------------------------------------- */
    /* DOCUMENT HANDLING                                                      */
    /* ---------------------------------------------------------------------- */

    const result: Record<string, unknown> = Object.create(null);

    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") {
        reject(path, "Symbol property is unsupported.");
      }

      const childPath = `${path}[${JSON.stringify(key)}]`;

      const child = readProperty(value, key, childPath);

      const transformedKey =
        mode === "ENCODE"
          ? encodeKey(key, childPath)
          : decodeKey(key, childPath);

      if (Object.prototype.hasOwnProperty.call(result, transformedKey)) {
        reject(childPath, "Duplicate transformed property.");
      }

      result[transformedKey] = transform(
        child,
        mode,
        childPath,
        depth + 1,
        state,
      );
    }

    return result;
  } finally {
    state.ancestors.delete(value);
  }
}

/* ========================================================================== */
/* PUBLIC ENCODER                                                             */
/* ========================================================================== */

export function encodeMigrationIndexExpression(
  expression: unknown,
): Record<string, unknown> {
  if (!isPlainRecord(expression)) {
    reject("$", "Expected a plain expression document.");
  }

  const encoded = transform(expression, "ENCODE", "$", 0, createState());

  if (!isPlainRecord(encoded)) {
    reject("$", "Invalid encoded expression.");
  }

  assertSafeMigrationBson(encoded);

  return encoded;
}

/* ========================================================================== */
/* PUBLIC DECODER                                                             */
/* ========================================================================== */

export function decodeMigrationIndexExpression(
  encoded: unknown,
): Record<string, unknown> {
  assertSafeMigrationBson(encoded);

  if (!isPlainRecord(encoded)) {
    reject("$", "Expected an encoded expression document.");
  }

  const decoded = transform(encoded, "DECODE", "$", 0, createState());

  if (!isPlainRecord(decoded)) {
    reject("$", "Invalid decoded expression.");
  }

  return decoded;
}

/* ========================================================================== */
/* CANONICAL SERIALIZATION                                                    */
/* ========================================================================== */

export function serializeMigrationIndexExpression(expression: unknown): string {
  const encoded = encodeMigrationIndexExpression(expression);

  return serializeSafeMigrationBson(encoded);
}

/* ========================================================================== */
/* CANONICAL DESERIALIZATION                                                  */
/* ========================================================================== */

export function deserializeMigrationIndexExpression(
  serialized: string,
): Record<string, unknown> {
  const encoded = deserializeSafeMigrationBson(serialized);

  const decoded = decodeMigrationIndexExpression(encoded);

  const roundTrip = serializeMigrationIndexExpression(decoded);

  if (roundTrip !== serialized) {
    reject("$", "Expression round-trip verification failed.");
  }

  return decoded;
}
