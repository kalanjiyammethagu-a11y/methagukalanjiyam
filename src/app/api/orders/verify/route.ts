import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { fetchRazorpayPayment, verifyPaymentSignature } from "@/lib/razorpay";
import { verifyPaymentSchema } from "@/lib/validators/order";
import { rateLimit } from "@/lib/rate-limit";
import type { VerifyPaymentApiResponse } from "@/types/razorpay";
import {
  fulfillConfirmedOrderSideEffects,
  type ConfirmableOrderRow,
} from "@/lib/order-fulfillment";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const rl = rateLimit(`orders_verify:${clientIp}`, 15, 5 * 60_000);
    if (!rl.success) {
      return NextResponse.json(
        { error: "Too many verification attempts. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    // 1. Validate payload with strict Zod schema
    const parseResult = verifyPaymentSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: "Invalid payment verification data",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = parseResult.data;

    // 2. Cryptographic signature check (timing-safe HMAC SHA-256)
    const isValid = verifyPaymentSignature({
      order_id: razorpay_order_id,
      payment_id: razorpay_payment_id,
      signature: razorpay_signature,
    });

    const isPlaceholderDb =
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder");

    if (isPlaceholderDb && process.env.ALLOW_MOCK_CHECKOUT !== "true") {
      return NextResponse.json(
        { error: "Payment verification unavailable: database configuration is missing" },
        { status: 503 }
      );
    }

    if (!isValid) {
      console.warn(
        `Signature verification failed for order ${razorpay_order_id} and payment ${razorpay_payment_id}`
      );

      if (!isPlaceholderDb) {
        try {
          const adminSupabase = createAdminClient();
          await adminSupabase
            .from("orders")
            .update({
              payment_status: "failed",
              updated_at: new Date().toISOString(),
            })
            .eq("razorpay_order_id", razorpay_order_id)
            .neq("payment_status", "paid")
            .neq("payment_status", "refunded")
            .neq("payment_status", "partially_refunded")
            .neq("status", "cancelled");

          await adminSupabase.from("audit_logs").insert({
            action: "payment_verification_failed",
            resource_type: "orders",
            resource_id: razorpay_order_id,
            metadata: {
              razorpay_payment_id,
              razorpay_order_id,
              reason: "Invalid cryptographic signature",
            },
          });
        } catch (dbErr) {
          console.warn("Could not log failed payment status to DB:", dbErr);
        }
      }

      return NextResponse.json(
        { error: "Invalid payment signature. Transaction could not be verified." },
        { status: 400 }
      );
    }

    // 3. Authenticate user, enforce verified email (D4) & ownership (IDOR defense)
    let authUserId: string | null = null;
    let isVerifiedUser = false;
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      authUserId = user?.id || null;
      if (user) {
        isVerifiedUser =
          Boolean(user.email_confirmed_at) &&
          user.user_metadata?.email_verified !== false;
      }
    } catch {
      authUserId = null;
    }

    let orderId = `order-${Date.now()}`;
    let orderNumber = `MK-TEST-${Date.now().toString().slice(-4)}`;

    if (!isPlaceholderDb) {
      const adminSupabase = createAdminClient();

      // Lookup order first to enforce ownership + amount validation before mutating
      const { data: existingOrder, error: fetchErr } = await adminSupabase
        .from("orders")
        .select(
          "id, order_number, user_id, status, payment_status, razorpay_payment_id, subtotal, shipping_fee, discount, total_amount, created_at, shipping_address, guest_phone, guest_email, order_items (*)"
        )
        .eq("razorpay_order_id", razorpay_order_id)
        .maybeSingle();

      if (fetchErr || !existingOrder) {
        return NextResponse.json(
          { error: "Matching order record not found in database" },
          { status: 400 }
        );
      }

      if (existingOrder.user_id) {
        if (!authUserId) {
          return NextResponse.json(
            { error: "Authentication required to verify this payment." },
            { status: 401 }
          );
        }
        if (existingOrder.user_id !== authUserId) {
          return NextResponse.json(
            { error: "Forbidden: You do not own this order." },
            { status: 403 }
          );
        }
        if (!isVerifiedUser) {
          return NextResponse.json(
            { error: "Email verification required.", code: "email_unverified" },
            { status: 403 }
          );
        }
      }

      // Cross-check payment entity amount & currency via Razorpay API when non-mock keys are active
      let paymentMethod: string | null = null;
      const gatewayPayment = await fetchRazorpayPayment(razorpay_payment_id);
      if (gatewayPayment) {
        const expectedPaise = Math.round(Number(existingOrder.total_amount || 0) * 100);
        if (
          gatewayPayment.currency !== "INR" ||
          !Number.isFinite(gatewayPayment.amount) ||
          gatewayPayment.amount < expectedPaise
        ) {
          await adminSupabase.from("audit_logs").insert({
            action: "verify_payment_amount_mismatch",
            resource_type: "orders",
            resource_id: existingOrder.id,
            metadata: {
              razorpay_payment_id,
              gateway_amount: gatewayPayment.amount,
              expected_paise: expectedPaise,
              currency: gatewayPayment.currency,
            },
          });
          return NextResponse.json(
            { error: "Paid amount does not match order total." },
            { status: 400 }
          );
        }
        paymentMethod = gatewayPayment.method || null;
      }

      // Terminal / already paid checks
      if (existingOrder.status === "cancelled" || existingOrder.status === "refunded") {
        return NextResponse.json(
          { error: `Cannot verify payment for order with status: ${existingOrder.status}` },
          { status: 400 }
        );
      }

      if (existingOrder.payment_status === "paid") {
        if (existingOrder.razorpay_payment_id === razorpay_payment_id) {
          return NextResponse.json(
            {
              success: true,
              message: "Payment already verified and order confirmed.",
              order_id: existingOrder.id,
              order_number: existingOrder.order_number,
            },
            { status: 200 }
          );
        }
        return NextResponse.json(
          { error: "Order is already paid with a different payment reference" },
          { status: 409 }
        );
      }

      // Atomic conditional update: only first caller confirms the order
      const updatePayload: Record<string, unknown> = {
        payment_status: "paid",
        status: existingOrder.status === "pending" ? "confirmed" : existingOrder.status,
        razorpay_payment_id,
        razorpay_signature,
        updated_at: new Date().toISOString(),
      };
      if (paymentMethod) updatePayload.payment_method = paymentMethod;

      let { data: updatedOrders, error: updateError } = await adminSupabase
        .from("orders")
        .update(updatePayload)
        .eq("id", existingOrder.id)
        .neq("payment_status", "paid")
        .neq("status", "cancelled")
        .neq("status", "refunded")
        .select(
          "id, order_number, user_id, status, payment_status, razorpay_payment_id, subtotal, shipping_fee, discount, total_amount, created_at, shipping_address, guest_phone, guest_email, order_items (*)"
        );

      // Graceful retry without optional payment_method column if migration 037 isn't applied yet
      if (updateError && (updateError.code === "PGRST204" || updateError.code === "42703")) {
        delete updatePayload.payment_method;
        ({ data: updatedOrders, error: updateError } = await adminSupabase
          .from("orders")
          .update(updatePayload)
          .eq("id", existingOrder.id)
          .neq("payment_status", "paid")
          .neq("status", "cancelled")
          .neq("status", "refunded")
          .select(
            "id, order_number, user_id, status, payment_status, razorpay_payment_id, subtotal, shipping_fee, discount, total_amount, created_at, shipping_address, guest_phone, guest_email, order_items (*)"
          ));
      }

      if (updateError) {
        console.error("Order update error on payment success:", updateError);
        return NextResponse.json({ error: "Failed to update order status" }, { status: 500 });
      }

      if (!updatedOrders || updatedOrders.length === 0) {
        // Concurrent webhook won the race — confirm idempotently
        return NextResponse.json(
          {
            success: true,
            message: "Payment already verified and order confirmed.",
            order_id: existingOrder.id,
            order_number: existingOrder.order_number,
          },
          { status: 200 }
        );
      }

      const order = updatedOrders[0] as unknown as ConfirmableOrderRow;
      orderId = order.id;
      orderNumber = order.order_number;

      await adminSupabase.from("audit_logs").insert({
        action: "order_payment_verified",
        resource_type: "orders",
        resource_id: order.id,
        metadata: {
          order_number: orderNumber,
          razorpay_payment_id,
          razorpay_order_id,
        },
      });

      await fulfillConfirmedOrderSideEffects({
        adminSupabase,
        order,
        actorType: "customer",
        actorId: authUserId,
        paymentId: razorpay_payment_id,
        paymentMethod,
      });
    }

    const responsePayload: VerifyPaymentApiResponse = {
      success: true,
      message: "Payment successfully verified and order confirmed.",
      order_id: orderId,
      order_number: orderNumber,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error: unknown) {
    console.error("API /api/orders/verify exception:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
