-- ============================================================================
-- MIGRATION 028: Audit Remediation (Atomic Order Stock Locking & Catalog Guards)
-- Fixes:
-- 1. Seeded book UUIDs (e.g. b0000000-0000-0000-0000-000000000001) previously
--    failed strict RFC4122 [1-5]/[89ab] regex and bypassed stock decrement.
-- 2. Missing/draft/inactive books never silently skip stock locking or insert
--    NULL book_id into order_items.
-- 3. Duplicate line items referencing the same book by UUID and slug are
--    aggregated by canonical book_id prior to deterministic row locking.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_order_number        TEXT,
  p_user_id             UUID,
  p_is_guest_checkout   BOOLEAN,
  p_guest_phone         TEXT,
  p_guest_email         TEXT,
  p_subtotal            NUMERIC,
  p_shipping_fee        NUMERIC,
  p_discount            NUMERIC,
  p_total_amount        NUMERIC,
  p_currency            TEXT,
  p_razorpay_order_id   TEXT,
  p_shipping_address    JSONB,
  p_customer_notes      TEXT,
  p_items               JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id      UUID;
  v_item          JSONB;
  v_agg           RECORD;
  v_raw_id        TEXT;
  v_book_id       UUID;
  v_quantity      INT;
  v_price         NUMERIC;
  v_title         TEXT;
  v_cover_url     TEXT;
  v_line_total    NUMERIC;
  v_current_stock INT;
  v_book_title    TEXT;
  v_book_status   TEXT;
  v_book_active   BOOLEAN;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order items cannot be empty';
  END IF;

  -- Step 1: Aggregate cumulative quantities per canonical book_id and lock in
  -- deterministic ASC order to prevent deadlocks and duplicate-line stock bypass.
  CREATE TEMP TABLE IF NOT EXISTS _order_items_resolved (
    book_id    UUID NOT NULL,
    quantity   INT NOT NULL,
    title      TEXT,
    price      NUMERIC NOT NULL,
    line_total NUMERIC NOT NULL,
    cover_url  TEXT
  ) ON COMMIT DROP;
  TRUNCATE TABLE _order_items_resolved;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_raw_id := trim(COALESCE(v_item->>'book_id', ''));
    v_quantity := (v_item->>'quantity')::INT;
    v_book_id := NULL;

    IF v_quantity IS NULL OR v_quantity <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than zero';
    END IF;

    -- Match any 8-4-4-4-12 UUID (including seeded b0000000-... rows) or resolve by slug
    IF v_raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT id INTO v_book_id FROM public.books WHERE id = v_raw_id::UUID LIMIT 1;
    ELSE
      SELECT id INTO v_book_id FROM public.books WHERE slug = v_raw_id LIMIT 1;
    END IF;

    IF v_book_id IS NULL THEN
      RAISE EXCEPTION 'Book "%" could not be found in catalog', v_raw_id;
    END IF;

    INSERT INTO _order_items_resolved (book_id, quantity, title, price, line_total, cover_url)
    VALUES (
      v_book_id,
      v_quantity,
      v_item->>'title',
      (v_item->>'price')::NUMERIC,
      (v_item->>'line_total')::NUMERIC,
      v_item->>'cover_url'
    );
  END LOOP;

  FOR v_agg IN
    SELECT book_id, SUM(quantity)::INT AS total_quantity
    FROM _order_items_resolved
    GROUP BY book_id
    ORDER BY book_id ASC
  LOOP
    SELECT stock, title, status, is_active
    INTO v_current_stock, v_book_title, v_book_status, v_book_active
    FROM public.books
    WHERE id = v_agg.book_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Book "%" no longer exists', v_agg.book_id;
    END IF;

    IF COALESCE(v_book_status, 'published') <> 'published' OR COALESCE(v_book_active, true) = false THEN
      RAISE EXCEPTION 'Book "%" is currently unavailable for purchase', COALESCE(v_book_title, v_agg.book_id::TEXT);
    END IF;

    IF v_current_stock < v_agg.total_quantity THEN
      RAISE EXCEPTION 'Insufficient stock for book "%": requested %, available %',
        COALESCE(v_book_title, v_agg.book_id::TEXT), v_agg.total_quantity, v_current_stock;
    END IF;

    UPDATE public.books
    SET stock = stock - v_agg.total_quantity,
        updated_at = now()
    WHERE id = v_agg.book_id;
  END LOOP;

  -- Step 2: Insert parent Order row
  INSERT INTO public.orders (
    order_number,
    user_id,
    is_guest_checkout,
    guest_phone,
    guest_email,
    subtotal,
    shipping_fee,
    discount,
    total_amount,
    currency,
    status,
    payment_status,
    razorpay_order_id,
    shipping_address,
    customer_notes,
    created_at,
    updated_at
  ) VALUES (
    p_order_number,
    p_user_id,
    p_is_guest_checkout,
    p_guest_phone,
    p_guest_email,
    p_subtotal,
    p_shipping_fee,
    p_discount,
    p_total_amount,
    COALESCE(p_currency, 'INR'),
    'pending',
    'pending',
    p_razorpay_order_id,
    p_shipping_address,
    p_customer_notes,
    now(),
    now()
  )
  RETURNING id INTO v_order_id;

  -- Step 3: Insert line items with guaranteed canonical book_id
  FOR v_agg IN
    SELECT
      book_id,
      MAX(title) AS title,
      MAX(price) AS price,
      SUM(quantity)::INT AS quantity,
      SUM(line_total) AS line_total,
      MAX(cover_url) AS cover_url
    FROM _order_items_resolved
    GROUP BY book_id
    ORDER BY book_id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id,
      book_id,
      title,
      price,
      quantity,
      line_total,
      cover_url
    ) VALUES (
      v_order_id,
      v_agg.book_id,
      v_agg.title,
      v_agg.price,
      v_agg.quantity,
      v_agg.line_total,
      v_agg.cover_url
    );
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', p_order_number
  );
END;
$$;
