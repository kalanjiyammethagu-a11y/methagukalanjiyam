# Payments, Order Lifecycle & Invoicing Architecture

## End-to-End Flow

```
Cart -> POST /api/orders/create (Zod + Auth + Rate Limit + DB Prices/Stock Lock -> Razorpay Order)
     -> Razorpay Checkout Modal (UPI / Cards / Netbanking)
     -> POST /api/orders/verify (HMAC-SHA256 + Owner Check + Razorpay Amount Check + Rate Limit)
        AND / OR
     -> POST /api/webhooks/razorpay (Raw Body HMAC-SHA256 + razorpay_events Idempotency Lock)
     -> fulfillConfirmedOrderSideEffects():
        - State history (order_status_history)
        - Immutable sequential Invoice Snapshot & Number (MK/FY/00001)
        - ERPNext sync queue (non-blocking)
        - Idempotent Bilingual Email (confirmation_email_sent_at guard) + PDF Invoice link
     -> Post-Order /orders/[orderNumber]:
        - Live ST Courier / India Post tracking + status timeline
        - Download PDF Invoice (GET /api/orders/[orderNumber]/invoice)
        - Retry Payment on failed/pending (POST /api/orders/[orderNumber]/retry)
        - Cancel & Refund before dispatch (POST /api/orders/[orderNumber]/cancel)
```

## Status Lifecycle Tables

### Order Status (`order_status`)
- `pending` -> `confirmed` | `cancelled`
- `confirmed` -> `packed` | `dispatched` | `cancelled` | `refunded`
- `packed` -> `dispatched` | `cancelled` | `refunded`
- `dispatched` -> `in_transit` | `out_for_delivery` | `delivered` | `returned`
- `in_transit` -> `out_for_delivery` | `delivered` | `returned`
- `out_for_delivery` -> `delivered` | `returned`
- `delivered` -> `return_requested` | `returned` | `refunded`
- `cancelled` -> `refunded` (terminal for fulfillment)
- `return_requested` -> `returned` | `refunded`
- `returned` -> `refunded`
- `refunded` -> terminal

### Payment Status (`payment_status`)
- `pending` -> `authorized` | `paid` | `failed`
- `authorized` -> `paid` | `failed` | `refunded`
- `paid` -> `partially_refunded` | `refunded`
- `failed` -> `pending` (on retry) | `authorized` | `paid`
- `partially_refunded` -> `refunded`
- `refunded` -> terminal

## Environment Variables

- `NEXT_PUBLIC_RAZORPAY_KEY_ID` & `RAZORPAY_KEY_ID`: Razorpay Key ID (must match mode: both `rzp_test_*` or both `rzp_live_*`).
- `RAZORPAY_KEY_SECRET`: Server-only secret for Razorpay Orders/Payments/Refunds & signature verification.
- `RAZORPAY_WEBHOOK_SECRET`: Separate webhook signing secret from Razorpay Dashboard.
- `RAZORPAY_AUTO_CAPTURE`: `"true"` (default) auto-captures authorized payments in webhook if auto-capture didn't fire.
- `SELLER_LEGAL_NAME`, `SELLER_ADDRESS`, `SELLER_STATE`, `SELLER_GSTIN`, `SELLER_PAN`: Seller details shown on invoice PDFs.
- `INVOICE_PREFIX` (default `"MK"`), `INVOICE_TAX_MODE` (`"bill_of_supply"` | `"tax_invoice"` — **CONFIRM WITH CA**), `INVOICE_BOOK_TAX_RATE`, `INVOICE_BOOK_HSN` (default `"4901"`).

## Razorpay Dashboard Webhook Configuration

- **Webhook URL:** `https://<your-domain>/api/webhooks/razorpay`
- **Secret:** Set identical value in `RAZORPAY_WEBHOOK_SECRET`.
- **Events to enable:**
  - `payment.authorized`
  - `payment.captured`
  - `payment.failed`
  - `order.paid`
  - `refund.created`
  - `refund.processed`
  - `refund.failed`

## Reconciliation Procedure
1. Check `audit_logs` for `webhook_payment_amount_mismatch`, `webhook_paid_on_terminal_order`, or `webhook_refund_failed`.
2. Query `orders` where `payment_status = 'authorized'` older than 1 hour and verify/capture in Razorpay Dashboard.
3. Compare Razorpay Settlements report against `orders.razorpay_payment_id` and `order_refunds`.
4. Ensure `/api/cron/cleanup-orders` is scheduled (every 15–30 minutes); it strictly skips `payment_status IN ('paid', 'authorized', 'refunded', 'partially_refunded')`.
