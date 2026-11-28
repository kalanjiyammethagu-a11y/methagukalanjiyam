import { STORE_TUNABLES } from "@/lib/features";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getIstStartOfDayUtcMs(referenceDate: Date = new Date()): number {
  const istShifted = new Date(referenceDate.getTime() + IST_OFFSET_MS);
  const istMidnightUtc = Date.UTC(
    istShifted.getUTCFullYear(),
    istShifted.getUTCMonth(),
    istShifted.getUTCDate()
  );
  return istMidnightUtc - IST_OFFSET_MS;
}

export interface AdminDashboardOrderMetricInput {
  created_at: string;
  status?: string | null;
  total_amount?: number | string | null;
}

export interface AdminDashboardBookMetricInput {
  stock?: number | string | null;
}

export interface TodayAdminMetrics {
  todayOrdersCount: number;
  todayRevenue: number;
  pendingToShipCount: number;
  lowStockCount: number;
}

/**
 * Computes today's IST orders, revenue, pending-to-ship count, and low-stock titles.
 */
export function computeTodayAdminMetrics(
  orders: readonly AdminDashboardOrderMetricInput[],
  books: readonly AdminDashboardBookMetricInput[],
  referenceDate: Date = new Date()
): TodayAdminMetrics {
  const istStartMs = getIstStartOfDayUtcMs(referenceDate);
  const istEndMs = istStartMs + 24 * 60 * 60 * 1000;

  let todayOrdersCount = 0;
  let todayRevenue = 0;
  let pendingToShipCount = 0;

  for (const o of orders) {
    const status = String(o.status || "pending").toLowerCase();
    const isCancelledOrReturned =
      status === "cancelled" || status === "returned" || status === "refunded";

    if (status === "pending" || status === "confirmed") {
      pendingToShipCount += 1;
    }

    const createdMs = new Date(o.created_at).getTime();
    if (
      !isCancelledOrReturned &&
      Number.isFinite(createdMs) &&
      createdMs >= istStartMs &&
      createdMs < istEndMs
    ) {
      todayOrdersCount += 1;
      todayRevenue += Number(o.total_amount || 0);
    }
  }

  let lowStockCount = 0;
  for (const b of books) {
    if (Number(b.stock ?? 0) <= STORE_TUNABLES.lowStockThreshold) {
      lowStockCount += 1;
    }
  }

  return {
    todayOrdersCount,
    todayRevenue,
    pendingToShipCount,
    lowStockCount,
  };
}
