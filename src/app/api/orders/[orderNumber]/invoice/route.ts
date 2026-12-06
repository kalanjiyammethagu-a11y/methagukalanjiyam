import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth-service";
import { isValidOrderTrackingToken } from "@/lib/order-token";
import { FEATURE_FLAGS } from "@/lib/features";
import { ensureOrderInvoiceSnapshot, type ConfirmableOrderRow } from "@/lib/order-fulfillment";
import { buildInvoiceSnapshot, generateInvoicePdfBuffer, type InvoiceSnapshot } from "@/lib/invoicing";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderNumber: string }> }
) {
  try {
    const { orderNumber } = await context.params;
    if (!orderNumber) {
      return NextResponse.json({ error: "Order number is required" }, { status: 400 });
    }

    const adminSupabase = createAdminClient();
    const { data: order, error } = await adminSupabase
      .from("orders")
      .select(
        "id, user_id, order_number, tracking_token, status, payment_status, razorpay_payment_id, subtotal, shipping_fee, discount, total_amount, created_at, guest_email, shipping_address, order_items (*)"
      )
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error || !order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // Strict ownership / admin / tracking-token authorization
    let authorized = false;
    const adminAuth = await requireAdmin(req);
    if (adminAuth.authorized) {
      authorized = true;
    }

    if (!authorized) {
      try {
        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user && order.user_id && user.id === order.user_id) {
          authorized = true;
        }
      } catch {
        // Unauthenticated
      }
    }

    const tokenQuery = req.nextUrl.searchParams.get("token")?.trim() || "";
    if (!authorized && FEATURE_FLAGS.unguessableOrderTrackingLink && tokenQuery) {
      if (isValidOrderTrackingToken(tokenQuery, order.tracking_token)) {
        authorized = true;
      }
    }

    if (!authorized) {
      // Uniform 404 to avoid disclosing order existence to unauthorized users
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (order.payment_status !== "paid" && order.payment_status !== "refunded" && order.payment_status !== "partially_refunded") {
      return NextResponse.json(
        { error: "Invoice is available only after payment confirmation." },
        { status: 400 }
      );
    }

    // Fetch optional invoice columns if migration 037 is applied
    let existingSnapshot: InvoiceSnapshot | null = null;
    let invoiceNumber: string | null = null;
    let creditNoteNumber: string | null = null;
    let paymentMethod: string | null = null;
    try {
      const { data: invCols } = await adminSupabase
        .from("orders")
        .select("invoice_number, invoice_snapshot, credit_note_number, payment_method")
        .eq("id", order.id)
        .maybeSingle();
      if (invCols) {
        invoiceNumber = (invCols as { invoice_number?: string | null }).invoice_number || null;
        existingSnapshot = (invCols as { invoice_snapshot?: InvoiceSnapshot | null }).invoice_snapshot || null;
        creditNoteNumber = (invCols as { credit_note_number?: string | null }).credit_note_number || null;
        paymentMethod = (invCols as { payment_method?: string | null }).payment_method || null;
      }
    } catch {
      // Migration 037 optional columns not yet applied
    }

    let buyerEmail: string | null = order.guest_email || null;
    if (!buyerEmail && order.user_id) {
      try {
        const { data: authUser } = await adminSupabase.auth.admin.getUserById(order.user_id);
        buyerEmail = authUser?.user?.email || null;
      } catch {}
    }

    let snapshot = existingSnapshot;
    if (!snapshot) {
      const ensured = await ensureOrderInvoiceSnapshot(
        adminSupabase,
        {
          ...(order as unknown as ConfirmableOrderRow),
          invoice_number: invoiceNumber,
          payment_method: paymentMethod,
        },
        buyerEmail
      );
      if (ensured) {
        snapshot = ensured.snapshot;
      } else {
        snapshot = buildInvoiceSnapshot({
          orderNumber: order.order_number,
          orderCreatedAt: order.created_at,
          invoiceNumber: invoiceNumber || `MK/${order.order_number}`,
          creditNoteNumber,
          paymentMethod,
          razorpayPaymentId: order.razorpay_payment_id,
          buyerEmail,
          shippingAddress: order.shipping_address || {},
          items: order.order_items || [],
          subtotal: Number(order.subtotal || 0),
          shippingFee: Number(order.shipping_fee || 0),
          discount: Number(order.discount || 0),
          totalAmount: Number(order.total_amount || 0),
        });
      }
    } else if (creditNoteNumber && !snapshot.creditNoteNumber) {
      snapshot = {
        ...snapshot,
        documentType: "CREDIT NOTE",
        creditNoteNumber,
        originalInvoiceNumber: snapshot.invoiceNumber,
      };
    }

    const pdfBuffer = await generateInvoicePdfBuffer(snapshot);
    const inline = req.nextUrl.searchParams.get("inline") === "1";

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="Invoice-${order.order_number}.pdf"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (err) {
    console.error("GET /api/orders/[orderNumber]/invoice error:", err);
    return NextResponse.json({ error: "Failed to generate invoice PDF" }, { status: 500 });
  }
}
