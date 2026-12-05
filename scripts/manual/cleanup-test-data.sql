-- Manual cleanup script for remote Supabase database (DEF-009)
-- Review the SELECT results first, then COMMIT (or ROLLBACK to abort).
-- Do NOT run automatically against production without verification.

BEGIN;

-- 1. Inspect target junk/test records
SELECT id, slug, name_en, name_ta, is_active
FROM public.categories
WHERE LOWER(slug) = 'cv' OR LOWER(name_en) = 'cv';

SELECT id, slug, title, title_ta, author, status
FROM public.books
WHERE slug = 't' OR title = 'சோதனை';

-- 2. Unpublish / soft-disable or delete test records
UPDATE public.categories
SET is_active = false
WHERE LOWER(slug) = 'cv' OR LOWER(name_en) = 'cv';

UPDATE public.books
SET status = 'draft'
WHERE slug = 't' OR title = 'சோதனை';

-- If you prefer hard deletion instead of unpublishing, uncomment below:
-- DELETE FROM public.books WHERE slug = 't' OR title = 'சோதனை';
-- DELETE FROM public.categories WHERE LOWER(slug) = 'cv' OR LOWER(name_en) = 'cv';

COMMIT;
