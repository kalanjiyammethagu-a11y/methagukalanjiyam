import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureRazorpayPayment, verifyWebhookSignature } from "@/lib/razorpay";
import { RazorpayWebhookPayload } from "@/types/razorpay";
import {
  fulfillConfirmedOrderSideEffects,
  recordOrderStatusHistory,
  type ConfirmableOrderRow,
} from "@/lib/order-fulfillment";
import { computeIndianFinancialYear, getSellerInvoiceConfig } from "@/lib/invoicing";
import { sendOrderLifecycleEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    // 1. Extract signature from X-Razorpay-Signature header
    const signature =
      req.headers.get("x-razorpay-signature") ||
      req.headers.get("X-Razorpay-Signature");

    if (!signature) {
      console.warn("Webhook rejected: Missing X-Razorpay-Signature header");
      return NextResponse.json(
        { error: "Missing webhook signature header" },
        { status: 400 }
      );
    }

    // 2. Read RAW request body as string BEFORE parsing JSON
    const rawBody = await req.text();

    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error("RAZORPAY_WEBHOOK_SECRET is not configured on server");
      return NextResponse.json(
        { error: "Webhook secret is not configured" },
        { status: 500 }
      );
    }

    const isVerified = verifyWebhookSignature(rawBody, signature, webhookSecret);
    if (!isVerified) {
      console.warn("Webhook rejected: Invalid HMAC signature");
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 }
      );
    }

    // 3. Parse JSON payload
    let payload: RazorpayWebhookPayload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
    }

    // 4. Derive unique event ID for idempotency deduplication
    const eventId =
      req.headers.get("x-razorpay-event-id") ||
      (payload as unknown as { id?: string }).id ||
      `${payload.event}_${payload.payload?.payment?.entity?.id || payload.payload?.order?.entity?.id || payload.payload?.refund?.entity?.id || "evt"}_${payload.created_at}`;

    const isPlaceholderDb =
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder");

    const adminSupabase = isPlaceholderDb ? null : createAdminClient();
    if (!adminSupabase) {
      return NextResponse.json(
        { error: "Database service unavailable for webhook processing" },
        { status: 503 }
      );
    }

    // 5. Claim unique event row BEFORE mutating orders
    let eventClaimed = false;
    const { data: existingEvent, error: checkError } = await adminSupabase
      .from("razorpay_events")
      .select("id, event_id")
      .eq("event_id", eventId)
      .maybeSingle();

    if (checkError) {
      console.error("Error querying razorpay_events table:", checkError);
      return NextResponse.json(
        { error: "Failed to verify webhook idempotency state" },
        { status: 500 }
      );
    }

    if (existingEvent) {
      return NextResponse.json(
        {
          received: true,
          duplicate: true,
          message: `Event ${eventId} has already been processed`,
        },
        { status: 200 }
      );
    }

    const { error: claimError } = await adminSupabase.from("razorpay_events").insert({
      event_id: eventId,
      event_type: payload.event,
      payload: payload as unknown as Record<string, unknown>,
      processed_at: new Date().toISOString(),
    });

    if (claimError) {
      if (claimError.code === "23505") {
        return NextResponse.json(
          {
            received: true,
            duplicate: true,
            message: `Event ${eventId} is already processed`,
          },
          { status: 200 }
        );
      }
      console.error("Failed to claim razorpay_events row:", claimError);
      return NextResponse.json(
        { error: "Failed to record webhook claim" },
        { status: 500 }
      );
    }
    eventClaimed = true;

    const releaseClaimForRetry = async () => {
      if (!eventClaimed) return;
      try {
        await adminSupabase.from("razorpay_events").delete().eq("event_id", eventId);
      } catch {
        // Ignore release error
      }
    };

    const { event, payload: data } = payload;

    const confirmOrderViaWebhook = async (params: {
      razorpayOrderId: string;
      paymentId: string;
      amountPaise: number;
      paymentMethod?: string | null;
      sourceEvent: "payment.captured" | "order.paid";
    }): Promise<NextResponse | null> => {
      const { data: order } = await adminSupabase
        .from("orders")
        .select(
          "id, order_number, user_id, status, payment_status, subtotal, shipping_fee, discount, total_amount, created_at, shipping_address, guest_phone, guest_email, order_items (*)"
        )
        .eq("razorpay_order_id", params.razorpayOrderId)
        .maybeSingle();

      if (!order) {
        await releaseClaimForRetry();
        return NextResponse.json(
          { error: "Order not found in database; awaiting retry" },
          { status: 404 }
        );
      }

      const expectedPaise = Math.round(Number(order.total_amount) * 100);
      if (!Number.isFinite(params.amountPaise) || params.amountPaise < expectedPaise) {
        await adminSupabase.from("audit_logs").insert({
          action: "webhook_payment_amount_mismatch",
          resource_type: "orders",
          resource_id: order.id,
          metadata: {
            event_id: eventId,
            payment_id: params.paymentId,
            order_id: params.razorpayOrderId,
            captured_paise: params.amountPaise,
            expected_paise: expectedPaise,
          },
        });
        return NextResponse.json(
          { error: "Captured amount is less than order total" },
          { status: 400 }
        );
      }

      if (order.status === "cancelled" || order.status === "refunded") {
        await adminSupabase.from("audit_logs").insert({
          action: "webhook_paid_on_terminal_order",
          resource_type: "orders",
          resource_id: order.id,
          metadata: {
            event_id: eventId,
            payment_id: params.paymentId,
            order_id: params.razorpayOrderId,
            order_status: order.status,
            amount: params.amountPaise,
          },
        });
        return null;
      }

      const updateFields: Record<string, unknown> = {
        payment_status: "paid",
        status: order.status === "pending" ? "confirmed" : order.status,
        razorpay_payment_id: params.paymentId,
        updated_at: new Date().toISOString(),
      };
      if (params.paymentMethod) {
        updateFields.payment_method = params.paymentMethod;
      }

      let paidUpdated: Array<{ id: string }> | null = null;
      let updateErr: { code?: string } | null = null;
      ({ data: paidUpdated, error: updateErr } = await adminSupabase
        .from("orders")
        .update(updateFields)
        .eq("id", order.id)
        .neq("payment_status", "paid")
        .neq("status", "cancelled")
        .neq("status", "refunded")
        .select("id"));

      if (updateErr && (updateErr.code === "PGRST204" || updateErr.code === "42703")) {
        delete updateFields.payment_method;
        ({ data: paidUpdated } = await adminSupabase
          .from("orders")
          .update(updateFields)
          .eq("id", order.id)
          .neq("payment_status", "paid")
          .neq("status", "cancelled")
          .neq("status", "refunded")
          .select("id"));
      }

      if (paidUpdated && paidUpdated.length > 0) {
        await adminSupabase.from("audit_logs").insert({
          action: params.sourceEvent === "order.paid" ? "webhook_order_paid" : "webhook_payment_captured",
          resource_type: "orders",
          resource_id: order.id,
          metadata: {
            event_id: eventId,
            payment_id: params.paymentId,
            order_id: params.razorpayOrderId,
            amount: params.amountPaise,
            method: params.paymentMethod,
          },
        });

        await fulfillConfirmedOrderSideEffects({
          adminSupabase,
          order: order as unknown as ConfirmableOrderRow,
          actorType: "webhook",
          paymentId: params.paymentId,
          paymentMethod: params.paymentMethod,
        });
      }
      return null;
    };

    switch (event) {
      case "payment.authorized": {
        const payment = data.payment?.entity;
        if (payment && payment.order_id) {
          const { data: order } = await adminSupabase
            .from("orders")
            .select("id, status, payment_status, total_amount")
            .eq("razorpay_order_id", payment.order_id)
            .maybeSingle();

          if (order && order.payment_status !== "paid" && order.status !== "cancelled" && order.status !== "refunded") {
            const { error: authErr } = await adminSupabase
              .from("orders")
              .update({
                payment_status: "authorized",
                razorpay_payment_id: payment.id,
                updated_at: new Date().toISOString(),
              })
              .eq("id", order.id)
              .in("payment_status", ["pending", "failed"]);

            if (!authErr) {
              await recordOrderStatusHistory(adminSupabase, {
                orderId: order.id,
                fromStatus: order.status,
                toStatus: order.status,
                fromPaymentStatus: order.payment_status,
                toPaymentStatus: "authorized",
                actorType: "webhook",
                note: `Payment ${payment.id} authorized`,
              });
            }

            // If server expects auto-capture, capture authorized payment cleanly
            if (process.env.RAZORPAY_AUTO_CAPTURE !== "false") {
              const expectedPaise = Math.round(Number(order.total_amount || 0) * 100);
              if (payment.amount >= expectedPaise) {
                await captureRazorpayPayment(payment.id, payment.amount, "INR");
              }
            }
          }
        }
        break;
      }

      case "payment.captured": {
        const payment = data.payment?.entity;
        if (payment && payment.order_id) {
          const earlyRes = await confirmOrderViaWebhook({
            razorpayOrderId: payment.order_id,
            paymentId: payment.id,
            amountPaise: payment.amount,
            paymentMethod: payment.method,
            sourceEvent: "payment.captured",
          });
          if (earlyRes) return earlyRes;
        }
        break;
      }

      case "order.paid": {
        const orderEntity = data.order?.entity;
        const paymentEntity = data.payment?.entity;
        if (orderEntity && orderEntity.id) {
          const oe = (orderEntity ?? {}) as { amount_paid?: number; amount?: number };
          const paidPaise = Number(oe.amount_paid ?? oe.amount ?? paymentEntity?.amount ?? 0);
          const paymentId = paymentEntity?.id || `order_paid_${orderEntity.id}`;
          const earlyRes = await confirmOrderViaWebhook({
            razorpayOrderId: orderEntity.id,
            paymentId,
            amountPaise: paidPaise,
            paymentMethod: paymentEntity?.method || null,
            sourceEvent: "order.paid",
          });
          if (earlyRes) return earlyRes;
        }
        break;
      }

      case "payment.failed": {
        const payment = data.payment?.entity;
        if (payment && payment.order_id) {
          // Guard: Never downgrade paid/authorized/refunded orders on out-of-order failure webhook
          const { data: updatedOrders } = await adminSupabase
            .from("orders")
            .update({
              payment_status: "failed",
              updated_at: new Date().toISOString(),
            })
            .eq("razorpay_order_id", payment.order_id)
            .in("payment_status", ["pending"])
            .select("id, status, payment_status");

          const firstFailed = updatedOrders?.[0];
          if (firstFailed) {
            await recordOrderStatusHistory(adminSupabase, {
              orderId: firstFailed.id,
              fromStatus: firstFailed.status,
              toStatus: firstFailed.status,
              fromPaymentStatus: "pending",
              toPaymentStatus: "failed",
              actorType: "webhook",
              note: payment.error_description || "Payment attempt failed",
            });
            await adminSupabase.from("audit_logs").insert({
              action: "webhook_payment_failed",
              resource_type: "orders",
              resource_id: payment.order_id,
              metadata: {
                event_id: eventId,
                payment_id: payment.id,
                error_code: payment.error_code,
                error_description: payment.error_description,
              },
            });
          }
        }
        break;
      }

      case "refund.created":
      case "refund.processed": {
        const refund = data.refund?.entity;
        const payment = data.payment?.entity;
        const paymentId = refund?.payment_id || payment?.id;

        if (paymentId) {
          const { data: order } = await adminSupabase
            .from("orders")
            .select("id, order_number, user_id, guest_email, created_at, total_amount, payment_status, status, invoice_number, credit_note_number")
            .eq("razorpay_payment_id", paymentId)
            .maybeSingle();

          if (order) {
            const refundAmountPaise = refund?.amount || 0;
            const orderTotalPaise = Math.round(Number(order.total_amount) * 100);
            const isFullRefund = refundAmountPaise >= orderTotalPaise;
            const newPayStatus = isFullRefund ? "refunded" : "partially_refunded";
            const newRefundStatus = event === "refund.processed" ? "processed" : "initiated";

            let creditNoteNumber = order.credit_note_number || null;
            if (!creditNoteNumber && event === "refund.processed") {
              try {
                const cfg = getSellerInvoiceConfig();
                const fy = computeIndianFinancialYear(new Date());
                const { data: cn } = await adminSupabase.rpc("next_invoice_number", {
                  p_prefix: cfg.creditNotePrefix,
                  p_fy: fy,
                });
                if (typeof cn === "string" && cn) creditNoteNumber = cn;
              } catch {
                // Non-blocking
              }
            }

            const refundUpdate: Record<string, unknown> = {
              payment_status: newPayStatus,
              refund_status: newRefundStatus,
              refunded_amount_paise: refundAmountPaise,
              razorpay_refund_id: refund?.id || null,
              updated_at: new Date().toISOString(),
            };
            if (isFullRefund && order.status !== "cancelled") {
              refundUpdate.status = "refunded";
            }
            if (event === "refund.processed") {
              refundUpdate.refunded_at = new Date().toISOString();
              if (creditNoteNumber) refundUpdate.credit_note_number = creditNoteNumber;
            }

            const { error: refUpdErr } = await adminSupabase
              .from("orders")
              .update(refundUpdate)
              .eq("id", order.id);

            if (refUpdErr && (refUpdErr.code === "PGRST204" || refUpdErr.code === "42703")) {
              await adminSupabase
                .from("orders")
                .update({
                  payment_status: newPayStatus,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", order.id);
            }

            if (refund?.id) {
              try {
                await adminSupabase
                  .from("order_refunds")
                  .update({
                    status: newRefundStatus,
                    credit_note_number: creditNoteNumber,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("razorpay_refund_id", refund.id);
              } catch { }
            }

            await recordOrderStatusHistory(adminSupabase, {
              orderId: order.id,
              fromStatus: order.status,
              toStatus: isFullRefund ? "refunded" : order.status,
              fromPaymentStatus: order.payment_status,
              toPaymentStatus: newPayStatus,
              actorType: "webhook",
              note: `Refund ${refund?.id || ""} ${newRefundStatus}`,
            });

            await adminSupabase.from("audit_logs").insert({
              action: `webhook_${event.replace(".", "_")}`,
              resource_type: "orders",
              resource_id: order.id,
              metadata: {
                event_id: eventId,
                refund_id: refund?.id,
                refund_amount_paise: refundAmountPaise,
                order_total_paise: orderTotalPaise,
                is_full_refund: isFullRefund,
                credit_note_number: creditNoteNumber,
              },
            });

            if (event === "refund.processed") {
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
              } catch { }
            }
          }
        }
        break;
      }

      case "refund.failed": {
        const refund = data.refund?.entity;
        const paymentId = refund?.payment_id || data.payment?.entity?.id;
        if (paymentId) {
          const { data: order } = await adminSupabase
            .from("orders")
            .select("id, status, payment_status")
            .eq("razorpay_payment_id", paymentId)
            .maybeSingle();

          if (order) {
            try {
              await adminSupabase
                .from("orders")
                .update({
                  refund_status: "failed",
                  updated_at: new Date().toISOString(),
                })
                .eq("id", order.id);
              if (refund?.id) {
                await adminSupabase
                  .from("order_refunds")
                  .update({ status: "failed", updated_at: new Date().toISOString() })
                  .eq("razorpay_refund_id", refund.id);
              }
            } catch { }

            await adminSupabase.from("audit_logs").insert({
              action: "webhook_refund_failed",
              resource_type: "orders",
              resource_id: order.id,
              metadata: {
                event_id: eventId,
                refund_id: refund?.id,
                payment_id: paymentId,
              },
            });
          }
        }
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true, event, eventId }, { status: 200 });
  } catch (error: unknown) {
    console.error("API /api/webhooks/razorpay exception:", error);
    return NextResponse.json({ error: "Webhook processing error" }, { status: 500 });
  }
}
