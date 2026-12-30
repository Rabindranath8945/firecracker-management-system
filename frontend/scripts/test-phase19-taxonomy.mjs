import assert from "node:assert/strict";
import {
  prepareTaxonomy,
  validateTaxonomy,
} from "../libs/offline/v2/taxonomy.ts";
const id = "a".repeat(24),
  child = "c".repeat(24),
  other = "b".repeat(24),
  revision = "e".repeat(64);
const categories = [
  {
    entity: "CATEGORY",
    serverId: id,
    revision,
    fields: { name: "Rockets", isActive: true },
  },
  {
    entity: "CATEGORY",
    serverId: other,
    revision,
    fields: { name: "Inactive", isActive: false },
  },
];
const children = [
  {
    entity: "SUB_CATEGORY",
    serverId: child,
    revision,
    fields: { name: "Small", category: id, isActive: true },
  },
];
const change = (entity, operation, data) => ({
  id: crypto.randomUUID(),
  entity,
  operation,
  data,
  createdAt: new Date().toISOString(),
});
const check = (c, queue = [], cats = categories, subs = children) =>
  validateTaxonomy(c, cats, subs, queue);
const create = change(
  "CATEGORY",
  "CREATE",
  prepareTaxonomy("CATEGORY", "CREATE", { name: " New ", isActive: true }),
);
assert.equal(create.data.name, "New");
check(create);
assert.throws(
  () => check(change("CATEGORY", "CREATE", { name: "ROCKETS" })),
  /exists/,
);
assert.throws(
  () => check(change("CATEGORY", "CREATE", { name: "Inactive" })),
  /exists/,
);
assert.throws(
  () => prepareTaxonomy("CATEGORY", "CREATE", { name: "X" }),
  /length/,
);
assert.throws(
  () => prepareTaxonomy("CATEGORY", "CREATE", { name: "New", businessId: id }),
  /Unsupported/,
);
assert.throws(
  () =>
    prepareTaxonomy(
      "SUB_CATEGORY",
      "UPDATE",
      { category: other },
      child,
      revision,
    ),
  /Unsupported/,
);
assert.throws(
  () => prepareTaxonomy("CATEGORY", "UPDATE", { name: "New" }, id),
  /revision/,
);
const sub = change(
  "SUB_CATEGORY",
  "CREATE",
  prepareTaxonomy("SUB_CATEGORY", "CREATE", { name: "Large", category: id }),
);
check(sub);
assert.throws(() => check(sub, [], [], []), /Parent/);
assert.throws(
  () =>
    check(change("SUB_CATEGORY", "CREATE", { name: "Large", category: other })),
  /inactive/,
);
assert.throws(
  () =>
    check(change("SUB_CATEGORY", "CREATE", { name: "small", category: id })),
  /exists/,
);
const edit = change(
  "CATEGORY",
  "UPDATE",
  prepareTaxonomy("CATEGORY", "UPDATE", { name: "New name" }, id, revision),
);
check(edit);
assert.throws(() => check(edit, [], [], []), /revision/);
assert.throws(
  () =>
    check({
      ...edit,
      data: { ...edit.data, expectedRevision: "f".repeat(64) },
    }),
  /revision/,
);
assert.throws(
  () => check(edit, [{ change: edit, state: "DRAFT", receipt: null }]),
  /existing draft/,
);
assert.throws(
  () => check(create, [{ change: create, state: "DRAFT", receipt: null }]),
  /matching draft/,
);
const remove = change(
  "SUB_CATEGORY",
  "DELETE",
  prepareTaxonomy("SUB_CATEGORY", "DELETE", {}, child, revision),
);
check(remove);
assert.throws(() => check(remove, [], categories, []), /revision/);
assert.equal(categories[0].fields.name, "Rockets");
assert.equal(children[0].fields.isActive, true);
console.log(
  "ALL PHASE 19 TAXONOMY DRAFT CONTRACT ASSERTIONS PASSED — NO DATABASE CONNECTION",
);
