-- Migration 036: Add composite indexes for hot storefront queries and drop redundant duplicate indexes

CREATE INDEX IF NOT EXISTS idx_books_published_order
  ON public.books (status, is_featured DESC, sort_order ASC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_blog_posts_status_created
  ON public.blog_posts (status, created_at DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_supporters_published_active
  ON public.supporters (status, is_active, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_videos_published_active
  ON public.videos (status, is_active, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_categories_active_sort
  ON public.categories (is_active, sort_order ASC);

-- Drop redundant duplicate indexes already covered by unique/primary or identical indexes
DROP INDEX IF EXISTS public.idx_order_items_order;
DROP INDEX IF EXISTS public.idx_books_slug;
