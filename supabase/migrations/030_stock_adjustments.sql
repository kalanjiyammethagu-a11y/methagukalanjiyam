-- ============================================================================
-- MIGRATION 030: Append-only Admin Stock Adjustments Audit Log [F11]
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.stock_adjustments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id        UUID NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  delta          INT NOT NULL,
  previous_stock INT NOT NULL,
  new_stock      INT NOT NULL,
  reason         TEXT NOT NULL DEFAULT 'Admin adjustment',
  adjusted_by    UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_adjustments_book_created
  ON public.stock_adjustments (book_id, created_at DESC);

ALTER TABLE public.stock_adjustments ENABLE ROW LEVEL SECURITY;
