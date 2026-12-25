import assert from "node:assert/strict";
import {
  expenseCents,
  isValidExpenseAmount,
  normalizeExpenseAmount,
  normalizeExpenseNo,
  parseExpenseDate,
} from "../modules/expense/utils/expense-values.js";
assert.equal(expenseCents(0.01), 1);
assert.equal(expenseCents(197.0600000000004), 19706);
assert.equal(normalizeExpenseAmount(0.1 + 0.2), 0.3);
for (const invalid of [0, -1, NaN, Infinity, 0.001, 1.005, Number.MAX_VALUE]) {
  assert.equal(isValidExpenseAmount(invalid), false);
}
assert.equal(normalizeExpenseNo(" exp-0001 "), "EXP-0001");
assert.equal(
  parseExpenseDate("2026-12-24").toISOString(),
  "2026-12-24T00:00:00.000Z",
);
assert.equal(
  parseExpenseDate("2026-12-24T12:00:00+05:30").toISOString(),
  "2026-12-24T06:30:00.000Z",
);
assert.equal(
  parseExpenseDate(new Date("2026-12-24")).toISOString(),
  "2026-12-24T00:00:00.000Z",
);
for (const invalid of [
  undefined,
  null,
  "",
  46000,
  "2026-02-30",
  "not-a-date",
  "2026-12-24T09:30",
]) {
  assert.ok(Number.isNaN(parseExpenseDate(invalid).getTime()));
}
console.log("ALL EXPENSE VALUE TESTS PASSED — NO DATABASE CONNECTION");
