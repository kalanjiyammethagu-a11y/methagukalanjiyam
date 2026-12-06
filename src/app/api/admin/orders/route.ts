import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth-service";
import {
  adminOrderBulkUpdateSchema,
  adminOrderTrackingUpdateSchema,
} from "@/lib/validators/admin";
import { FEATURE_FLAGS } from "@/lib/features";
import {
  canTransitionOrderStatus,
  canTransitionPaymentStatus,
} from "@/lib/order-state-machine";
import { recordOrderStatusHistory } from "@/lib/order-fulfillment";
import { sendOrderLifecycleEmail } from "@/lib/email";
import {
  ST_COURIER_DEFAULT_NAME,
  findDuplicateTrackingOrders,
  mapCourierNameToLegacyEnum,
  mapLegacyCourierToName,
  mapShipmentStatusToDbOrderStatus,
  normalizeShipmentStatus,
  normalizeTrackingId,
  resolveCourierTrackingUrl,
} from "@/lib/tracking";

export const dynamic = "force-dynamic";

function isSchemaMissingError(_err: unknown): boolean {
  const err = (_err ?? {}) as { code?: string; message?: string };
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

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const adminSupabase = createAdminClient();
    let schemaReady = true;

    let { data: orders, error } = await adminSupabase.from("orders")
      .select(
        `
        *,
        order_items (*),
        order_shipment_events (
          id,
          order_id,
          status,
          note,
          changed_by,
          created_at
        )
      `
      )
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error && isSchemaMissingError(error)) {
      schemaReady = false;
      ({ data: orders, error } = await adminSupabase.from("orders")
        .select(
          `
          *,
          order_items (*)
        `
        )
        .order("created_at", { ascending: false })
        .limit(1000));
    }

    if (error) {
      console.error("Failed to fetch admin orders:", error);
      return NextResponse.json({ error: "Failed to load orders" }, { status: 500 });
    }

    const normalizedOrders = (orders || []).map((o: Record<string, unknown> & { id: string; order_number: string; status?: string; payment_status?: string; courier_name?: string; courier?: string; tracking_id?: string; tracking_number?: string; shipment_status?: string; tracking_url?: string; shipped_at?: string; dispatched_at?: string }) => {
      const sortedEvents = Array.isArray(o.order_shipment_events)
        ? [...o.order_shipment_events].sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          )
        : [];
      return {
        ...o,
        order_shipment_events: sortedEvents,
      };
    });

    const byTracking = new Map<string, Array<{ id: string; orderNumber: string }>>();
    for (const o of normalizedOrders) {
      const norm = normalizeTrackingId(o.tracking_id || o.tracking_number || "");
      if (!norm) continue;
      const list = byTracking.get(norm);
      if (list) {
        list.push({ id: o.id, orderNumber: o.order_number });
      } else {
        byTracking.set(norm, [{ id: o.id, orderNumber: o.order_number }]);
      }
    }

    const duplicateWarnings: Record<string, string[]> = {};
    for (const o of normalizedOrders) {
      const norm = normalizeTrackingId(o.tracking_id || o.tracking_number || "");
      if (!norm) continue;
      const matches = byTracking.get(norm);
      if (matches && matches.length > 1) {
        const others = matches.filter((m) => m.id !== o.id).map((m) => m.orderNumber);
        if (others.length > 0) {
          duplicateWarnings[o.id] = others;
        }
      }
    }

    return NextResponse.json({
      orders: normalizedOrders,
      duplicateWarnings,
      trackingSchemaReady: schemaReady,
    });
  } catch (err: unknown) {
    console.error("GET /api/admin/orders error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();

    // Bulk status update branch [F10]
    if (FEATURE_FLAGS.adminOrdersBulkAndCsv && Array.isArray((body as { orderIds?: unknown })?.orderIds)) {
      const bulkParsed = adminOrderBulkUpdateSchema.safeParse(body);
      if (!bulkParsed.success) {
        return NextResponse.json(
          {
            error:
              bulkParsed.error.issues[0]?.message ||
              "Invalid bulk order update payload.",
            details: bulkParsed.error.flatten(),
          },
          { status: 400 }
        );
      }

      const { orderIds, status: requestedStatus } = bulkParsed.data;
      const adminSupabase = createAdminClient();
      const nowIso = new Date().toISOString();
      const dbStatus = requestedStatus === "shipped" ? "dispatched" : requestedStatus;
      const shipmentStatus = normalizeShipmentStatus(undefined, dbStatus, null);

      const extendedPayload: Record<string, unknown> = {
        updated_at: nowIso,
        status: dbStatus,
        shipment_status: shipmentStatus,
      };
      const legacyPayload: Record<string, unknown> = {
        updated_at: nowIso,
        status: dbStatus,
      };
      if (dbStatus === "dispatched") {
        extendedPayload.shipped_at = nowIso;
        extendedPayload.dispatched_at = nowIso;
        legacyPayload.dispatched_at = nowIso;
      } else if (dbStatus === "delivered") {
        extendedPayload.delivered_at = nowIso;
        legacyPayload.delivered_at = nowIso;
      }

      let updatedRows: Record<string, unknown>[] | null = [];
      let bulkErr: { message?: string } | null = null;

      ({ data: updatedRows, error: bulkErr } = await adminSupabase.from("orders")
        .update(extendedPayload)
        .in("id", orderIds)
        .select(`*, order_items (*)`));

      if (bulkErr && isSchemaMissingError(bulkErr)) {
        ({ data: updatedRows, error: bulkErr } = await adminSupabase.from("orders")
          .update(legacyPayload)
          .in("id", orderIds)
          .select(`*, order_items (*)`));
      }

      if (bulkErr) {
        console.error("Bulk order update failed:", bulkErr);
        return apiErrorResponse("/api/admin/orders", bulkErr, 500);
      }

      const rows = Array.isArray(updatedRows) ? updatedRows : [];
      if (rows.length > 0) {
        const eventsPayload = rows.map((r: Record<string, unknown>) => ({
          order_id: r.id,
          status: shipmentStatus,
          note: `Bulk status update (${requestedStatus}) by admin`,
          changed_by: auth.userId || null,
        }));
        const { error: evErr } = await adminSupabase.from("order_shipment_events").insert(eventsPayload);
        if (evErr && !isSchemaMissingError(evErr)) {
          console.warn("Bulk shipment events insert warning:", evErr);
        }
      }

      return NextResponse.json({
        updatedCount: rows.length,
        orders: rows,
        message: `Updated ${rows.length} order(s) to ${requestedStatus}`,
      });
    }

    const parseResult = adminOrderTrackingUpdateSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error:
            parseResult.error.issues[0]?.message ||
            "Invalid shipment tracking update payload.",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const input = parseResult.data;
    const adminSupabase = createAdminClient();

    // Load current order state so updates are partial-safe and auditable
    let { data: existingOrder, error: existingErr } = await adminSupabase.from("orders")
      .select(
        "id, order_number, status, payment_status, courier, courier_name, tracking_id, tracking_number, shipment_status, shipped_at, dispatched_at, delivered_at, customer_note_en, customer_note_ta, internal_note, admin_notes"
      )
      .eq("id", input.orderId)
      .maybeSingle();

    if (existingErr && isSchemaMissingError(existingErr)) {
      ({ data: existingOrder, error: existingErr } = await adminSupabase.from("orders")
        .select(
          "id, order_number, status, payment_status, courier, tracking_number, dispatched_at, delivered_at, customer_notes, admin_notes"
        )
        .eq("id", input.orderId)
        .maybeSingle());
    }

    if (existingErr || !existingOrder) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    const courierName =
      (
        input.courierName ||
        input.courier ||
        existingOrder.courier_name ||
        mapLegacyCourierToName(existingOrder.courier) ||
        ST_COURIER_DEFAULT_NAME
      ).trim() || ST_COURIER_DEFAULT_NAME;

    const rawTracking =
      input.trackingId !== undefined
        ? input.trackingId
        : input.trackingNumber !== undefined
          ? input.trackingNumber
          : existingOrder.tracking_id ?? existingOrder.tracking_number;
    const trackingId = normalizeTrackingId(rawTracking) || null;

    const requestedLegacyStatus =
      input.status === "shipped" ? "dispatched" : input.status;

    const shipmentStatus = input.shipmentStatus
      ? input.shipmentStatus
      : requestedLegacyStatus
        ? normalizeShipmentStatus(undefined, requestedLegacyStatus, trackingId)
        : normalizeShipmentStatus(
            existingOrder.shipment_status,
            existingOrder.status,
            trackingId
          );

    const mappedLegacyStatus =
      requestedLegacyStatus || mapShipmentStatusToDbOrderStatus(shipmentStatus);

    if (
      mappedLegacyStatus &&
      existingOrder.status &&
      !canTransitionOrderStatus(existingOrder.status, mappedLegacyStatus)
    ) {
      return NextResponse.json(
        {
          error: `Invalid order status transition from '${existingOrder.status}' to '${mappedLegacyStatus}'.`,
        },
        { status: 400 }
      );
    }

    if (
      input.paymentStatus &&
      existingOrder.payment_status &&
      !canTransitionPaymentStatus(existingOrder.payment_status, input.paymentStatus)
    ) {
      return NextResponse.json(
        {
          error: `Invalid payment status transition from '${existingOrder.payment_status}' to '${input.paymentStatus}'.`,
        },
        { status: 400 }
      );
    }

    const trackingUrl = resolveCourierTrackingUrl(courierName);

    let shippedAt: string | null | undefined = existingOrder.shipped_at ?? existingOrder.dispatched_at ?? null;
    if (input.shippedAt !== undefined) {
      if (input.shippedAt && input.shippedAt.trim()) {
        const parsedDate = new Date(input.shippedAt);
        if (!Number.isNaN(parsedDate.getTime())) {
          shippedAt = parsedDate.toISOString();
        }
      } else {
        shippedAt = null;
      }
    } else if (
      !shippedAt &&
      (shipmentStatus === "Shipped" ||
        shipmentStatus === "In Transit" ||
        shipmentStatus === "Out for Delivery" ||
        Boolean(trackingId))
    ) {
      shippedAt = nowIso;
    }

    const estimatedDeliveryDate =
      input.estimatedDeliveryDate !== undefined
        ? input.estimatedDeliveryDate?.trim() || null
        : undefined;

    const customerNoteEn =
      input.customerNoteEn !== undefined ? input.customerNoteEn?.trim() || null : undefined;
    const customerNoteTa =
      input.customerNoteTa !== undefined ? input.customerNoteTa?.trim() || null : undefined;
    const internalNote =
      input.internalNote !== undefined
        ? input.internalNote?.trim() || null
        : input.adminNotes !== undefined
          ? input.adminNotes?.trim() || null
          : undefined;

    // Inventory restoration is handled once atomically by PostgreSQL trigger trg_orders_restore_stock
    // when transitioning into 'cancelled' or 'returned'. Avoid double-restoring via direct RPC calls.

    const legacyUpdatePayload: Record<string, unknown> = {
      updated_at: nowIso,
      courier: mapCourierNameToLegacyEnum(courierName),
      tracking_number: trackingId,
      tracking_url: trackingUrl,
    };
    if (mappedLegacyStatus) legacyUpdatePayload.status = mappedLegacyStatus;
    if (input.paymentStatus) legacyUpdatePayload.payment_status = input.paymentStatus;
    if (shippedAt !== undefined) legacyUpdatePayload.dispatched_at = shippedAt;
    if (shipmentStatus === "Delivered" || mappedLegacyStatus === "delivered") {
      legacyUpdatePayload.delivered_at = existingOrder.delivered_at || nowIso;
    }
    if (internalNote !== undefined) {
      legacyUpdatePayload.admin_notes = internalNote;
    }
    if (customerNoteTa !== undefined || customerNoteEn !== undefined) {
      legacyUpdatePayload.customer_notes = customerNoteTa || customerNoteEn || null;
    }

    const extendedUpdatePayload: Record<string, unknown> = {
      ...legacyUpdatePayload,
      courier_name: courierName,
      tracking_id: trackingId,
      shipment_status: shipmentStatus,
    };
    if (shippedAt !== undefined) extendedUpdatePayload.shipped_at = shippedAt;
    if (estimatedDeliveryDate !== undefined) {
      extendedUpdatePayload.estimated_delivery_date = estimatedDeliveryDate;
    }
    if (customerNoteEn !== undefined) extendedUpdatePayload.customer_note_en = customerNoteEn;
    if (customerNoteTa !== undefined) extendedUpdatePayload.customer_note_ta = customerNoteTa;
    if (internalNote !== undefined) extendedUpdatePayload.internal_note = internalNote;

    // Non-blocking check for duplicate tracking IDs on other orders
    const warnings: Array<{ code: string; message: string; matchingOrderNumbers: string[] }> = [];
    if (trackingId) {
      const safeTrackingFilter = trackingId.replace(/[^A-Za-z0-9-]/g, "");
      const { data: initialDupCandidates, error: initialDupErr } = await adminSupabase.from("orders")
        .select("id, order_number, tracking_id, tracking_number")
        .neq("id", input.orderId)
        .or(`tracking_id.ilike.${safeTrackingFilter},tracking_number.ilike.${safeTrackingFilter}`);
      let dupCandidates: Array<Record<string, unknown>> | null = initialDupCandidates;
      let dupErr = initialDupErr;

      if (dupErr && isSchemaMissingError(dupErr)) {
        ({ data: dupCandidates, error: dupErr } = await adminSupabase.from("orders")
          .select("id, order_number, tracking_number")
          .neq("id", input.orderId)
          .ilike("tracking_number", trackingId));
      }

      if (!dupErr && Array.isArray(dupCandidates)) {
        const matches = findDuplicateTrackingOrders(
          trackingId,
          input.orderId,
          (dupCandidates as Array<{ id: string; order_number: string; tracking_id?: string | null; tracking_number?: string | null }>).map((c) => ({
            id: c.id,
            orderNumber: c.order_number,
            trackingId: c.tracking_id || c.tracking_number,
            trackingNumber: c.tracking_number,
          }))
        );
        if (matches.length > 0) {
          const orderNums = matches.map((m) => m.orderNumber);
          warnings.push({
            code: "DUPLICATE_TRACKING_ID",
            message: `Warning: Tracking ID "${trackingId}" is already linked to order(s) ${orderNums.join(", ")}.`,
            matchingOrderNumbers: orderNums,
          });
        }
      }
    }

    // Persist order update with schema fallback if migration 020 has not yet been applied
    let updatedOrder: Record<string, unknown> | null = null;
    let updateErr: { message?: string; code?: string } | null = null;

    ({ data: updatedOrder, error: updateErr } = await adminSupabase.from("orders")
      .update(extendedUpdatePayload)
      .eq("id", input.orderId)
      .select(`*, order_items (*)`)
      .single());

    if (updateErr && isSchemaMissingError(updateErr)) {
      ({ data: updatedOrder, error: updateErr } = await adminSupabase.from("orders")
        .update(legacyUpdatePayload)
        .eq("id", input.orderId)
        .select(`*, order_items (*)`)
        .single());
    }

    if (updateErr) {
      console.error("Failed to update order:", updateErr);
      return apiErrorResponse("/api/admin/orders", updateErr, 500);
    }

    // Append immutable audit trail event (order_shipment_events)
    const eventNoteParts: string[] = [];
    if (input.eventNote?.trim()) {
      eventNoteParts.push(input.eventNote.trim());
    } else {
      eventNoteParts.push(`Updated by admin (${courierName})`);
      if (trackingId) eventNoteParts.push(`Tracking: ${trackingId}`);
    }
    const eventNote = eventNoteParts.join(" · ");

    const { error: eventErr } = await adminSupabase.from("order_shipment_events").insert({
      order_id: input.orderId,
      status: shipmentStatus,
      note: eventNote,
      changed_by: auth.userId || null,
    });

    if (eventErr && !isSchemaMissingError(eventErr)) {
      console.warn("Failed to record order_shipment_events audit entry:", eventErr);
    }

    await recordOrderStatusHistory(adminSupabase, {
      orderId: input.orderId,
      fromStatus: existingOrder.status,
      toStatus: mappedLegacyStatus || existingOrder.status,
      fromPaymentStatus: existingOrder.payment_status,
      toPaymentStatus: input.paymentStatus || existingOrder.payment_status,
      actorType: "admin",
      actorId: auth.userId || null,
      note: eventNote,
    });

    if (
      (mappedLegacyStatus === "dispatched" && existingOrder.status !== "dispatched") ||
      (mappedLegacyStatus === "delivered" && existingOrder.status !== "delivered")
    ) {
      try {
        const { data: emailMeta } = await adminSupabase
          .from("orders")
          .select("user_id, guest_email, tracking_token")
          .eq("id", input.orderId)
          .maybeSingle();
        let toEmail = emailMeta?.guest_email || null;
        if (!toEmail && emailMeta?.user_id) {
          const { data: u } = await adminSupabase.auth.admin.getUserById(emailMeta.user_id);
          toEmail = u?.user?.email || null;
        }
        if (toEmail) {
          const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || "https://methagukalanjiyam.in").replace(/\/$/, "");
          const tokenQs = emailMeta?.tracking_token
            ? `?token=${encodeURIComponent(emailMeta.tracking_token)}`
            : "";
          await sendOrderLifecycleEmail({
            to: toEmail,
            orderNumber: existingOrder.order_number,
            event: mappedLegacyStatus === "delivered" ? "delivered" : "shipped",
            trackingNumber: trackingId,
            courierName,
            trackingUrl: `${siteBase}/orders/${encodeURIComponent(existingOrder.order_number)}${tokenQs}`,
          });
        }
      } catch {}
    }

    // Fetch chronological event history to return back to admin UI
    let events: Array<Record<string, unknown>> = [];
    const { data: fetchedEvents, error: fetchEventsErr } = await adminSupabase.from("order_shipment_events")
      .select("id, order_id, status, note, changed_by, created_at")
      .eq("order_id", input.orderId)
      .order("created_at", { ascending: true });

    if (!fetchEventsErr && Array.isArray(fetchedEvents)) {
      events = fetchedEvents;
    }

    return NextResponse.json({
      order: {
        ...updatedOrder,
        order_shipment_events: events,
      },
      warnings,
      message: "Order shipment tracking updated successfully",
    });
  } catch (err: unknown) {
    console.error("PATCH /api/admin/orders error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
