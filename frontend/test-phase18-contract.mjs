import assert from "node:assert/strict";
import { collectPages } from "./lib/phase18-pages.ts";
const pages={1:{items:["a","b"],totalPages:2},2:{items:["c"],totalPages:2}};
assert.deepEqual(await collectPages(async page=>pages[page]),["a","b","c"]);
assert.deepEqual(await collectPages(async()=>({items:[],totalPages:0})),[]);
await assert.rejects(collectPages(async()=>({items:[],totalPages:2})),/Inconsistent/);
await assert.rejects(collectPages(async()=>({items:[],totalPages:NaN})),/Invalid/);
console.log("PHASE 18 PAGINATION CONTRACT TESTS PASSED — NO DATABASE CONNECTION");
