import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth-service";
import { createRazorpayRefund } from "@/lib/razorpay";
import { recordOrderStatusHistory } from "@/lib/order-fulfillment";
import { computeIndianFinancialYear, getSellerInvoiceConfig } from "@/lib/invoicing";
import { sendOrderLifecycleEmail } from "@/lib/email";
import { apiErrorResponse } from "@/lib/api-error";

export const dynamic = "force-dynamic";

const adminRefundSchema = z.object({
  orderId: z.string().uuid(),
  amountPaise: z.number().int().positive().optional(),
  reason: z.string().trim().min(3, "Refund reason is required").max(300),
  idempotencyKey: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{10,64}$/)
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const parsed = adminRefundSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid refund payload" },
        { status: 400 }
      );
    }

    const { orderId, amountPaise: requestedPaise, reason } = parsed.data;
    const adminSupabase = createAdminClient();

    const { data: order, error } = await adminSupabase
      .from("orders")
      .select("id, order_number, user_id, guest_email, status, payment_status, razorpay_payment_id, total_amount")
      .eq("id", orderId)
      .maybeSingle();

    if (error || !order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (!order.razorpay_payment_id) {
      return NextResponse.json({ error: "No Razorpay payment ID recorded for this order." }, { status: 400 });
    }

    if (order.payment_status !== "paid" && order.payment_status !== "partially_refunded") {
      return NextResponse.json(
        { error: `Cannot refund order with payment_status '${order.payment_status}'` },
        { status: 400 }
      );
    }

    let alreadyRefundedPaise = 0;
    try {
      const { data: extra } = await adminSupabase
        .from("orders")
        .select("refunded_amount_paise")
        .eq("id", order.id)
        .maybeSingle();
      alreadyRefundedPaise = Number((extra as { refunded_amount_paise?: number } | null)?.refunded_amount_paise || 0);
    } catch {}

    const totalPaise = Math.round(Number(order.total_amount || 0) * 100);
    const remainingPaise = Math.max(0, totalPaise - alreadyRefundedPaise);
    const refundAmountPaise = requestedPaise ?? remainingPaise;

    if (refundAmountPaise <= 0 || refundAmountPaise > remainingPaise) {
      return NextResponse.json(
        { error: `Invalid refund amount. Remaining refundable amount: ${remainingPaise} paise.` },
        { status: 400 }
      );
    }

    const idempotencyKey =
      parsed.data.idempotencyKey ||
      `adm_${order.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16)}_${alreadyRefundedPaise}_${refundAmountPaise}`;

    // Idempotent check on order_refunds if table exists
    try {
      const { data: existingRefund } = await adminSupabase
        .from("order_refunds")
        .select("razorpay_refund_id, status, amount_paise")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existingRefund) {
        return NextResponse.json(
          {
            success: true,
            duplicate: true,
            refund: existingRefund,
            message: "Refund already processed for this idempotency key.",
          },
          { status: 200 }
        );
      }
    } catch {}

    const rpRefund = await createRazorpayRefund({
      paymentId: order.razorpay_payment_id,
      amountPaise: refundAmountPaise,
      idempotencyKey,
      reason,
    });

    const newCumulativePaise = alreadyRefundedPaise + refundAmountPaise;
    const isFullRefund = newCumulativePaise >= totalPaise;
    const nextPayStatus = isFullRefund ? "refunded" : "partially_refunded";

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
        amount_paise: refundAmountPaise,
        status: rpRefund.status === "processed" ? "processed" : "initiated",
        reason,
        credit_note_number: creditNoteNumber,
        initiated_by: auth.userId || null,
        actor_type: "admin",
      });
    } catch {}

    const orderUpdate: Record<string, unknown> = {
      payment_status: nextPayStatus,
      refund_status: rpRefund.status === "processed" ? "processed" : "initiated",
      refunded_amount_paise: newCumulativePaise,
      razorpay_refund_id: rpRefund.id,
      refund_reason: reason,
      updated_at: new Date().toISOString(),
    };
    if (isFullRefund && order.status !== "cancelled") {
      orderUpdate.status = "refunded";
    }
    if (creditNoteNumber) orderUpdate.credit_note_number = creditNoteNumber;
    if (rpRefund.status === "processed") orderUpdate.refunded_at = new Date().toISOString();

    const { error: updErr } = await adminSupabase.from("orders").update(orderUpdate).eq("id", order.id);
    if (updErr && (updErr.code === "PGRST204" || updErr.code === "42703")) {
      await adminSupabase
        .from("orders")
        .update({ payment_status: isFullRefund ? "refunded" : order.payment_status, updated_at: new Date().toISOString() })
        .eq("id", order.id);
    }

    await recordOrderStatusHistory(adminSupabase, {
      orderId: order.id,
      fromStatus: order.status,
      toStatus: isFullRefund && order.status !== "cancelled" ? "refunded" : order.status,
      fromPaymentStatus: order.payment_status,
      toPaymentStatus: nextPayStatus,
      actorType: "admin",
      actorId: auth.userId || null,
      note: `Admin refund ${rpRefund.id} (${refundAmountPaise} paise): ${reason}`,
    });

    await adminSupabase.from("audit_logs").insert({
      action: "admin_order_refund",
      resource_type: "orders",
      resource_id: order.id,
      user_id: auth.userId || null,
      metadata: {
        order_number: order.order_number,
        refund_id: rpRefund.id,
        refund_amount_paise: refundAmountPaise,
        reason,
        credit_note_number: creditNoteNumber,
      },
    });

    try {
      let toEmail = order.guest_email || null;
      if (!toEmail && order.user_id) {
        const { data: u } = await adminSupabase.auth.admin.getUserById(order.user_id);
        toEmail = u?.user?.email || null;
      }
      if (toEmail) {
        await sendOrderLifecycleEmail({
          to: toEmail,
          orderNumber: order.order_number,
          event: "refund_processed",
          refundAmount: refundAmountPaise / 100,
        });
      }
    } catch {}

    return NextResponse.json(
      {
        success: true,
        refund: rpRefund,
        credit_note_number: creditNoteNumber,
        payment_status: nextPayStatus,
      },
      { status: 200 }
    );
  } catch (err) {
    return apiErrorResponse("/api/admin/orders/refund", err, 500);
  }
}
