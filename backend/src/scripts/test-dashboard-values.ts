import assert from "node:assert/strict";
import {
  dashboardDateKey,
  dashboardDayLabel,
  dashboardMoney,
  dashboardPeriod,
  summarizeDashboardSales,
} from "../modules/dashboard/helpers/dashboard-period.js";

const now = new Date("2026-01-02T18:45:00.000Z"); // Jan 3, 00:15 IST
const p = dashboardPeriod(now);
assert.equal(p.today.toISOString(), "2026-01-02T18:30:00.000Z");
assert.equal(p.tomorrow.toISOString(), "2026-01-03T18:30:00.000Z");
assert.equal(p.monthStart.toISOString(), "2025-12-31T18:30:00.000Z");
assert.equal(
  dashboardDateKey(new Date("2026-01-02T18:29:59.999Z")),
  "2026-01-02",
);
assert.equal(
  dashboardDateKey(new Date("2026-01-02T18:30:00.000Z")),
  "2026-01-03",
);
assert.deepEqual(p.days, [
  "2025-12-28",
  "2025-12-29",
  "2025-12-30",
  "2025-12-31",
  "2026-01-01",
  "2026-01-02",
  "2026-01-03",
]);
assert.equal(dashboardDayLabel("2025-12-31"), "31 Dec");
const summary = summarizeDashboardSales(
  [
    { _id: "2025-12-22", sales: 100, profit: 20 },
    { _id: "2025-12-31", sales: 75, profit: 5 },
    { _id: "2026-01-01", sales: 50, profit: 1 },
    { _id: "2026-01-03", sales: 125, profit: -5 },
    { _id: "2026-01-04", sales: 9999, profit: 9999 },
  ],
  now,
);
assert.equal(summary.todaySales, 125);
assert.equal(summary.todayProfit, -5);
assert.equal(summary.monthlyRevenue, 175);
assert.equal(summary.weeklySales, 250);
assert.equal(summary.salesGrowth, 150);
assert.deepEqual(summary.salesChart, [
  { day: "28 Dec", sales: 0 },
  { day: "29 Dec", sales: 0 },
  { day: "30 Dec", sales: 0 },
  { day: "31 Dec", sales: 75 },
  { day: "01 Jan", sales: 50 },
  { day: "02 Jan", sales: 0 },
  { day: "03 Jan", sales: 125 },
]);
assert.equal(summarizeDashboardSales([], now).salesGrowth, 0);
assert.equal(
  summarizeDashboardSales([{ _id: "2026-01-03", sales: 42, profit: 2 }], now)
    .salesGrowth,
  100,
);
assert.equal(
  summarizeDashboardSales([{ _id: "2025-12-22", sales: 42, profit: 2 }], now)
    .salesGrowth,
  -100,
);
assert.equal(dashboardMoney(197.0600000000004), 197.06);
assert.equal(dashboardMoney(-0.000001), 0);
assert.equal(dashboardMoney(-12.345), -12.35);
assert.throws(() => dashboardMoney(Infinity));
assert.throws(() => dashboardPeriod(new Date("invalid")));
assert.throws(() =>
  summarizeDashboardSales(
    [
      { _id: "2026-01-03", sales: 1, profit: 0 },
      { _id: "2026-01-03", sales: 2, profit: 0 },
    ],
    now,
  ),
);
console.log("ALL DASHBOARD VALUE TESTS PASSED — NO DATABASE CONNECTION");
