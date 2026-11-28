-- ============================================================================
-- MIGRATION 029: Unguessable Customer Order Tracking Token [F06]
-- Additive only: preserves existing create_order_atomic signature & money logic.
-- ============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS tracking_token TEXT;

UPDATE public.orders
  SET tracking_token = replace(gen_random_uuid()::text, '-', '')
  WHERE tracking_token IS NULL;

ALTER TABLE public.orders
  ALTER COLUMN tracking_token SET DEFAULT replace(gen_random_uuid()::text, '-', '');

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_tracking_token
  ON public.orders (tracking_token)
  WHERE tracking_token IS NOT NULL;
