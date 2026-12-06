import { allBooks, type BookItem } from "@/data/books";
import { computeShippingFee, getShippingConfig } from "@/lib/shipping";
import type {
  RazorpayOrder,
  RazorpayOrderCreateOptions,
} from "@/types/razorpay";
export { verifyPaymentSignature, verifyWebhookSignature } from "./crypto";

/**
 * Validates server-side Razorpay credentials
 */
export function getRazorpayCredentials() {
  const serverKey = process.env.RAZORPAY_KEY_ID?.trim();
  const publicKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim();
  const keyId = serverKey || publicKey;
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();

  if (!keyId || !keySecret) {
    throw new Error(
      "Razorpay credentials are missing. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
    );
  }

  if (serverKey && publicKey && serverKey !== publicKey) {
    throw new Error(
      "RAZORPAY_KEY_ID and NEXT_PUBLIC_RAZORPAY_KEY_ID mismatch."
    );
  }

  const isLive = keyId.startsWith("rzp_live_");
  const isTest = keyId.startsWith("rzp_test_");
  if (!isLive && !isTest && process.env.NODE_ENV === "production") {
    throw new Error("Invalid Razorpay key_id prefix in production (expected rzp_live_ or rzp_test_).");
  }

  return { keyId, keySecret, mode: (isLive ? "live" : isTest ? "test" : "unknown") as "live" | "test" | "unknown" };
}

export async function fetchRazorpayPayment(paymentId: string): Promise<{
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  method?: string;
} | null> {
  if (
    (process.env.ALLOW_MOCK_CHECKOUT === "true" && process.env.NODE_ENV !== "production") ||
    process.env.NODE_ENV === "test"
  ) {
    return null;
  }
  try {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keyId || !keySecret || keyId.includes("mock") || keySecret.includes("mock")) {
      return null;
    }
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: authHeader },
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function captureRazorpayPayment(
  paymentId: string,
  amountPaise: number,
  currency = "INR"
): Promise<{ ok: boolean; status?: string; error?: string }> {
  if (
    (process.env.ALLOW_MOCK_CHECKOUT === "true" && process.env.NODE_ENV !== "production") ||
    process.env.NODE_ENV === "test"
  ) {
    return { ok: true, status: "captured" };
  }
  const { keyId, keySecret } = getRazorpayCredentials();
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  const res = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/capture`,
    {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ amount: amountPaise, currency }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data?.error?.description || res.statusText };
  }
  return { ok: true, status: data?.status || "captured" };
}

export async function createRazorpayRefund(params: {
  paymentId: string;
  amountPaise: number;
  idempotencyKey: string;
  reason?: string;
  speed?: "normal" | "optimum";
}): Promise<{
  id: string;
  payment_id: string;
  amount: number;
  status: string;
  speed_processed?: string;
}> {
  const { paymentId, amountPaise, idempotencyKey, reason, speed = "normal" } = params;
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new Error("Refund amount in paise must be a positive integer.");
  }
  if (!/^[a-zA-Z0-9_-]{10,64}$/.test(idempotencyKey)) {
    throw new Error("Invalid X-Refund-Idempotency key format (10-64 alphanumeric/hyphen/underscore chars).");
  }

  if (
    (process.env.ALLOW_MOCK_CHECKOUT === "true" && process.env.NODE_ENV !== "production") ||
    process.env.NODE_ENV === "test"
  ) {
    return {
      id: `rfnd_mock_${idempotencyKey.slice(0, 12)}`,
      payment_id: paymentId,
      amount: amountPaise,
      status: "processed",
      speed_processed: speed,
    };
  }

  const { keyId, keySecret } = getRazorpayCredentials();
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  const res = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
        "X-Refund-Idempotency": idempotencyKey,
      },
      body: JSON.stringify({
        amount: amountPaise,
        speed,
        notes: reason ? { reason: reason.slice(0, 200) } : undefined,
      }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.description || `Razorpay refund failed (${res.status})`);
  }
  return data;
}

/**
 * Returns an instance of Razorpay SDK or a compatible REST client
 */
export function getRazorpayClient() {
  const { keyId, keySecret } = getRazorpayCredentials();

  try {
    // Attempt to load official Razorpay SDK if available
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RazorpayModule = require("razorpay");
    const RazorpayConstructor = RazorpayModule.default || RazorpayModule;
    return new RazorpayConstructor({
      key_id: keyId,
      key_secret: keySecret,
    });
  } catch {
    // Fallback to Razorpay REST client if package is not yet installed in node_modules
    return {
      orders: {
        create: async (params: RazorpayOrderCreateOptions): Promise<RazorpayOrder> => {
          return createRazorpayOrderViaRest(params, keyId, keySecret);
        },
      },
    };
  }
}

/**
 * Directly calls Razorpay Orders REST API with HTTP Basic Authentication
 */
async function createRazorpayOrderViaRest(
  options: RazorpayOrderCreateOptions,
  keyId: string,
  keySecret: string
): Promise<RazorpayOrder> {
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;

  const response = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: options.amount,
      currency: options.currency || "INR",
      receipt: options.receipt,
      notes: options.notes,
      partial_payment: options.partial_payment || false,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      `Razorpay order creation failed: ${data?.error?.description || response.statusText}`
    );
  }

  return data as RazorpayOrder;
}

/**
 * Helper to create a Razorpay order with amounts in paise
 */
export async function createRazorpayOrder(
  options: RazorpayOrderCreateOptions
): Promise<RazorpayOrder> {
  const { keyId, keySecret } = getRazorpayCredentials();

  // Explicit mock order fallback only when ALLOW_MOCK_CHECKOUT=true (non-production) or automated tests
  if (
    (process.env.ALLOW_MOCK_CHECKOUT === "true" && process.env.NODE_ENV !== "production") ||
    process.env.NODE_ENV === "test"
  ) {
    return {
      id: `order_mock${Date.now().toString(36)}${Math.random().toString(36).substring(2, 8)}`,
      entity: "order",
      amount: options.amount,
      amount_paid: 0,
      amount_due: options.amount,
      currency: options.currency || "INR",
      receipt: options.receipt || null,
      offer_id: null,
      status: "created",
      attempts: 0,
      notes: options.notes || {},
      created_at: Math.floor(Date.now() / 1000),
    };
  }

  if (keyId.includes("placeholder") || keySecret === "placeholder") {
    throw new Error("Razorpay live/test credentials cannot use placeholder values.");
  }

  const client = getRazorpayClient();
  const order = await client.orders.create({
    amount: options.amount,
    currency: options.currency || "INR",
    receipt: options.receipt,
    notes: options.notes,
    partial_payment: options.partial_payment,
  });

  return order as RazorpayOrder;
}

export interface CalculatedOrderItem {
  book: BookItem;
  quantity: number;
  unitPrice: number; // in Rupees
  lineTotal: number; // in Rupees
}

export interface CalculatedOrderSummary {
  items: CalculatedOrderItem[];
  subtotal: number; // in Rupees
  shippingFee: number; // in Rupees (₹60 for TN, ₹100 for Other India)
  totalAmount: number; // in Rupees
  amountInPaise: number; // in Paise (totalAmount * 100)
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapDbBookRowForOrder(row: import("@/lib/book-mappers").DbBookRow): BookItem {
  return {
    id: row.id,
    title: row.title || "",
    titleEn: row.title_en || row.title || "",
    author: row.author || "",
    authorEn: row.author_en || row.author || "",
    price: Number(row.price),
    discountPrice: row.discount_price ? Number(row.discount_price) : null,
    categoryTa: "வரலாறு",
    categoryEn: "History",
    categorySlug: "history",
    image: row.cover_image_url || row.cover_front || "/images/books/book-placeholder.webp",
    stock: Number(row.stock),
    slug: row.slug,
    descriptionTa: row.description || "",
    descriptionEn: row.description || "",
  };
}

function buildCalculatedOrderItems(
  requestedItems: Array<{ book_id: string; quantity: number }>,
  resolveBook: (bookId: string) => BookItem | undefined
): { items: CalculatedOrderItem[]; subtotal: number } {
  const mergedByCanonicalId = new Map<string, { book: BookItem; quantity: number }>();

  for (const item of requestedItems) {
    const book = resolveBook(item.book_id);
    if (!book) {
      throw new Error(`Book with id '${item.book_id}' not found or unavailable`);
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error(`Invalid quantity for book '${book.title}'`);
    }

    const existing = mergedByCanonicalId.get(book.id);
    const cumulativeQty = (existing?.quantity ?? 0) + item.quantity;
    if (book.stock < cumulativeQty) {
      throw new Error(`Insufficient stock for '${book.title}'. Available: ${book.stock}`);
    }

    mergedByCanonicalId.set(book.id, { book, quantity: cumulativeQty });
  }

  const items: CalculatedOrderItem[] = [];
  let subtotal = 0;

  for (const { book, quantity } of mergedByCanonicalId.values()) {
    const unitPrice = book.discountPrice ?? book.price;
    const lineTotal = unitPrice * quantity;
    subtotal += lineTotal;
    items.push({ book, quantity, unitPrice, lineTotal });
  }

  return { items, subtotal };
}

/**
 * Calculates order amounts server-side from database if connected, falling back to static catalog.
 * Never trusts prices sent from the client.
 * Shipping rule: Tamil Nadu = ₹60, Other India = ₹100
 */
export async function calculateOrderSummaryAsync(
  requestedItems: Array<{ book_id: string; quantity: number }>,
  state: string
): Promise<CalculatedOrderSummary> {
  if (!requestedItems || requestedItems.length === 0) {
    throw new Error("Order must contain at least one item");
  }

  // 1. Fetch published, active books strictly from Supabase when DB is configured
  const dbBooksMap = new Map<string, BookItem>();
  const isPlaceholderDb =
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder");

  if (!isPlaceholderDb) {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const adminSupabase = createAdminClient();
    const rawIds = Array.from(new Set(requestedItems.map((i) => i.book_id.trim()).filter(Boolean)));
    const uuidList = rawIds.filter((id) => UUID_REGEX.test(id));
    const slugList = rawIds.filter((id) => !UUID_REGEX.test(id));

    const queries: Array<PromiseLike<{ data: Array<{ id: string; slug: string; [key: string]: unknown }> | null; error: { message?: string } | null }>> = [];
    if (uuidList.length > 0) {
      queries.push(
        adminSupabase.from("books")
          .select("*")
          .eq("status", "published")
          .in("id", uuidList)
      );
    }
    if (slugList.length > 0) {
      queries.push(
        adminSupabase.from("books")
          .select("*")
          .eq("status", "published")
          .in("slug", slugList)
      );
    }

    const queryResults = await Promise.all(queries);
    for (const { data: dbRows, error } of queryResults) {
      if (error) {
        throw new Error(`Failed to verify catalog pricing and inventory: ${error.message}`);
      }
      for (const row of dbRows || []) {
        if (row.is_active === false) continue;
        const item = mapDbBookRowForOrder(row);
        dbBooksMap.set(row.id, item);
        dbBooksMap.set(row.slug, item);
      }
    }
  } else if (process.env.ALLOW_MOCK_CHECKOUT !== "true") {
    throw new Error("Order calculation unavailable: database configuration is missing");
  }

  const { items, subtotal } = buildCalculatedOrderItems(requestedItems, (bookId) =>
    isPlaceholderDb
      ? allBooks.find((b) => b.id === bookId || b.slug === bookId)
      : dbBooksMap.get(bookId)
  );

  // Shipping calculation: dynamically sourced from Supabase `site_settings.shipping`
  // Falls back cleanly to Tamil Nadu = ₹60, Other India = ₹100, Free shipping threshold = ₹1000
  const shippingConfig = await getShippingConfig();
  const shippingFee = computeShippingFee(subtotal, state, shippingConfig);
  const totalAmount = subtotal + shippingFee;
  const amountInPaise = Math.round(totalAmount * 100);

  return {
    items,
    subtotal,
    shippingFee,
    totalAmount,
    amountInPaise,
  };
}

/**
 * Calculates order amounts server-side from static books data
 * Never trusts prices sent from the client
 * Shipping rule: Tamil Nadu = ₹60, Other India = ₹100
 */
export function calculateOrderSummary(
  requestedItems: Array<{ book_id: string; quantity: number }>,
  state: string
): CalculatedOrderSummary {
  if (!requestedItems || requestedItems.length === 0) {
    throw new Error("Order must contain at least one item");
  }

  const { items, subtotal } = buildCalculatedOrderItems(requestedItems, (bookId) =>
    allBooks.find((b) => b.id === bookId || b.slug === bookId)
  );

  // Shipping calculation: fallback defaults (TN = ₹60, Other India = ₹100, Free >= ₹1000)
  const shippingFee = computeShippingFee(subtotal, state);
  const totalAmount = subtotal + shippingFee;
  const amountInPaise = Math.round(totalAmount * 100);

  return {
    items,
    subtotal,
    shippingFee,
    totalAmount,
    amountInPaise,
  };
}
