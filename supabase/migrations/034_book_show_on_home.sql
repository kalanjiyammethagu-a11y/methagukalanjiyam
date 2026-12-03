-- ============================================================================
-- MIGRATION 034: Book "Show on Home Page" Toggle
-- ============================================================================

ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS show_on_home BOOLEAN NOT NULL DEFAULT true;
