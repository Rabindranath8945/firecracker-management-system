import mongoose from "mongoose";

/* ========================================================================== */
/* BSON CONFIGURATION                                                         */
/* ========================================================================== */

const BSON = mongoose.mongo.BSON;

const EJSON = BSON.EJSON;

const MAX_DEPTH = 100;

const MAX_NODES = 2_000_000;

const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/* ========================================================================== */
/* VALIDATION STATE                                                           */
/* ========================================================================== */

interface ValidationState {
  ancestors: WeakSet<object>;

  nodes: number;
}

/* ========================================================================== */
/* VALIDATION ERROR                                                           */
/* ========================================================================== */

function reject(path: string, reason: string): never {
  throw new Error(`Unsafe migration BSON at ${path}: ${reason}`);
}

/* ========================================================================== */
/* STRING VALIDATION                                                          */
/* ========================================================================== */

function validateString(value: string, path: string): void {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);

    // High surrogate must be followed by a low surrogate.
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);

      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        reject(path, "Invalid Unicode string: unpaired high surrogate.");
      }

      index++;
      continue;
    }

    // Reject isolated low surrogates.
    if (code >= 0xdc00 && code <= 0xdfff) {
      reject(path, "Invalid Unicode string: unpaired low surrogate.");
    }
  }
}

/* ========================================================================== */
/* PROPERTY NAME VALIDATION                                                   */
/* ========================================================================== */

function validateKey(key: string, path: string): void {
  validateString(key, path);

  if (UNSAFE_KEYS.has(key) || key.startsWith("$") || key.includes("\0")) {
    reject(path, "Unsafe or reserved property name.");
  }
}

/* ========================================================================== */
/* NUMBER VALIDATION                                                          */
/* ========================================================================== */

function validateNumber(value: number, path: string): void {
  if (!Number.isFinite(value)) {
    reject(path, "Non-finite numeric value.");
  }

  if (Object.is(value, -0)) {
    reject(path, "Negative zero requires explicit handling.");
  }

  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    reject(path, "Unsafe JavaScript integer. Use BSON Long or Decimal128.");
  }
}

/* ========================================================================== */
/* SUPPORTED BSON TYPES                                                       */
/* ========================================================================== */

function validateBsonScalar(value: object, path: string): boolean {
  const prototype = Object.getPrototypeOf(value);

  if (value instanceof Date && prototype === Date.prototype) {
    if (!Number.isFinite(value.getTime())) {
      reject(path, "Invalid Date.");
    }

    if (Reflect.ownKeys(value).length > 0) {
      reject(path, "Unexpected Date properties.");
    }

    return true;
  }

  if (value instanceof BSON.ObjectId && prototype === BSON.ObjectId.prototype) {
    if (!/^[a-f0-9]{24}$/i.test(value.toHexString())) {
      reject(path, "Invalid ObjectId.");
    }

    return true;
  }

  if (value instanceof BSON.Int32 && prototype === BSON.Int32.prototype) {
    if (
      !Number.isInteger(value.value) ||
      value.value < -2147483648 ||
      value.value > 2147483647
    ) {
      reject(path, "Invalid BSON Int32.");
    }

    return true;
  }

  if (value instanceof BSON.Double && prototype === BSON.Double.prototype) {
    if (!Number.isFinite(value.value) || Object.is(value.value, -0)) {
      reject(path, "Unsupported BSON Double value.");
    }

    return true;
  }

  if (value instanceof BSON.Long && prototype === BSON.Long.prototype) {
    if (value.unsigned) {
      reject(path, "Unsigned BSON Long is unsupported.");
    }

    return true;
  }

  if (
    value instanceof BSON.Decimal128 &&
    prototype === BSON.Decimal128.prototype
  ) {
    const decimal = value.toString();

    if (/nan|infinity/i.test(decimal)) {
      reject(path, "Non-finite Decimal128 value.");
    }

    return true;
  }

  return false;
}

/* ========================================================================== */
/* RECURSIVE VALIDATION                                                       */
/* ========================================================================== */

function validateValue(
  value: unknown,

  path: string,

  depth: number,

  state: ValidationState,
): void {
  state.nodes++;

  if (state.nodes > MAX_NODES) {
    reject(path, "Maximum validation node count exceeded.");
  }

  if (depth > MAX_DEPTH) {
    reject(path, "Maximum BSON nesting depth exceeded.");
  }

  if (value === null) {
    return;
  }

  switch (typeof value) {
    case "string":
      validateString(value, path);
      return;

    case "boolean":
      return;

    case "number":
      validateNumber(value, path);
      return;

    case "undefined":
      reject(path, "Undefined value.");

    case "bigint":
      reject(
        path,
        "BigInt must be represented explicitly as BSON Long or Decimal128.",
      );

    case "function":
    case "symbol":
      reject(path, "Unsupported JavaScript value.");

    case "object":
      break;

    default:
      reject(path, "Unsupported value type.");
  }

  if (validateBsonScalar(value, path)) {
    return;
  }

  if (state.ancestors.has(value)) {
    reject(path, "Circular reference detected.");
  }

  state.ancestors.add(value);

  try {
    /* ---------------------------------------------------------------------- */
    /* ARRAY VALIDATION                                                       */
    /* ---------------------------------------------------------------------- */

    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        reject(path, "Unsupported array prototype.");
      }

      if (value.length > MAX_NODES) {
        reject(path, "Array exceeds validation limit.");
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

      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(
          value,
          String(index),
        );

        if (!descriptor) {
          reject(`${path}[${index}]`, "Sparse array element.");
        }

        if (!("value" in descriptor) || !descriptor.enumerable) {
          reject(`${path}[${index}]`, "Unsupported array descriptor.");
        }

        validateValue(
          descriptor.value,

          `${path}[${index}]`,

          depth + 1,

          state,
        );
      }

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* PLAIN DOCUMENT VALIDATION                                              */
    /* ---------------------------------------------------------------------- */

    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      reject(path, "Unsupported object or BSON type.");
    }

    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") {
        reject(path, "Symbol property is unsupported.");
      }

      const childPath = `${path}[${JSON.stringify(key)}]`;

      validateKey(key, childPath);

      const descriptor = Object.getOwnPropertyDescriptor(value, key);

      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        reject(childPath, "Accessor or hidden property is unsupported.");
      }

      validateValue(
        descriptor.value,

        childPath,

        depth + 1,

        state,
      );
    }
  } finally {
    state.ancestors.delete(value);
  }
}

/* ========================================================================== */
/* PUBLIC BSON SAFETY VALIDATION                                              */
/* ========================================================================== */

export function assertSafeMigrationBson(value: unknown): void {
  validateValue(
    value,

    "$",

    0,

    {
      ancestors: new WeakSet<object>(),

      nodes: 0,
    },
  );
}

/* ========================================================================== */
/* SAFE CANONICAL SERIALIZATION                                               */
/* ========================================================================== */

export function serializeSafeMigrationBson(value: unknown): string {
  assertSafeMigrationBson(value);

  const serialized = EJSON.stringify(
    value,

    {
      relaxed: false,
    },
  );

  const restored: unknown = EJSON.parse(
    serialized,

    {
      relaxed: false,
    },
  );

  assertSafeMigrationBson(restored);

  const roundTrip = EJSON.stringify(
    restored,

    {
      relaxed: false,
    },
  );

  if (serialized !== roundTrip) {
    throw new Error("Migration BSON round-trip verification failed.");
  }

  return serialized;
}

/* ========================================================================== */
/* SAFE CANONICAL DESERIALIZATION                                             */
/* ========================================================================== */

export function deserializeSafeMigrationBson(serialized: string): unknown {
  if (typeof serialized !== "string" || serialized.length === 0) {
    throw new Error("Invalid serialized migration BSON.");
  }

  const restored: unknown = EJSON.parse(
    serialized,

    {
      relaxed: false,
    },
  );

  assertSafeMigrationBson(restored);

  const canonical = EJSON.stringify(
    restored,

    {
      relaxed: false,
    },
  );

  if (canonical !== serialized) {
    throw new Error("Migration BSON is not in verified canonical format.");
  }

  return restored;
}

/* ========================================================================== */
/* INDEPENDENT BSON CLONE                                                     */
/* ========================================================================== */

export function cloneMigrationBson(value: unknown): unknown {
  return deserializeSafeMigrationBson(serializeSafeMigrationBson(value));
}
