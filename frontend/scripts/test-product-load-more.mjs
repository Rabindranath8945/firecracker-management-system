import assert from "node:assert/strict";
import {
  PRODUCT_PAGE_SIZE,
  checkProductPage,
  mergeProductPages,
  nextProductPage,
} from "../features/products/hooks/product-listing.contract.ts";

function page(n, records, limit = PRODUCT_PAGE_SIZE) {
  const total = records.length;
  const totalPages = Math.ceil(total / limit);
  return {
    items: records.slice((n - 1) * limit, n * limit),
    pagination: {
      page: n, limit, total, totalPages,
      hasNextPage: n < totalPages, hasPreviousPage: n > 1,
    },
  };
}
const records = Array.from({ length: 89 }, (_, i) => ({
  _id: String(i + 1), name: "Product " + String(i + 1).padStart(3, "0"),
}));
let p = 1;
const loaded = [];
for (const expected of [20, 40, 60, 80, 89]) {
  const result = checkProductPage(page(p, records), p);
  loaded.push(result);
  assert.equal(mergeProductPages(loaded).length, expected);
  const next = nextProductPage(result);
  if (expected === 89) assert.equal(next, undefined);
  else { assert.equal(next, p + 1); p = next; }
}
assert.deepEqual(mergeProductPages(loaded), records);
const overlapping = page(2, records);
overlapping.items[0] = records[19];
assert.equal(mergeProductPages([loaded[0], overlapping]).length, 39);
assert.equal(nextProductPage(checkProductPage(page(1, []), 1)), undefined);
assert.equal(nextProductPage(checkProductPage(page(1, records.slice(0, 20)), 1)), undefined);
assert.equal(nextProductPage(checkProductPage(page(1, records.slice(0, 1)), 1)), undefined);
const filtered = records.filter((r) => r.name.includes("08"));
assert.deepEqual(mergeProductPages([checkProductPage(page(1, filtered), 1)]), filtered);
assert.equal(checkProductPage(page(1, records, 1), 1, 1).pagination.total, 89);
assert.throws(() => checkProductPage(page(2, records), 1));
assert.throws(() => checkProductPage({ ...page(1, records), items: [] }, 1));
assert.throws(() => checkProductPage({ ...page(1, records), pagination: { ...page(1, records).pagination, hasNextPage: false } }, 1));
console.log("PRODUCT LOAD MORE CONTRACT TESTS PASSED — 20/40/60/80/89, no duplicates, filters, invalid responses and empty results");
