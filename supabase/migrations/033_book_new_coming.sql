-- ============================================================================
-- MIGRATION 033: Book "New Coming" Flag
-- ============================================================================

ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS is_new_coming BOOLEAN NOT NULL DEFAULT false;
