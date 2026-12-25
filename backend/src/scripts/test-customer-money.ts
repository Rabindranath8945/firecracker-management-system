import assert from "node:assert/strict";
import {
  customerCents,
  customerMoney,
  isCustomerMoney,
} from "../modules/customer/utils/customer-money.js";

assert.equal(customerCents(0), 0);
assert.equal(customerCents(197.0600000000004), 19706);
assert.equal(customerCents(0.1 + 0.2), 30);
assert.equal(customerMoney(14173), 14173);
assert.equal(customerCents(5000) - customerCents(900), 410000);
for (const bad of [-1, NaN, Infinity, 0.001, 1.005, Number.MAX_VALUE]) {
  assert.equal(isCustomerMoney(bad), false);
  assert.throws(() => customerCents(bad));
}
console.log("ALL CUSTOMER MONEY TESTS PASSED — NO DATABASE CONNECTION");
