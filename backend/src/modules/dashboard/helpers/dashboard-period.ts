// OneHub v1 currently uses Indian business dates (IST, UTC+05:30).
// Never use the host's local timezone: the API may run on a UTC server.
export const DASHBOARD_TIME_ZONE = "Asia/Kolkata";
const OFFSET = 330 * 60_000;
const DAY = 86_400_000;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function dashboardDateKey(date: Date): string {
  return new Date(date.getTime() + OFFSET).toISOString().slice(0, 10);
}

export function dashboardPeriod(now: Date = new Date()) {
  if (!Number.isFinite(now.getTime()))
    throw new Error("Invalid dashboard date.");
  const local = new Date(now.getTime() + OFFSET);
  const today = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
      OFFSET,
  );
  const tomorrow = new Date(today.getTime() + DAY);
  const monthStart = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - OFFSET,
  );
  const weekStart = new Date(today.getTime() - 6 * DAY);
  const previousWeekStart = new Date(weekStart.getTime() - 7 * DAY);
  const rangeStart = new Date(
    Math.min(monthStart.getTime(), previousWeekStart.getTime()),
  );
  const days = Array.from({ length: 7 }, (_, index) =>
    dashboardDateKey(new Date(weekStart.getTime() + index * DAY)),
  );
  return {
    today,
    tomorrow,
    monthStart,
    weekStart,
    previousWeekStart,
    rangeStart,
    days,
  };
}

export function dashboardDayLabel(key: string): string {
  const date = new Date(key + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime()))
    throw new Error("Invalid dashboard date key.");
  return (
    String(date.getUTCDate()).padStart(2, "0") +
    " " +
    MONTHS[date.getUTCMonth()]
  );
}

export function dashboardMoney(value: number): number {
  if (!Number.isFinite(value))
    throw new Error("Invalid dashboard numeric value.");
  // Round signed values, without a negative zero.
  const cents = Math.round((Math.abs(value) + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(cents))
    throw new Error("Dashboard amount exceeds supported range.");
  return cents === 0 ? 0 : (Math.sign(value) * cents) / 100;
}

export interface DashboardDailySale {
  _id: string;
  sales: number;
  profit: number;
}

export function summarizeDashboardSales(rows: DashboardDailySale[], now: Date) {
  const period = dashboardPeriod(now);
  const todayKey = dashboardDateKey(period.today);
  const monthKey = dashboardDateKey(period.monthStart);
  const weekKey = dashboardDateKey(period.weekStart);
  const previousKey = dashboardDateKey(period.previousWeekStart);
  const byDay = new Map<string, number>();
  let todaySales = 0,
    todayProfit = 0,
    monthlyRevenue = 0,
    weeklySales = 0,
    previousWeekSales = 0;
  for (const row of rows) {
    if (row._id > todayKey) continue;
    if (!Number.isFinite(row.sales) || !Number.isFinite(row.profit))
      throw new Error("Invalid dashboard sale aggregate.");
    if (byDay.has(row._id)) throw new Error("Duplicate dashboard sale day.");
    byDay.set(row._id, row.sales);
    if (row._id === todayKey) {
      todaySales = row.sales;
      todayProfit = row.profit;
    }
    if (row._id >= monthKey) monthlyRevenue += row.sales;
    if (row._id >= weekKey) weeklySales += row.sales;
    else if (row._id >= previousKey) previousWeekSales += row.sales;
  }
  const salesGrowth =
    previousWeekSales === 0
      ? weeklySales > 0
        ? 100
        : 0
      : ((weeklySales - previousWeekSales) / previousWeekSales) * 100;
  return {
    todaySales: dashboardMoney(todaySales),
    todayProfit: dashboardMoney(todayProfit),
    monthlyRevenue: dashboardMoney(monthlyRevenue),
    weeklySales: dashboardMoney(weeklySales),
    salesGrowth: dashboardMoney(salesGrowth),
    salesChart: period.days.map((key) => ({
      day: dashboardDayLabel(key),
      sales: dashboardMoney(byDay.get(key) ?? 0),
    })),
  };
}
