import { STORE_TUNABLES, escapeCsvCell } from "@/lib/features";
import { generateAsciiSlug } from "@/lib/i18n";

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

export type AdminOrderDateRange = "all" | "today" | "7d" | "30d";
export type AdminOrderQueueFilter = "all" | "today" | "to-ship";

export function filterAdminOrdersByDateAndQueue<
  T extends { createdAt: string; status: string }
>(
  orders: readonly T[],
  options: {
    dateRange?: AdminOrderDateRange;
    queueFilter?: AdminOrderQueueFilter;
    now?: Date;
  } = {}
): T[] {
  const { dateRange = "all", queueFilter = "all", now = new Date() } = options;
  const istStartMs = getIstStartOfDayUtcMs(now);
  const effectiveRange: AdminOrderDateRange =
    queueFilter === "today" ? "today" : dateRange;

  return orders.filter((order) => {
    const status = String(order.status || "").toLowerCase();
    if (queueFilter === "to-ship" && status !== "pending" && status !== "confirmed") {
      return false;
    }

    if (effectiveRange === "all") return true;

    const createdMs = new Date(order.createdAt).getTime();
    if (!Number.isFinite(createdMs)) return false;

    if (effectiveRange === "today") {
      return createdMs >= istStartMs && createdMs < istStartMs + 24 * 60 * 60 * 1000;
    }
    const days = effectiveRange === "7d" ? 7 : 30;
    return now.getTime() - createdMs <= days * 24 * 60 * 60 * 1000;
  });
}

export interface CsvExportableAdminOrder {
  orderNumber: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  customerState: string;
  status: string;
  shipmentStatus: string;
  trackingId?: string | null;
  trackingNumber?: string | null;
  total: number;
  items: ReadonlyArray<{ title: string; titleEn?: string; quantity: number }>;
}

/**
 * Serializes filtered admin orders into CSV with Excel formula-injection neutralization.
 */
export function serializeAdminOrdersCsv(orders: readonly CsvExportableAdminOrder[]): string {
  const header = [
    "Order Number",
    "Date",
    "Customer Name",
    "Phone",
    "City",
    "State",
    "Order Status",
    "Shipment Status",
    "Tracking ID",
    "Total INR",
    "Items",
  ]
    .map((col) => escapeCsvCell(col))
    .join(",");

  const rows = orders.map((o) => {
    const tid = o.trackingId || o.trackingNumber || "";
    const itemsText = o.items
      .map((it) => `${it.titleEn || it.title} (x${it.quantity})`)
      .join(" | ");
    return [
      o.orderNumber,
      o.createdAt,
      o.customerName,
      o.customerPhone,
      o.customerCity,
      o.customerState,
      o.status,
      o.shipmentStatus,
      tid,
      o.total,
      itemsText,
    ]
      .map((val) => escapeCsvCell(val))
      .join(",");
  });

  return [header, ...rows].join("\r\n");
}

export interface DuplicateBookSource {
  slug: string;
  title: string;
  titleTa?: string | null;
  titleEn?: string | null;
  author: string;
  authorTa?: string | null;
  authorEn?: string | null;
  descriptionTa?: string | null;
  descriptionEn?: string | null;
  publisher?: string | null;
  publisherTa?: string | null;
  publisherEn?: string | null;
  quoteTa?: string | null;
  quoteEn?: string | null;
  price: number;
  categoryId?: string | null;
  image?: string | null;
  coverAltEn?: string | null;
  coverAltTa?: string | null;
  whatsappLink?: string | null;
}

/**
 * Builds a draft copy payload with a unique ASCII slug, zero stock, and detached storage asset ownership.
 */
export function buildDuplicateBookPayload(
  source: DuplicateBookSource,
  existingSlugs: readonly string[]
) {
  const taken = new Set(existingSlugs.map((s) => String(s || "").toLowerCase()));
  const rawBase = generateAsciiSlug(source.slug || source.titleEn || source.title, "book");
  const cleanBase = rawBase.replace(/-+$/, "");
  let candidate = `${cleanBase}-copy`;
  let suffix = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${cleanBase}-copy-${suffix}`;
    suffix += 1;
  }

  const baseTitleEn = (source.titleEn || source.title || "Untitled").trim();
  const baseTitleTa = (source.titleTa || source.title || "").trim();
  const titleEnCopy = `${baseTitleEn} (Copy)`;
  const titleTaCopy = baseTitleTa ? `${baseTitleTa} (நகல்)` : null;

  return {
    slug: candidate,
    title: titleTaCopy || titleEnCopy,
    title_en: titleEnCopy,
    title_ta: titleTaCopy,
    author: source.authorTa || source.authorEn || source.author || "Methagu Kalanjiyam",
    author_en: source.authorEn || source.author || null,
    author_ta: source.authorTa || null,
    description: source.descriptionTa || source.descriptionEn || null,
    description_en: source.descriptionEn || null,
    description_ta: source.descriptionTa || null,
    publisher: source.publisherTa || source.publisherEn || source.publisher || "மேதகு களஞ்சியம்",
    publisher_en: source.publisherEn || "Methagu Kalanjiyam",
    publisher_ta: source.publisherTa || source.publisher || "மேதகு களஞ்சியம்",
    quote_en: source.quoteEn || null,
    quote_ta: source.quoteTa || null,
    price: Number(source.price) > 0 ? Number(source.price) : 100,
    stock: 0,
    category_id: source.categoryId || null,
    is_featured: false,
    cover_image_url: source.image || null,
    cover_image_path: null,
    cover_is_front: true,
    cover_alt_en: source.coverAltEn || null,
    cover_alt_ta: source.coverAltTa || null,
    gallery_images: [],
    whatsapp_link: source.whatsappLink || null,
    status: "draft" as const,
  };
}
