-- Manual Performance Indexes for Staging / Production Verification
-- DO NOT run automatically against production. Test on a STAGING database first.
-- Note: CREATE INDEX CONCURRENTLY cannot run inside a BEGIN/COMMIT transaction block.

-- 1. Justified by src/app/api/orders/my-orders/route.ts:83-85
--    Query: .from("orders").select(...).eq("user_id", user.id).order("created_at", { ascending: false }).limit(100)
--    Existing migration 001_initial_schema.sql:174 only indexes (user_id) without created_at DESC.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_user_created_desc
  ON public.orders (user_id, created_at DESC);

-- 2. Justified by src/app/api/addresses/route.ts:28-32
--    Query: .from("addresses").select("*").eq("user_id", user.id).order("is_default", { ascending: false }).order("created_at", { ascending: false })
--    Existing migration 001_initial_schema.sql:139 only indexes (user_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_addresses_user_default_created
  ON public.addresses (user_id, is_default DESC, created_at DESC);

-- 3. Justified by src/lib/public-cache.ts (getCachedBooks) and src/app/books/page.tsx:52-56
--    Query: .from("books").select(...).eq("status", "published").order("sort_order", { ascending: true }).order("created_at", { ascending: false })
--    Existing migration 036_performance_indexes.sql:3 includes is_featured DESC before sort_order, which does not match queries without is_featured.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_books_published_sort_created
  ON public.books (status, sort_order ASC, created_at DESC)
  WHERE status = 'published';

-- ============================================================================
-- EXPLAIN (ANALYZE, BUFFERS) — Run BEFORE and AFTER on STAGING
-- ============================================================================
-- EXPLAIN (ANALYZE, BUFFERS)
-- SELECT id, order_number, total_amount, status, created_at
-- FROM public.orders
-- WHERE user_id = '<test-user-uuid>'
-- ORDER BY created_at DESC
-- LIMIT 100;

-- EXPLAIN (ANALYZE, BUFFERS)
-- SELECT *
-- FROM public.addresses
-- WHERE user_id = '<test-user-uuid>'
-- ORDER BY is_default DESC, created_at DESC;

-- EXPLAIN (ANALYZE, BUFFERS)
-- SELECT id, slug, title, price, sort_order, created_at
-- FROM public.books
-- WHERE status = 'published'
-- ORDER BY sort_order ASC, created_at DESC
-- LIMIT 50;

-- ============================================================================
-- ROLLBACK (if needed)
-- ============================================================================
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_orders_user_created_desc;
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_addresses_user_default_created;
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_books_published_sort_created;
