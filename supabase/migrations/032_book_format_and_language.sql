-- ============================================================================
-- MIGRATION 032: Book Format & Language Metadata Columns
-- ============================================================================

ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS format TEXT DEFAULT 'Paper Back',
  ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'தமிழ்';
