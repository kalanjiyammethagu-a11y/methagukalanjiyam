import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createRazorpayRefund } from "@/lib/razorpay";
import { canCustomerCancelOrder } from "@/lib/order-state-machine";
import { rateLimit } from "@/lib/rate-limit";
import { recordOrderStatusHistory } from "@/lib/order-fulfillment";
import { computeIndianFinancialYear, getSellerInvoiceConfig } from "@/lib/invoicing";
import { sendOrderLifecycleEmail } from "@/lib/email";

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
    const rl = rateLimit(`orders_cancel:${user.id}:${clientIp}`, 5, 5 * 60_000);
    if (!rl.success) {
      return NextResponse.json(
        { error: "Too many cancellation attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    let reason = "Cancelled by customer before dispatch";
    try {
      const body = await req.json();
      if (typeof body?.reason === "string" && body.reason.trim()) {
        reason = body.reason.trim().slice(0, 300);
      }
    } catch {
      // Optional JSON body
    }

    const adminSupabase = createAdminClient();
    const { data: order, error } = await adminSupabase
      .from("orders")
      .select(
        "id, user_id, order_number, status, payment_status, shipment_status, razorpay_payment_id, total_amount, guest_email"
      )
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error || !order || order.user_id !== user.id) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (order.status === "cancelled") {
      return NextResponse.json(
        {
          success: true,
          message: "Order is already cancelled.",
          order_number: order.order_number,
        },
        { status: 200 }
      );
    }

    if (!canCustomerCancelOrder(order.status, order.shipment_status)) {
      return NextResponse.json(
        { error: "This order has already been dispatched and cannot be cancelled online." },
        { status: 400 }
      );
    }

    // Cancel atomically before initiating refund so concurrent cancel calls cannot double-refund
    const { data: cancelledRows, error: cancelErr } = await adminSupabase
      .from("orders")
      .update({
        status: "cancelled",
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .in("status", ["pending", "confirmed", "packed"])
      .select("id");

    if (cancelErr || !cancelledRows || cancelledRows.length === 0) {
      return NextResponse.json({ error: "Could not cancel order in its current state." }, { status: 409 });
    }

    await recordOrderStatusHistory(adminSupabase, {
      orderId: order.id,
      fromStatus: order.status,
      toStatus: "cancelled",
      fromPaymentStatus: order.payment_status,
      toPaymentStatus: order.payment_status,
      actorType: "customer",
      actorId: user.id,
      note: reason,
    });

    let refundResult: { id: string; status: string; amount: number } | null = null;
    if (order.payment_status === "paid" && order.razorpay_payment_id) {
      const amountPaise = Math.round(Number(order.total_amount || 0) * 100);
      const idempotencyKey = `cancel_${order.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 32)}`;

      const rpRefund = await createRazorpayRefund({
        paymentId: order.razorpay_payment_id,
        amountPaise,
        idempotencyKey,
        reason,
      });
      refundResult = { id: rpRefund.id, status: rpRefund.status, amount: rpRefund.amount };

      let creditNoteNumber: string | null = null;
      try {
        const cfg = getSellerInvoiceConfig();
        const fy = computeIndianFinancialYear(new Date());
        const { data: cn } = await adminSupabase.rpc("next_invoice_number", {
          p_prefix: cfg.creditNotePrefix,
          p_fy: fy,
        });
        if (typeof cn === "string" && cn) creditNoteNumber = cn;
      } catch {}

      try {
        await adminSupabase.from("order_refunds").insert({
          order_id: order.id,
          razorpay_payment_id: order.razorpay_payment_id,
          razorpay_refund_id: rpRefund.id,
          idempotency_key: idempotencyKey,
          amount_paise: amountPaise,
          status: rpRefund.status === "processed" ? "processed" : "initiated",
          reason,
          credit_note_number: creditNoteNumber,
          initiated_by: user.id,
          actor_type: "customer",
        });
      } catch {}

      const refundUpdate: Record<string, unknown> = {
        payment_status: "refunded",
        refund_status: rpRefund.status === "processed" ? "processed" : "initiated",
        refunded_amount_paise: amountPaise,
        razorpay_refund_id: rpRefund.id,
        refund_reason: reason,
        updated_at: new Date().toISOString(),
      };
      if (creditNoteNumber) refundUpdate.credit_note_number = creditNoteNumber;
      if (rpRefund.status === "processed") refundUpdate.refunded_at = new Date().toISOString();

      const { error: refUpdErr } = await adminSupabase.from("orders").update(refundUpdate).eq("id", order.id);
      if (refUpdErr && (refUpdErr.code === "PGRST204" || refUpdErr.code === "42703")) {
        await adminSupabase
          .from("orders")
          .update({ payment_status: "refunded", updated_at: new Date().toISOString() })
          .eq("id", order.id);
      }

      await recordOrderStatusHistory(adminSupabase, {
        orderId: order.id,
        fromStatus: "cancelled",
        toStatus: "cancelled",
        fromPaymentStatus: "paid",
        toPaymentStatus: "refunded",
        actorType: "customer",
        actorId: user.id,
        note: `Refund ${rpRefund.id} initiated (${reason})`,
      });

      const recipientEmail = user.email || order.guest_email || null;
      if (recipientEmail) {
        await sendOrderLifecycleEmail({
          to: recipientEmail,
          orderNumber: order.order_number,
          event: "refund_processed",
          refundAmount: amountPaise / 100,
        });
      }
    }

    return NextResponse.json(
      {
        success: true,
        order_number: order.order_number,
        status: "cancelled",
        refund: refundResult,
        message: refundResult
          ? "Order cancelled and refund initiated. Funds typically reflect in 5–7 working days."
          : "Order cancelled successfully.",
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/orders/[orderNumber]/cancel error:", err);
    return NextResponse.json({ error: "Failed to cancel order" }, { status: 500 });
  }
}
