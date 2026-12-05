import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { NextRequest } from "next/server.js";
import {
  calculateOrderSummaryAsync,
  createRazorpayOrder,
} from "../../src/lib/razorpay.ts";
import { verifyPaymentSchema } from "../../src/lib/validators/order.ts";
import { adminSettingsUpdateSchema } from "../../src/lib/validators/admin.ts";
import { sanitizeHtml } from "../../src/lib/sanitize.ts";
import { verifyWebhookSignature } from "../../src/lib/crypto.ts";
import { normalizeBackupCode, constantTimeEqual } from "../../src/lib/auth-crypto.ts";
import { computeShippingFee, sanitizeNonNegativeNumber } from "../../src/lib/shipping-rules.ts";
import { POST as verifyOrderHandler } from "../../src/app/api/orders/verify/route.ts";

describe("Audit Remediation & Edge Regression Suite", () => {
  it("generates mock Razorpay order IDs that satisfy strict verifyPaymentSchema regex", async () => {
    const prevAllow = process.env.ALLOW_MOCK_CHECKOUT;
    const prevKey = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;

    process.env.ALLOW_MOCK_CHECKOUT = "true";
    process.env.RAZORPAY_KEY_ID = "rzp_test_mock";
    process.env.RAZORPAY_KEY_SECRET = "mock_secret_123456";
    try {
      const order = await createRazorpayOrder({ amount: 25000, currency: "INR", receipt: "MK-1" });
      const sig = crypto
        .createHmac("sha256", "mock_secret_123456")
        .update(`${order.id}|pay_Test12345678`)
        .digest("hex");

      const parsed = verifyPaymentSchema.safeParse({
        razorpay_order_id: order.id,
        razorpay_payment_id: "pay_Test12345678",
        razorpay_signature: sig,
      });
      assert.equal(parsed.success, true, `Expected mock order ID ${order.id} to pass verifyPaymentSchema`);
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_MOCK_CHECKOUT;
      else process.env.ALLOW_MOCK_CHECKOUT = prevAllow;
      if (prevKey === undefined) delete process.env.RAZORPAY_KEY_ID;
      else process.env.RAZORPAY_KEY_ID = prevKey;
      if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  it("validates adminSettingsUpdateSchema cleanly and rejects negative fees or invalid WhatsApp numbers", () => {
    assert.equal(
      adminSettingsUpdateSchema.safeParse({
        shipping: { standard_shipping_fee: -10, free_shipping_threshold: -1 },
      }).success,
      false
    );
    assert.equal(
      adminSettingsUpdateSchema.safeParse({
        general: { whatsapp_number: "not-a-number" },
      }).success,
      false
    );
    assert.equal(adminSettingsUpdateSchema.safeParse({}).success, false);
    assert.equal(
      adminSettingsUpdateSchema.safeParse({
        general: { whatsapp_number: "916384654946", support_email: "contact@methagukalanjiyam.in" },
        shipping: { standard_shipping_fee: 60, other_india_shipping_fee: 100, free_shipping_threshold: 1000 },
        payment: { cod_enabled: false, razorpay_enabled: true },
      }).success,
      true
    );
  });

  it("sanitizes svg, math, meta, base, formaction, and CSS expression XSS vectors", () => {
    const dirty =
      '<p>Safe</p><svg onload="alert(1)"><script>x</script></svg><math><mtext></mtext></math>' +
      '<meta http-equiv="refresh" content="0;url=http://evil"><base href="http://evil">' +
      '<a href="javascript:alert(1)" formaction="javascript:steal()" style="width:expression(alert(1))">Click</a>';
    const clean = sanitizeHtml(dirty);
    assert.ok(!clean.includes("<svg"));
    assert.ok(!clean.includes("<math"));
    assert.ok(!clean.includes("<meta"));
    assert.ok(!clean.includes("<base"));
    assert.ok(!clean.includes("<script"));
    assert.ok(!clean.includes("onload"));
    assert.ok(!clean.includes("javascript:"));
    assert.ok(!clean.includes("expression("));
    assert.ok(clean.includes("<p>Safe</p>"));
  });

  it("blocks draft books and aggregates duplicate book_id/slug stock before Razorpay order creation", async () => {
    const books = [
      {
        id: "b0000000-0000-0000-0000-000000000001",
        slug: "seeded-book",
        title: "Seeded Book",
        author: "Author",
        price: 200,
        discount_price: null,
        stock: 3,
        status: "published",
        is_active: true,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        slug: "draft-book",
        title: "Draft Book",
        author: "Author",
        price: 150,
        discount_price: null,
        stock: 10,
        status: "draft",
        is_active: false,
      },
    ];

    const prevFetch = globalThis.fetch;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-supabase.local";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key-for-unit-test";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if (url.pathname === "/rest/v1/site_settings") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.pathname === "/rest/v1/books") {
        const statusFilter = url.searchParams.get("status");
        const idFilter = url.searchParams.get("id");
        const slugFilter = url.searchParams.get("slug");
        let matched = books.slice();
        if (statusFilter === "eq.published") {
          matched = matched.filter((b) => b.status === "published");
        }
        if (idFilter?.startsWith("in.")) {
          const ids = idFilter.slice(3).replace(/^\(|\)$/g, "").split(",");
          matched = matched.filter((b) => ids.includes(b.id));
        }
        if (slugFilter?.startsWith("in.")) {
          const slugs = slugFilter
            .slice(3)
            .replace(/^\(|\)$/g, "")
            .split(",")
            .map((s) => s.replace(/^"|"$/g, ""));
          matched = matched.filter((b) => slugs.includes(b.slug));
        }
        return new Response(JSON.stringify(matched), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      await assert.rejects(
        () =>
          calculateOrderSummaryAsync(
            [{ book_id: "55555555-5555-4555-8555-555555555555", quantity: 1 }],
            "Tamil Nadu"
          ),
        /not found or unavailable/
      );

      await assert.rejects(
        () =>
          calculateOrderSummaryAsync(
            [
              { book_id: "b0000000-0000-0000-0000-000000000001", quantity: 2 },
              { book_id: "seeded-book", quantity: 2 },
            ],
            "Tamil Nadu"
          ),
        /Insufficient stock/
      );

      const ok = await calculateOrderSummaryAsync(
        [
          { book_id: "b0000000-0000-0000-0000-000000000001", quantity: 2 },
          { book_id: "seeded-book", quantity: 1 },
        ],
        "Tamil Nadu"
      );
      assert.equal(ok.items.length, 1);
      assert.equal(ok.items[0]!.quantity, 3);
      assert.equal(ok.subtotal, 600);
      assert.equal(ok.shippingFee, 60);
      assert.equal(ok.totalAmount, 660);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevRole;
    }
  });

  it("refuses payment verification on already-cancelled orders without mutating DB status", async () => {
    const orders = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        order_number: "MK-CANCEL-1",
        status: "cancelled",
        payment_status: "pending",
        razorpay_order_id: "order_CancelGuard1234",
        razorpay_payment_id: null,
        total_amount: 360,
        shipping_address: { full_name: "Test" },
        guest_phone: "9876543210",
        guest_email: "test@example.com",
        order_items: [],
      },
    ];

    const prevFetch = globalThis.fetch;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-supabase.local";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key-for-unit-test";
    process.env.RAZORPAY_KEY_SECRET = "mock_rzp_secret_for_unit_test";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers || (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined));
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;

      if (url.pathname === "/rest/v1/orders" && method === "PATCH") {
        const matched = orders.filter((o) => {
          for (const [k, v] of url.searchParams.entries()) {
            if (k === "select") continue;
            if (v.startsWith("eq.") && String((o as Record<string, unknown>)[k]) !== v.slice(3)) return false;
            if (v.startsWith("neq.") && String((o as Record<string, unknown>)[k]) === v.slice(4)) return false;
          }
          return true;
        });
        for (const m of matched) Object.assign(m, body);
        return new Response(JSON.stringify(matched), { status: 200, headers: { "Content-Type": "application/json" } });
      }

      if (url.pathname === "/rest/v1/orders" && method === "GET") {
        const accept = headers.get("accept") || "";
        const rzpOrd = url.searchParams.get("razorpay_order_id")?.slice(3);
        const matched = orders.filter((o) => o.razorpay_order_id === rzpOrd);
        return new Response(
          JSON.stringify(accept.includes("object+json") ? matched[0] || null : matched),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      const rzpOrderId = "order_CancelGuard1234";
      const rzpPayId = "pay_CancelTest12345";
      const sig = crypto
        .createHmac("sha256", "mock_rzp_secret_for_unit_test")
        .update(`${rzpOrderId}|${rzpPayId}`)
        .digest("hex");

      const req = new NextRequest("http://127.0.0.1/api/orders/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          razorpay_order_id: rzpOrderId,
          razorpay_payment_id: rzpPayId,
          razorpay_signature: sig,
        }),
      });
      const res = await verifyOrderHandler(req);
      assert.equal(res.status, 400);
      assert.equal(orders[0]!.status, "cancelled");
      assert.equal(orders[0]!.payment_status, "pending");
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevRole;
      if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  it("covers crypto, backup-code normalization, and zero-boundary shipping guards", () => {
    assert.equal(normalizeBackupCode("ab-cd_ef12! "), "ABCDEF12");
    assert.equal(constantTimeEqual("abc", "abcd"), false);
    assert.equal(constantTimeEqual("abcd", "abce"), false);
    assert.equal(constantTimeEqual("abcd", "abcd"), true);

    assert.equal(verifyWebhookSignature("", "sig", "sec"), false);
    assert.equal(verifyWebhookSignature("body", "", "sec"), false);
    assert.equal(verifyWebhookSignature("body", "sig", ""), false);

    assert.equal(sanitizeNonNegativeNumber(0, 60), 0);
    assert.equal(sanitizeNonNegativeNumber(-1, 60), 60);
    assert.equal(
      computeShippingFee(500, "Tamil Nadu", {
        standard_shipping_fee: 60,
        other_india_shipping_fee: 100,
        free_shipping_threshold: 0,
      }),
      60
    );
  });
});
