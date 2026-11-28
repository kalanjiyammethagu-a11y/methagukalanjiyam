import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDuplicateBookPayload,
  computeTodayAdminMetrics,
  filterAdminOrdersByDateAndQueue,
  getIstStartOfDayUtcMs,
  serializeAdminOrdersCsv,
} from "../../src/lib/admin-metrics.ts";
import { adminOrderBulkUpdateSchema } from "../../src/lib/validators/admin.ts";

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

test("filterAdminOrdersByDateAndQueue and serializeAdminOrdersCsv handle date ranges and formula injection", () => {
  const refNow = new Date("2026-11-28T10:00:00.000Z");
  const sample = [
    {
      orderNumber: "MK-1001",
      createdAt: "2026-11-28T06:00:00.000Z",
      customerName: "=SUM(A1:A2)",
      customerPhone: "+919876543210",
      customerCity: "Chennai",
      customerState: "Tamil Nadu",
      status: "pending",
      shipmentStatus: "Pending",
      trackingId: null,
      total: 450,
      items: [{ title: "நெஞ்சுரம்", titleEn: "Nenjuram", quantity: 1 }],
    },
    {
      orderNumber: "MK-1002",
      createdAt: "2026-11-24T06:00:00.000Z",
      customerName: "@attacker",
      customerPhone: "9876543211",
      customerCity: "Madurai",
      customerState: "Tamil Nadu",
      status: "shipped",
      shipmentStatus: "Shipped",
      trackingId: "ST12345",
      total: 320,
      items: [{ title: "நூல்", titleEn: "Book", quantity: 2 }],
    },
  ];

  const todayOnly = filterAdminOrdersByDateAndQueue(sample, {
    queueFilter: "today",
    now: refNow,
  });
  assert.deepEqual(
    todayOnly.map((o) => o.orderNumber),
    ["MK-1001"]
  );

  const toShipOnly = filterAdminOrdersByDateAndQueue(sample, {
    queueFilter: "to-ship",
    now: refNow,
  });
  assert.deepEqual(
    toShipOnly.map((o) => o.orderNumber),
    ["MK-1001"]
  );

  const sevenDays = filterAdminOrdersByDateAndQueue(sample, {
    dateRange: "7d",
    now: refNow,
  });
  assert.equal(sevenDays.length, 2);

  const csv = serializeAdminOrdersCsv(sample);
  assert.ok(csv.includes(`"'=SUM(A1:A2)"`), "Formula starting with = must be single-quote escaped");
  assert.ok(csv.includes(`"'+919876543210"`), "Formula starting with + must be escaped");
  assert.ok(csv.includes(`"'@attacker"`), "Formula starting with @ must be escaped");

  const validBulk = adminOrderBulkUpdateSchema.safeParse({
    orderIds: ["11111111-1111-1111-1111-111111111111"],
    status: "shipped",
  });
  assert.equal(validBulk.success, true);

  const invalidBulk = adminOrderBulkUpdateSchema.safeParse({
    orderIds: ["not-a-uuid"],
    status: "shipped",
  });
  assert.equal(invalidBulk.success, false);
});

test("buildDuplicateBookPayload generates collision-safe draft copy with zero stock and detached cover path", () => {
  const payload = buildDuplicateBookPayload(
    {
      slug: "nenjuram",
      title: "நெஞ்சுரம்",
      titleTa: "நெஞ்சுரம்",
      titleEn: "Nenjuram",
      author: "Author",
      price: 250,
      image: "https://example.supabase.co/storage/v1/object/public/books/nenjuram.webp",
    },
    ["nenjuram", "nenjuram-copy"]
  );

  assert.equal(payload.slug, "nenjuram-copy-2");
  assert.equal(payload.title_en, "Nenjuram (Copy)");
  assert.equal(payload.title_ta, "நெஞ்சுரம் (நகல்)");
  assert.equal(payload.status, "draft");
  assert.equal(payload.stock, 0);
  assert.equal(payload.is_featured, false);
  assert.equal(payload.cover_image_path, null);
});
