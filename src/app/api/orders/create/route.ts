import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateOrderTrackingToken } from "@/lib/order-token";
import { createClient } from "@/lib/supabase/server";
import { createOrderSchema } from "@/lib/validators/order";
import {
  calculateOrderSummaryAsync,
  createRazorpayOrder,
} from "@/lib/razorpay";
import { CreateOrderApiResponse } from "@/types/razorpay";
import { FEATURE_FLAGS } from "@/lib/features";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    // 1. Strict boundary validation with Zod
    const parseResult = createOrderSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: "Invalid order data",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const {
      items,
      shipping_address,
      customer_notes,
      is_guest_checkout,
      guest_phone,
      guest_email,
    } = parseResult.data;

    // 2. Authenticate user & enforce verified email SERVER-SIDE (D4) before checkout
    let userId: string | null = null;
    let isVerifiedUser = false;
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        userId = user.id;
        isVerifiedUser =
          Boolean(user.email_confirmed_at) &&
          user.user_metadata?.email_verified !== false;
      }
    } catch {
      // Supabase client error
    }

    if (!userId) {
      return NextResponse.json(
        {
          error: "Account required. Please log in or create an account to complete your order.",
          requiresAuth: true,
        },
        { status: 401 }
      );
    }

    if (!isVerifiedUser) {
      return NextResponse.json(
        {
          error: "Email verification required before placing an order. Please verify your email address.",
          code: "email_unverified",
        },
        { status: 403 }
      );
    }

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const rl = rateLimit(`orders_create:${userId}:${clientIp}`, 10, 5 * 60_000);
    if (!rl.success) {
      return NextResponse.json(
        { error: "Too many checkout attempts. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    // 3. Opportunistically release stale unpaid pending orders (>30 mins) so abandoned checkouts
    // never permanently lock scarce book inventory even when external cron is unavailable.
    try {
      const isPlaceholderDb =
        !process.env.NEXT_PUBLIC_SUPABASE_URL ||
        process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
        !process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder");
      if (!isPlaceholderDb) {
        const adminSupabase = createAdminClient();
        const { error: cleanupErr } = await adminSupabase.rpc("cancel_stale_pending_orders", {
          p_older_than_minutes: 30,
        });
        if (cleanupErr) {
          console.warn("[orders/create] Stale pending order cleanup RPC warning:", cleanupErr.message);
        }
      }
    } catch (_cleanupExRaw: unknown) {
    const cleanupEx = (_cleanupExRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
      console.warn("[orders/create] Stale pending order cleanup exception:", cleanupEx?.message);
    }

    // 4. Server-side computation of prices, subtotal, shipping, and total amount in paise
    // NEVER trust prices from the client
    let summary;
    try {
      summary = await calculateOrderSummaryAsync(items, shipping_address.state);
    } catch (_calcErrorRaw: unknown) {
    const calcError = (_calcErrorRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
      return apiErrorResponse("/api/orders/create", calcError, 400);
    }

    // 4. Generate unique business order number
    const orderNumber = `MK-${Date.now().toString().slice(-6)}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}`;

    // 5. Create Razorpay order via server SDK / REST API (amount in Paise)
    const keyId =
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || "";

    const razorpayOrder = await createRazorpayOrder({
      amount: summary.amountInPaise,
      currency: "INR",
      receipt: orderNumber,
      notes: {
        order_number: orderNumber,
        customer_phone: shipping_address.phone || guest_phone || "",
        customer_name: shipping_address.full_name || "",
        items_count: summary.items.length.toString(),
      },
    });

    if (!razorpayOrder || !razorpayOrder.id) {
      return NextResponse.json(
        { error: "Payment gateway order generation failed" },
        { status: 502 }
      );
    }

    // 6. Atomically persist Order and Order Items using PostgreSQL RPC
    const isPlaceholderDb =
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder");

    if (isPlaceholderDb && process.env.ALLOW_MOCK_CHECKOUT !== "true") {
      return NextResponse.json(
        { error: "Order persistence unavailable: database configuration is missing" },
        { status: 503 }
      );
    }

    let orderRecord: { id: string; order_number: string } = {
      id: `mock-order-${Date.now()}`,
      order_number: orderNumber,
    };
    let trackingToken: string | null = null;

    if (!isPlaceholderDb) {
      const adminSupabase = createAdminClient();

      const orderItemsPayload = summary.items.map((item) => ({
        book_id: item.book.id,
        title: item.book.title,
        price: item.unitPrice,
        quantity: item.quantity,
        line_total: item.lineTotal,
        cover_url: item.book.image || null,
      }));

      // Call atomic PostgreSQL function create_order_atomic
      const { data: rpcResult, error: rpcError } = await adminSupabase.rpc(
        "create_order_atomic",
        {
          p_order_number: orderNumber,
          p_user_id: userId,
          p_is_guest_checkout: is_guest_checkout,
          p_guest_phone: guest_phone || shipping_address.phone || null,
          p_guest_email: guest_email || null,
          p_subtotal: summary.subtotal,
          p_shipping_fee: summary.shippingFee,
          p_discount: 0,
          p_total_amount: summary.totalAmount,
          p_currency: "INR",
          p_razorpay_order_id: razorpayOrder.id,
          p_shipping_address: shipping_address,
          p_customer_notes: customer_notes || null,
          p_items: orderItemsPayload,
        }
      );

      if (rpcError || !rpcResult?.order_id) {
        console.error("Atomic order creation failed:", rpcError);
        return NextResponse.json(
          {
            error:
              "Failed to atomically persist order and allocate inventory",
          },
          { status: 400 }
        );
      }

      orderRecord = {
        id: rpcResult.order_id,
        order_number: rpcResult.order_number,
      };

      if (FEATURE_FLAGS.unguessableOrderTrackingLink) {
        try {
          const candidateToken = generateOrderTrackingToken();
          const { data: tokenRow, error: tokenErr } = await adminSupabase.from("orders")
            .select("tracking_token")
            .eq("id", orderRecord.id)
            .maybeSingle();

          if (!tokenErr) {
            if (tokenRow?.tracking_token) {
              trackingToken = String(tokenRow.tracking_token);
            } else {
              const { error: updateTokenErr } = await adminSupabase.from("orders")
                .update({ tracking_token: candidateToken })
                .eq("id", orderRecord.id);
              if (!updateTokenErr) {
                trackingToken = candidateToken;
              }
            }
          }
        } catch {
          // Non-blocking fallback when tracking_token column is not yet migrated
        }
      }
    }

    const responsePayload: CreateOrderApiResponse = {
      order_id: orderRecord.id,
      order_number: orderRecord.order_number,
      razorpay_order_id: razorpayOrder.id,
      amount: summary.amountInPaise,
      currency: "INR",
      key_id: keyId,
      tracking_token: trackingToken,
    };

    return NextResponse.json(responsePayload, { status: 201 });
  } catch (error: unknown) {
    console.error("API /api/orders/create exception:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
