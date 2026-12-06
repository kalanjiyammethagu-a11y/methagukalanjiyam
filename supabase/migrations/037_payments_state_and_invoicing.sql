-- ============================================================================
-- MIGRATION 037: Payment State Machine, Status History, Refunds & Invoicing
-- Review carefully before executing on STAGING, then PRODUCTION.
-- ============================================================================

-- 1. Extend enums cleanly (additive)
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'packed';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'out_for_delivery';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'return_requested';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'refunded';

ALTER TYPE public.payment_status ADD VALUE IF NOT EXISTS 'authorized';
ALTER TYPE public.payment_status ADD VALUE IF NOT EXISTS 'partially_refunded';

-- 2. Extend public.orders for invoicing, payment metadata, refunds, & email dedup
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS confirmation_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_status TEXT NOT NULL DEFAULT 'none'
    CHECK (refund_status IN ('none', 'initiated', 'processed', 'failed')),
  ADD COLUMN IF NOT EXISTS refunded_amount_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS razorpay_refund_id TEXT,
  ADD COLUMN IF NOT EXISTS refund_reason TEXT,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS invoice_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS credit_note_number TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_invoice_number_unique
  ON public.orders (invoice_number)
  WHERE invoice_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_credit_note_number_unique
  ON public.orders (credit_note_number)
  WHERE credit_note_number IS NOT NULL;

-- 3. Order Status History Audit Log
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  from_payment_status TEXT,
  to_payment_status   TEXT,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('customer', 'admin', 'webhook', 'cron', 'system')),
  actor_id    UUID,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_status_history_order_created
  ON public.order_status_history (order_id, created_at DESC);

ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "order_status_history_owner_read" ON public.order_status_history;
CREATE POLICY "order_status_history_owner_read"
  ON public.order_status_history
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND o.user_id = auth.uid()
    )
  );

-- 4. Refunds Ledger Table (idempotent per key)
CREATE TABLE IF NOT EXISTS public.order_refunds (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  razorpay_payment_id TEXT NOT NULL,
  razorpay_refund_id  TEXT,
  idempotency_key     TEXT NOT NULL UNIQUE,
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  status              TEXT NOT NULL CHECK (status IN ('initiated', 'processed', 'failed')),
  reason              TEXT,
  credit_note_number  TEXT,
  initiated_by        UUID,
  actor_type          TEXT NOT NULL CHECK (actor_type IN ('customer', 'admin', 'webhook')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_refunds_order_id
  ON public.order_refunds (order_id, created_at DESC);

ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;

-- 5. DB-Safe Gap-Free Sequential Invoice / Credit Note Counter per FY
CREATE TABLE IF NOT EXISTS public.invoice_sequences (
  series_key  TEXT NOT NULL,
  fy          TEXT NOT NULL,
  last_seq    INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (series_key, fy)
);

ALTER TABLE public.invoice_sequences ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_invoice_number(
  p_prefix TEXT,
  p_fy TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_next_seq INTEGER;
BEGIN
  INSERT INTO public.invoice_sequences (series_key, fy, last_seq, updated_at)
  VALUES (p_prefix, p_fy, 1, now())
  ON CONFLICT (series_key, fy)
  DO UPDATE SET
    last_seq = public.invoice_sequences.last_seq + 1,
    updated_at = now()
  RETURNING last_seq INTO v_next_seq;

  RETURN p_prefix || '/' || p_fy || '/' || lpad(v_next_seq::TEXT, 5, '0');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.next_invoice_number(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_invoice_number(TEXT, TEXT) TO service_role;

-- 6. Guard cancel_stale_pending_orders so it NEVER cancels orders with paid/authorized/refunded payment_status
CREATE OR REPLACE FUNCTION public.cancel_stale_pending_orders(p_older_than_minutes INT DEFAULT 30)
RETURNS INT AS $$
DECLARE
  v_cancelled_count INT := 0;
  v_order RECORD;
BEGIN
  FOR v_order IN
    SELECT id, order_number
    FROM public.orders
    WHERE status = 'pending'
      AND payment_status NOT IN ('paid', 'authorized', 'refunded', 'partially_refunded')
      AND created_at < (now() - (p_older_than_minutes || ' minutes')::interval)
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET status = 'cancelled',
        admin_notes = coalesce(admin_notes, '') || ' [தானியங்கி ரத்து: கட்டண நேரம் முடிந்தது]',
        updated_at = now()
    WHERE id = v_order.id;

    INSERT INTO public.order_status_history (order_id, from_status, to_status, actor_type, note)
    VALUES (v_order.id, 'pending', 'cancelled', 'cron', 'Auto-cancelled stale unpaid order');

    v_cancelled_count := v_cancelled_count + 1;
  END LOOP;

  RETURN v_cancelled_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.cancel_stale_pending_orders(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_stale_pending_orders(INT) TO service_role;
