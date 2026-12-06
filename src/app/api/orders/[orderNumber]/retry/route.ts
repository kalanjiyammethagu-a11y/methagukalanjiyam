import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createRazorpayOrder } from "@/lib/razorpay";
import { canRetryOrderPayment } from "@/lib/order-state-machine";
import { rateLimit } from "@/lib/rate-limit";
import { recordOrderStatusHistory } from "@/lib/order-fulfillment";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderNumber: string }> }
) {
  try {
    const { orderNumber } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const rl = rateLimit(`orders_retry:${user.id}:${clientIp}`, 10, 5 * 60_000);
    if (!rl.success) {
      return NextResponse.json(
        { error: "Too many retry attempts. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    const adminSupabase = createAdminClient();
    const { data: order, error } = await adminSupabase
      .from("orders")
      .select("id, user_id, order_number, status, payment_status, total_amount, shipping_address, guest_phone")
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error || !order || order.user_id !== user.id) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (!canRetryOrderPayment(order.status, order.payment_status)) {
      return NextResponse.json(
        {
          error: `Payment retry is not allowed for order status '${order.status}' and payment status '${order.payment_status}'.`,
        },
        { status: 400 }
      );
    }

    const amountPaise = Math.round(Number(order.total_amount || 0) * 100);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      return NextResponse.json({ error: "Invalid stored order amount" }, { status: 400 });
    }

    const rpOrder = await createRazorpayOrder({
      amount: amountPaise,
      currency: "INR",
      receipt: order.order_number,
      notes: {
        order_number: order.order_number,
        retry: "true",
        customer_phone: order.shipping_address?.phone || order.guest_phone || "",
      },
    });

    const { error: updErr } = await adminSupabase
      .from("orders")
      .update({
        razorpay_order_id: rpOrder.id,
        payment_status: "pending",
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("status", "pending");

    if (updErr) {
      return NextResponse.json({ error: "Failed to prepare retry payment order" }, { status: 500 });
    }

    await recordOrderStatusHistory(adminSupabase, {
      orderId: order.id,
      fromStatus: order.status,
      toStatus: order.status,
      fromPaymentStatus: order.payment_status,
      toPaymentStatus: "pending",
      actorType: "customer",
      actorId: user.id,
      note: `Payment retry initialized (${rpOrder.id})`,
    });

    const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || "";
    return NextResponse.json(
      {
        order_id: order.id,
        order_number: order.order_number,
        razorpay_order_id: rpOrder.id,
        amount: amountPaise,
        currency: "INR",
        key_id: keyId,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/orders/[orderNumber]/retry error:", err);
    return NextResponse.json({ error: "Failed to initialize payment retry" }, { status: 500 });
  }
}
