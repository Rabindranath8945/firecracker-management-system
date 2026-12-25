export function toCents(value: number): number {
  const cents = Math.round((value + Number.EPSILON) * 100);

  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(cents)) {
    throw new Error("Invalid monetary amount.");
  }

  return cents;
}

export function money(value: number): number {
  return toCents(value) / 100;
}

export function safeSum(values: number[]): number {
  let sum = 0;

  for (const value of values) {
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(sum + value)) {
      throw new Error("Sale amount exceeds supported range.");
    }

    sum += value;
  }

  return sum;
}
