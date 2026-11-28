import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidOrderTrackingToken } from "@/lib/order-token";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth-service";
import { rateLimit } from "@/lib/rate-limit";
import { FEATURE_FLAGS } from "@/lib/features";
import {
  mapLegacyCourierToName,
  normalizeShipmentStatus,
  resolveCourierTrackingUrl,
} from "@/lib/tracking";

export const dynamic = "force-dynamic";

function isSchemaMissingError(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "PGRST204" ||
    code === "PGRST205" ||
    code === "PGRST200" ||
    code === "42703" ||
    code === "42P01" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the column") ||
    msg.includes("could not find a relationship")
  );
}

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

    // Explicitly project ONLY customer-safe columns (NEVER internal_note or admin_notes)
    let { data: order, error } = await (adminSupabase.from("orders") as any)
      .select(
        `
        id,
        user_id,
        order_number,
        tracking_token,
        subtotal,
        shipping_fee,
        discount,
        total_amount,
        currency,
        status,
        payment_status,
        courier_name,
        courier,
        tracking_id,
        tracking_number,
        shipment_status,
        tracking_url,
        shipped_at,
        dispatched_at,
        estimated_delivery_date,
        delivered_at,
        customer_note_en,
        customer_note_ta,
        customer_notes,
        created_at,
        shipping_address,
        order_items (
          id,
          title,
          price,
          quantity,
          line_total,
          cover_url
        )
      `
      )
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (error && isSchemaMissingError(error)) {
      ({ data: order, error } = await (adminSupabase.from("orders") as any)
        .select(
          `
          id,
          user_id,
          order_number,
          subtotal,
          shipping_fee,
          discount,
          total_amount,
          currency,
          status,
          payment_status,
          tracking_number,
          courier,
          tracking_url,
          dispatched_at,
          delivered_at,
          customer_notes,
          created_at,
          shipping_address,
          order_items (
            id,
            title,
            price,
            quantity,
            line_total,
            cover_url
          )
        `
        )
        .eq("order_number", orderNumber)
        .maybeSingle());
    }

    if (error || !order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // Check authorization: verified Admin via requireAdmin(), authenticated order owner, or phone match
    let isAuthorized = false;
    let isAdmin = false;
    let authenticatedUserId: string | null = null;

    const adminAuth = await requireAdmin(req);
    if (adminAuth.authorized) {
      isAuthorized = true;
      isAdmin = true;
    }

    if (!isAuthorized) {
      try {
        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          authenticatedUserId = user.id;
          if (order.user_id && user.id === order.user_id) {
            isAuthorized = true;
          }
        }
      } catch {
        // Unauthenticated visitor
      }
    }

    const tokenQuery = req.nextUrl.searchParams.get("token")?.trim() || "";
    if (!isAuthorized && FEATURE_FLAGS.unguessableOrderTrackingLink && tokenQuery) {
      const clientIp =
        req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "unknown";
      const rl = rateLimit(`order_token_lookup:${clientIp}:${order.order_number}`, 15, 5 * 60_000);
      if (!rl.success) {
        return NextResponse.json(
          { error: "Too many verification attempts. Please wait a few minutes and try again." },
          { status: 429 }
        );
      }

      if (isValidOrderTrackingToken(tokenQuery, order.tracking_token)) {
        isAuthorized = true;
      }
    }

    const phoneQuery = req.nextUrl.searchParams.get("phone");
    if (!isAuthorized && phoneQuery && order.shipping_address?.phone) {
      const clientIp =
        req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "unknown";
      const rl = rateLimit(`order_phone_lookup:${clientIp}:${order.order_number}`, 10, 5 * 60_000);
      if (!rl.success) {
        return NextResponse.json(
          { error: "Too many verification attempts. Please wait a few minutes and try again." },
          { status: 429 }
        );
      }

      const cleanParam = phoneQuery.replace(/\D/g, "");
      const cleanOrderPhone = String(order.shipping_address.phone).replace(/\D/g, "");
      if (
        cleanParam.length >= 10 &&
        cleanOrderPhone.length >= 10 &&
        cleanOrderPhone.slice(-10) === cleanParam.slice(-10)
      ) {
        isAuthorized = true;
      }
    }

    // Block logged-in non-owners from inspecting another customer's order without valid phone proof
    if (!isAuthorized && authenticatedUserId && order.user_id && authenticatedUserId !== order.user_id) {
      return NextResponse.json(
        { error: "Forbidden: You do not have permission to view this order." },
        { status: 403 }
      );
    }

    // Normalize tracking metadata while strictly withholding internal_note / admin_notes
    const courierName =
      order.courier_name || mapLegacyCourierToName(order.courier) || "ST Courier";
    const trackingId = order.tracking_id || order.tracking_number || null;
    const shipmentStatus = normalizeShipmentStatus(
      order.shipment_status,
      order.status,
      trackingId
    );
    const trackingUrl = order.tracking_url || resolveCourierTrackingUrl(courierName);

    let shipmentEvents: Array<{
      id: string;
      order_id: string;
      status: string;
      note: string | null;
      created_at: string;
    }> = [];

    if (isAuthorized) {
      const { data: events, error: eventsErr } = await (
        adminSupabase.from("order_shipment_events") as any
      )
        .select("id, order_id, status, note, created_at")
        .eq("order_id", order.id)
        .order("created_at", { ascending: true });

      if (!eventsErr && Array.isArray(events)) {
        shipmentEvents = events;
      }
    }

    if (!isAuthorized) {
      // Unauthenticated visitor: expose zero PII, zero address fields, zero line items or totals
      return NextResponse.json({
        order: {
          id: order.id,
          order_number: order.order_number,
          status: order.status,
          payment_status: order.payment_status,
          created_at: order.created_at,
          courier_name: courierName,
          shipment_status: shipmentStatus,
          shipment_events: [],
          order_items: [],
          shipping_address: {},
          subtotal: 0,
          shipping_fee: 0,
          discount: 0,
          total_amount: 0,
          currency: order.currency,
          is_authorized: false,
        },
      });
    }

    const sanitizedOrder: Record<string, any> = {
      id: order.id,
      order_number: order.order_number,
      subtotal: order.subtotal,
      shipping_fee: order.shipping_fee,
      discount: order.discount,
      total_amount: order.total_amount,
      currency: order.currency,
      status: order.status,
      payment_status: order.payment_status,
      created_at: order.created_at,
      order_items: order.order_items || [],
      is_authorized: true,
      shipping_address: order.shipping_address,
      courier_name: courierName,
      courier: courierName,
      tracking_id: trackingId,
      tracking_number: trackingId,
      shipment_status: shipmentStatus,
      tracking_url: trackingUrl,
      shipped_at: order.shipped_at || order.dispatched_at || null,
      dispatched_at: order.dispatched_at || order.shipped_at || null,
      estimated_delivery_date: order.estimated_delivery_date || null,
      delivered_at: order.delivered_at || null,
      customer_note_en: order.customer_note_en || order.customer_notes || null,
      customer_note_ta: order.customer_note_ta || order.customer_notes || null,
      shipment_events: shipmentEvents,
    };

    // Explicitly avoid ever returning user_id, internal_note, admin_notes, or changed_by (if !isAdmin)
    if (isAdmin) {
      sanitizedOrder.is_admin_viewer = true;
    }

    return NextResponse.json({ order: sanitizedOrder });
  } catch (err: any) {
    console.error("GET /api/orders/[orderNumber] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
