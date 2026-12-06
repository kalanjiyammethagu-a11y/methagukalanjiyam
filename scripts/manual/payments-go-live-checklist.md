# Razorpay & Invoicing Go-Live Checklist

## 1. Apply Database Migration on STAGING First
- Review and run `supabase/migrations/037_payments_state_and_invoicing.sql` in your Staging Supabase SQL Editor.
- Verify `next_invoice_number('MK', '2026-27')` returns `MK/2026-27/00001`.
- Verify `cancel_stale_pending_orders(30)` never cancels orders with `payment_status = 'paid'`.
- Apply migration `037` to Production during low traffic.

## 2. Configure Razorpay TEST Mode End-to-End (Staging / Local)
- Put `rzp_test_*` keys in your local/staging `.env.local` (`NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`).
- Configure Razorpay Test Webhook pointing to staging `/api/webhooks/razorpay` with all 7 events (`payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`).
- **Capture Mode:** Verify Razorpay Dashboard -> Settings -> Payment Capture is set to **Automatic**.
- Run test orders using Razorpay Test UPI (`success@razorpay`, `failure@razorpay`) and Test Card (`4111111111111111`):
  1. Complete normal checkout -> verify order confirmation page, email delivery, and PDF invoice download (Tamil glyphs intact).
  2. Dismiss/fail payment -> click **Retry Payment** on `/orders/<orderNumber>` and complete payment -> confirm same order becomes `confirmed`/`paid` with zero duplicates.
  3. Trigger `Cancel Order` before dispatch -> confirm Razorpay Test refund created & credit note generated.
  4. Verify Webhook Delivery Logs in Razorpay Dashboard show HTTP `200`.

## 3. Configure Email Sender & Invoice Seller Env Vars
- Set verified `RESEND_FROM_EMAIL` domain in production (`noreply@methagukalanjiyam.in` etc.).
- Set `SELLER_LEGAL_NAME`, `SELLER_ADDRESS`, `SELLER_STATE`, `SELLER_GSTIN` (if registered), `SELLER_PAN`, and `INVOICE_TAX_MODE` (after confirming with your CA).

## 4. Switch to LIVE Mode & Run ₹10 Verification
- Set Live keys (`rzp_live_*`) + Live `RAZORPAY_WEBHOOK_SECRET` in production environment variables (Vercel / Cloudflare) — never commit secrets to Git.
- Redeploy production.
- Place 1 real low-value test order, pay ₹10 via UPI, verify:
  - Confirmation email received once with invoice link
  - PDF invoice downloads cleanly with sequential FY number
  - Razorpay Webhook Dashboard shows `200` delivery
- Issue full refund from `/admin/orders` ("Issue Full Razorpay Refund") and verify `refund.processed` webhook + Razorpay settlement report.
