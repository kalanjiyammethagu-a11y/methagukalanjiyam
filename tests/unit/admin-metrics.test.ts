import assert from "node:assert/strict";
import test from "node:test";
import {
  computeTodayAdminMetrics,
  getIstStartOfDayUtcMs,
} from "../../src/lib/admin-metrics.ts";

test("computeTodayAdminMetrics uses IST midnight boundary and excludes cancelled orders", () => {
  // 2026-11-28 00:15 IST = 2026-11-27 18:45 UTC
  const refIstMorning = new Date("2026-11-27T18:45:00.000Z");
  const startUtcMs = getIstStartOfDayUtcMs(refIstMorning);
  assert.equal(new Date(startUtcMs).toISOString(), "2026-11-27T18:30:00.000Z");

  const metrics = computeTodayAdminMetrics(
    [
      // Today IST (18:35 UTC on Nov 27) - confirmed, active
      { created_at: "2026-11-27T18:35:00.000Z", status: "confirmed", total_amount: 500 },
      // Today IST - shipped, active
      { created_at: "2026-11-27T18:40:00.000Z", status: "shipped", total_amount: 300 },
      // Today IST - cancelled (must be excluded from revenue & count)
      { created_at: "2026-11-27T18:42:00.000Z", status: "cancelled", total_amount: 999 },
      // Yesterday IST (18:10 UTC on Nov 27 = 23:40 IST on Nov 27) - pending (counted in pendingToShip only)
      { created_at: "2026-11-27T18:10:00.000Z", status: "pending", total_amount: 420 },
    ],
    [{ stock: 0 }, { stock: 5 }, { stock: 6 }],
    refIstMorning
  );

  assert.equal(metrics.todayOrdersCount, 2);
  assert.equal(metrics.todayRevenue, 800);
  assert.equal(metrics.pendingToShipCount, 2);
  assert.equal(metrics.lowStockCount, 2);
});
