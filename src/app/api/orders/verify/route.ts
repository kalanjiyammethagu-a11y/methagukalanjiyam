import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPaymentSignature } from "@/lib/razorpay";
import { verifyPaymentSchema } from "@/lib/validators/order";
import type { VerifyPaymentApiResponse } from "@/types/razorpay";
import { FEATURE_FLAGS } from "@/lib/features";
import { sendOrderConfirmationEmail } from "@/lib/email";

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

    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } =
      parseResult.data;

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

      // Record failed payment attempt in database
      if (!isPlaceholderDb) {
        try {
          const adminSupabase = createAdminClient();
          await adminSupabase.from("orders")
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
        {
          error: "Invalid payment signature. Transaction could not be verified.",
        },
        { status: 400 }
      );
    }

    // 3. Update order in Supabase with atomic idempotency
    let orderId = `order-${Date.now()}`;
    let orderNumber = `MK-TEST-${Date.now().toString().slice(-4)}`;

    if (!isPlaceholderDb) {
      const adminSupabase = createAdminClient();

      // Atomic update: only update if order is not already paid, cancelled, or refunded
      const { data: updatedOrders, error: updateError } = await adminSupabase
        .from("orders")
        .update({
          payment_status: "paid",
          status: "confirmed",
          razorpay_payment_id: razorpay_payment_id,
          razorpay_signature: razorpay_signature,
          updated_at: new Date().toISOString(),
        })
        .eq("razorpay_order_id", razorpay_order_id)
        .neq("payment_status", "paid")
        .neq("status", "cancelled")
        .neq("status", "refunded")
        .select(
          "id, order_number, status, payment_status, razorpay_payment_id, total_amount, shipping_address, guest_phone, guest_email, order_items (*)"
        );

      if (updateError) {
        console.error("Order update error on payment success:", updateError);
        return NextResponse.json(
          { error: "Failed to update order status" },
          { status: 500 }
        );
      }

      // If atomic update matched 0 rows, evaluate why (replay, conflict, or terminal state)
      if (!updatedOrders || updatedOrders.length === 0) {
        const { data: existingOrder, error: orderFetchError } = await adminSupabase
          .from("orders")
          .select(
            "id, order_number, status, payment_status, razorpay_payment_id, total_amount, shipping_address, guest_phone, guest_email, order_items (*)"
          )
          .eq("razorpay_order_id", razorpay_order_id)
          .maybeSingle();

        if (orderFetchError || !existingOrder) {
          console.error("Order fetch error during verify:", orderFetchError);
          return NextResponse.json(
            { error: "Matching order record not found in database" },
            { status: 400 }
          );
        }

        // Terminal status check
        if (existingOrder.status === "cancelled" || existingOrder.status === "refunded") {
          return NextResponse.json(
            { error: `Cannot verify payment for order with status: ${existingOrder.status}` },
            { status: 400 }
          );
        }

        // Idempotency & Replay Handling
        if (existingOrder.payment_status === "paid") {
          if (existingOrder.razorpay_payment_id === razorpay_payment_id) {
            // Idempotent duplicate verification: already verified with same payment ID
            return NextResponse.json(
              {
                success: true,
                message: "Payment already verified and order confirmed.",
                order_id: existingOrder.id,
                order_number: existingOrder.order_number,
              },
              { status: 200 }
            );
          } else {
            // Replay conflict: Order already paid with a DIFFERENT payment ID
            console.warn(
              `Anomaly / Replay Conflict: Order ${existingOrder.id} is already paid with ${existingOrder.razorpay_payment_id}, rejected new payment ${razorpay_payment_id}`
            );
            return NextResponse.json(
              { error: "Order is already paid with a different payment reference" },
              { status: 409 }
            );
          }
        }

        return NextResponse.json(
          { error: "Order could not be transitioned to paid status" },
          { status: 400 }
        );
      }

      // First-time successful verification
      const order = updatedOrders[0]!;
      orderId = order.id;
      orderNumber = order.order_number;

      // Record audit log for successful payment confirmation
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

      // Enqueue for ERPNext synchronization (non-blocking)
      try {
        const { enqueueOrderSync } = await import("@/lib/erp/sync-queue");
        await enqueueOrderSync({
          orderId: order.id,
          orderNumber: order.order_number,
          customerName: order.shipping_address?.full_name || "Customer",
          customerPhone: order.shipping_address?.phone || order.guest_phone,
          customerEmail: order.guest_email,
          shippingAddress: order.shipping_address,
          totalAmount: order.total_amount || 0,
          items: (order.order_items || []).map((it: { item_code?: string; book_id?: string; title: string; price: number; quantity: number }) => ({
            book_id: it.book_id,
            title: it.title,
            price: it.price,
            quantity: it.quantity,
          })),
        });
      } catch (erpQueueErr) {
        console.warn("ERP auto-sync enqueue notice:", erpQueueErr);
      }

      // Dispatch bilingual confirmation email (non-blocking)
      if (FEATURE_FLAGS.orderConfirmationEmail) {
        try {
          let recipientEmail: string | null = order.guest_email || null;
          let trackingToken: string | null = null;

          const { data: metaRow, error: metaErr } = await adminSupabase.from("orders")
            .select("user_id, tracking_token")
            .eq("id", order.id)
            .maybeSingle();

          let resolvedUserId: string | null = null;
          if (!metaErr && metaRow) {
            trackingToken = metaRow.tracking_token || null;
            resolvedUserId = metaRow.user_id || null;
          } else {
            const { data: uidRow } = await adminSupabase.from("orders")
              .select("user_id")
              .eq("id", order.id)
              .maybeSingle();
            resolvedUserId = uidRow?.user_id || null;
          }

          if (!recipientEmail && resolvedUserId) {
            const { data: authUserData } = await adminSupabase.auth.admin.getUserById(
              resolvedUserId
            );
            recipientEmail = authUserData?.user?.email || null;
          }

          if (recipientEmail) {
            const siteBase = (
              process.env.NEXT_PUBLIC_SITE_URL || "https://methagukalanjiyam.in"
            ).replace(/\/$/, "");
            const trackingUrl = `${siteBase}/orders/${encodeURIComponent(order.order_number)}${
              trackingToken ? `?token=${encodeURIComponent(trackingToken)}` : ""
            }`;
            await sendOrderConfirmationEmail({
              to: recipientEmail,
              customerName: order.shipping_address?.full_name || null,
              orderNumber: order.order_number,
              totalAmount: Number(order.total_amount || 0),
              items: Array.isArray(order.order_items) ? order.order_items : [],
              trackingUrl,
            });
          }
        } catch (emailErr) {
          console.warn("Order confirmation email dispatch notice:", emailErr);
        }
      }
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
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
