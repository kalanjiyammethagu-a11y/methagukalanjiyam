-- Migration 035: Harden PostgreSQL function search_path and revoke public RPC execute on internal SECURITY DEFINER functions

REVOKE EXECUTE ON FUNCTION public.refresh_monthly_analytics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_monthly_analytics() TO service_role;

ALTER FUNCTION public.contains_tamil(txt text) SET search_path = public, pg_temp;
ALTER FUNCTION public.create_order_atomic(
  p_order_number text,
  p_user_id uuid,
  p_is_guest_checkout boolean,
  p_guest_phone text,
  p_guest_email text,
  p_subtotal numeric,
  p_shipping_fee numeric,
  p_discount numeric,
  p_total_amount numeric,
  p_currency text,
  p_razorpay_order_id text,
  p_shipping_address jsonb,
  p_customer_notes text,
  p_items jsonb
) SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_order_number() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_tracking_url() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_related_blogs(current_blog_id uuid, post_keywords text[], limit_count integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.immutable_array_to_string(arr text[], sep text) SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_order_shipment_event_update() SET search_path = public, pg_temp;
ALTER FUNCTION public.refresh_monthly_analytics() SET search_path = public, pg_temp;
ALTER FUNCTION public.reserve_stock_for_checkout(order_book_items jsonb, hold_duration_minutes integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.search_blogs(search_query text, filter_keyword text, filter_post_type text, page_size integer, page_offset integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.search_books(search_query text, category_slug text, min_price numeric, max_price numeric, in_stock_only boolean, sort_by text, page_size integer, page_offset integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.update_category_count() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_updated_at() SET search_path = public, pg_temp;
