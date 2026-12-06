import { createAdminClient } from "@/lib/supabase/admin";
import { FEATURE_FLAGS } from "@/lib/features";
import { sendOrderConfirmationEmail } from "@/lib/email";
import {
  buildInvoiceSnapshot,
  computeIndianFinancialYear,
  getSellerInvoiceConfig,
  type InvoiceSnapshot,
} from "@/lib/invoicing";

export interface ConfirmableOrderRow {
  id: string;
  order_number: string;
  user_id?: string | null;
  status: string;
  payment_status: string;
  razorpay_payment_id?: string | null;
  payment_method?: string | null;
  subtotal?: number | null;
  shipping_fee?: number | null;
  discount?: number | null;
  total_amount: number;
  created_at?: string | null;
  tracking_token?: string | null;
  confirmation_email_sent_at?: string | null;
  invoice_number?: string | null;
  invoice_snapshot?: InvoiceSnapshot | null;
  guest_phone?: string | null;
  guest_email?: string | null;
  shipping_address?: {
    full_name?: string;
    phone?: string;
    house_name?: string;
    street?: string;
    landmark?: string;
    city?: string;
    state?: string;
    pincode?: string;
  } | null;
  order_items?: Array<{
    book_id?: string | null;
    title: string;
    price: number;
    quantity: number;
    line_total?: number;
  }>;
}

export async function recordOrderStatusHistory(
  adminSupabase: ReturnType<typeof createAdminClient>,
  entry: {
    orderId: string;
    fromStatus?: string | null;
    toStatus: string;
    fromPaymentStatus?: string | null;
    toPaymentStatus?: string | null;
    actorType: "customer" | "admin" | "webhook" | "cron" | "system";
    actorId?: string | null;
    note?: string | null;
  }
): Promise<void> {
  try {
    await adminSupabase.from("order_status_history").insert({
      order_id: entry.orderId,
      from_status: entry.fromStatus || null,
      to_status: entry.toStatus,
      from_payment_status: entry.fromPaymentStatus || null,
      to_payment_status: entry.toPaymentStatus || null,
      actor_type: entry.actorType,
      actor_id: entry.actorId || null,
      note: entry.note || null,
    });
  } catch {
    // Non-blocking fallback when migration 037 is not yet applied
  }
}

export async function ensureOrderInvoiceSnapshot(
  adminSupabase: ReturnType<typeof createAdminClient>,
  order: ConfirmableOrderRow,
  buyerEmail?: string | null
): Promise<{ invoiceNumber: string; snapshot: InvoiceSnapshot } | null> {
  if (order.invoice_number && order.invoice_snapshot) {
    return { invoiceNumber: order.invoice_number, snapshot: order.invoice_snapshot };
  }

  const cfg = getSellerInvoiceConfig();
  const fy = computeIndianFinancialYear(order.created_at || new Date());
  let invoiceNumber = order.invoice_number || null;

  if (!invoiceNumber) {
    try {
      const { data: seqNumber, error: seqErr } = await adminSupabase.rpc("next_invoice_number", {
        p_prefix: cfg.prefix,
        p_fy: fy,
      });
      if (!seqErr && typeof seqNumber === "string" && seqNumber.trim()) {
        invoiceNumber = seqNumber.trim();
      }
    } catch {
      // Fallback when DB counter RPC is not yet applied
    }
    if (!invoiceNumber) {
      invoiceNumber = `${cfg.prefix}/${fy}/${order.order_number.replace(/[^A-Z0-9]/gi, "").slice(-6)}`;
    }
  }

  const subtotalVal =
    typeof order.subtotal === "number"
      ? order.subtotal
      : (order.order_items || []).reduce(
          (acc, it) => acc + Number(it.line_total ?? Number(it.price || 0) * Number(it.quantity || 1)),
          0
        );

  try {
    const snapshot = buildInvoiceSnapshot({
      orderNumber: order.order_number,
      orderCreatedAt: order.created_at || new Date().toISOString(),
      invoiceNumber,
      paymentMethod: order.payment_method,
      razorpayPaymentId: order.razorpay_payment_id,
      buyerEmail,
      shippingAddress: order.shipping_address || {},
      items: order.order_items || [],
      subtotal: subtotalVal,
      shippingFee: Number(order.shipping_fee || 0),
      discount: Number(order.discount || 0),
      totalAmount: Number(order.total_amount || 0),
      sellerConfig: cfg,
    });

    await adminSupabase
      .from("orders")
      .update({
        invoice_number: invoiceNumber,
        invoice_snapshot: snapshot as unknown as Record<string, unknown>,
      })
      .eq("id", order.id)
      .is("invoice_number", null);

    return { invoiceNumber, snapshot };
  } catch (err) {
    console.warn("ensureOrderInvoiceSnapshot warning:", err);
    return null;
  }
}

export async function fulfillConfirmedOrderSideEffects(params: {
  adminSupabase: ReturnType<typeof createAdminClient>;
  order: ConfirmableOrderRow;
  actorType: "customer" | "webhook";
  actorId?: string | null;
  paymentId: string;
  paymentMethod?: string | null;
}): Promise<void> {
  const { adminSupabase, order, actorType, actorId, paymentId, paymentMethod } = params;

  await recordOrderStatusHistory(adminSupabase, {
    orderId: order.id,
    fromStatus: order.status,
    toStatus: "confirmed",
    fromPaymentStatus: order.payment_status,
    toPaymentStatus: "paid",
    actorType,
    actorId,
    note: `Payment ${paymentId} verified via ${actorType}`,
  });

  // Resolve buyer email + tracking token once
  let recipientEmail: string | null = order.guest_email || null;
  let trackingToken: string | null = order.tracking_token || null;
  let resolvedUserId: string | null = order.user_id || null;

  try {
    const { data: metaRow } = await adminSupabase
      .from("orders")
      .select("user_id, tracking_token, confirmation_email_sent_at")
      .eq("id", order.id)
      .maybeSingle();

    if (metaRow) {
      trackingToken = metaRow.tracking_token || trackingToken;
      resolvedUserId = metaRow.user_id || resolvedUserId;
    }

    if (!recipientEmail && resolvedUserId) {
      const { data: authUserData } = await adminSupabase.auth.admin.getUserById(resolvedUserId);
      recipientEmail = authUserData?.user?.email || null;
    }
  } catch {
    // Non-blocking
  }

  // Generate & store immutable invoice snapshot once
  await ensureOrderInvoiceSnapshot(
    adminSupabase,
    {
      ...order,
      razorpay_payment_id: paymentId,
      payment_method: paymentMethod || order.payment_method,
    },
    recipientEmail
  );

  // Enqueue ERP sync (non-blocking)
  try {
    const { enqueueOrderSync } = await import("@/lib/erp/sync-queue");
    await enqueueOrderSync({
      orderId: order.id,
      orderNumber: order.order_number,
      customerName: order.shipping_address?.full_name || "Customer",
      customerPhone: order.shipping_address?.phone || order.guest_phone || undefined,
      customerEmail: recipientEmail || undefined,
      shippingAddress: order.shipping_address || undefined,
      totalAmount: order.total_amount || 0,
      items: (order.order_items || []).map((it) => ({
        book_id: it.book_id || undefined,
        title: it.title,
        price: it.price,
        quantity: it.quantity,
      })),
    });
  } catch (erpErr) {
    console.warn("ERP auto-sync enqueue notice:", erpErr);
  }

  // Idempotent confirmation email: claim confirmation_email_sent_at atomically when column exists
  if (FEATURE_FLAGS.orderConfirmationEmail && recipientEmail) {
    try {
      const nowIso = new Date().toISOString();
      const { data: emailClaimed, error: claimErr } = await adminSupabase
        .from("orders")
        .update({ confirmation_email_sent_at: nowIso })
        .eq("id", order.id)
        .is("confirmation_email_sent_at", null)
        .select("id");

      const shouldSend =
        (claimErr && claimErr.code === "42703") ||
        (Array.isArray(emailClaimed) && emailClaimed.length > 0);

      if (shouldSend) {
        const siteBase = (
          process.env.NEXT_PUBLIC_SITE_URL || "https://methagukalanjiyam.in"
        ).replace(/\/$/, "");
        const tokenQs = trackingToken ? `?token=${encodeURIComponent(trackingToken)}` : "";
        const trackingUrl = `${siteBase}/orders/${encodeURIComponent(order.order_number)}${tokenQs}`;
        const invoiceUrl = `${siteBase}/api/orders/${encodeURIComponent(order.order_number)}/invoice${tokenQs}`;

        await sendOrderConfirmationEmail({
          to: recipientEmail,
          customerName: order.shipping_address?.full_name || null,
          orderNumber: order.order_number,
          totalAmount: Number(order.total_amount || 0),
          items: Array.isArray(order.order_items) ? order.order_items : [],
          trackingUrl,
          invoiceUrl,
        });
      }
    } catch (emailErr) {
      console.warn("Order confirmation email dispatch notice:", emailErr);
    }
  }
}
