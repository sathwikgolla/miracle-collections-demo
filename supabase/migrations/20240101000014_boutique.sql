-- ============================================================================
-- BOUTIQUE STOREFRONT
-- ============================================================================
-- Boutique is a members-only collection that reuses the existing products,
-- variants, cart, payment-verification and order tables. No new product, cart,
-- order or payment table is introduced.
--
-- Regular products keep storefront = 'regular' (the column default), so every
-- existing product, query and checkout keeps its current behaviour. The shared
-- pricing function is reproduced below with Boutique-only checks added; its
-- regular-product branch is byte-for-byte the same logic as before.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Storefront discriminator
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS storefront text NOT NULL DEFAULT 'regular'
  CHECK (storefront IN ('regular', 'boutique'));

-- Public catalog queries filter on this pair; keep that lookup cheap.
CREATE INDEX IF NOT EXISTS idx_products_storefront_status
  ON public.products (storefront, status);

-- ----------------------------------------------------------------------------
-- 2. Who counts as a Boutique member?
-- ----------------------------------------------------------------------------
-- A real signed-in account. Supabase anonymous sign-ins also have a uid, so
-- they are explicitly excluded.
CREATE OR REPLACE FUNCTION public.is_boutique_member()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND NOT COALESCE(
      (NULLIF(current_setting('request.jwt.claims', true), '')
        ::jsonb ->> 'is_anonymous')::boolean,
      false
    );
$$;

GRANT EXECUTE ON FUNCTION public.is_boutique_member() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Members-only data access (RLS)
-- ----------------------------------------------------------------------------
-- Guests may still read every live regular product exactly as before. Boutique
-- rows (and their variants) are only visible with a member session, so a direct
-- REST request with the anon key cannot read the Boutique catalog.
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view live products" ON public.products;
CREATE POLICY "Public can view live products" ON public.products
  FOR SELECT
  USING (
    status = 'live'
    AND (
      storefront = 'regular'
      OR public.is_boutique_member()
    )
  );

-- The original variants policy only checked the parent's live status. Restate
-- the storefront rule here as well so variant rows can never leak a Boutique
-- product that the products policy is hiding.
DROP POLICY IF EXISTS "Public can view product variants" ON public.product_variants;
CREATE POLICY "Public can view product variants" ON public.product_variants
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.id = product_variants.product_id
        AND p.status = 'live'
        AND (
          p.storefront = 'regular'
          OR public.is_boutique_member()
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 4. pv_quote — authoritative pricing / stock / totals
-- ----------------------------------------------------------------------------
-- This is the same function used by submit_payment_verification and by
-- approve_payment_verification. The regular-product path is unchanged. The
-- Boutique path additionally requires:
--   * a member session (a Boutique product is treated as product_not_found
--     for a guest, exactly as RLS hides it);
--   * an exact colour/size selection (no "pick any variant" for Boutique);
--   * a price that matches the one the shopper acknowledged, when supplied;
--   * cumulative stock checks across repeated lines of the same SKU.
CREATE OR REPLACE FUNCTION public.pv_quote(p_items jsonb, p_coupon text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item            jsonb;
  v_lines           jsonb := '[]'::jsonb;
  v_product_id      text;
  v_qty             bigint;
  v_color           text;
  v_size            text;
  v_price           numeric(12,2);
  v_mrp             numeric(12,2);
  v_stock           integer;
  v_status          text;
  v_storefront      text;
  v_colors          text[];
  v_sizes           text[];
  v_seen            jsonb := '{}'::jsonb;
  v_stock_key       text;
  v_name            text;
  v_image           text;
  v_sku             text;
  v_variant_label   text;
  v_variant         record;
  v_subtotal        numeric(12,2) := 0;
  v_mrp_total       numeric(12,2) := 0;
  v_discount        numeric(12,2) := 0;
  v_shipping_fee    numeric(12,2) := 0;
  v_coupon_discount numeric(12,2) := 0;
  v_total           numeric(12,2) := 0;
  v_coupon          record;

  -- Same storefront rule as create_order (FREE_DELIVERY_THRESHOLD / DELIVERY_CHARGE).
  c_free_shipping_threshold constant numeric(12,2) := 499;
  c_standard_shipping_fee  constant numeric(12,2) := 50;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'empty_cart';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := v_item->>'product_id';
    v_qty := COALESCE((v_item->>'quantity')::bigint, 0);
    v_color := NULLIF(trim(COALESCE(v_item->>'color', '')), '');
    v_size := NULLIF(trim(COALESCE(v_item->>'size', '')), '');

    IF v_product_id IS NULL OR v_qty <= 0 OR v_qty > 1000 THEN
      RAISE EXCEPTION 'invalid_item';
    END IF;

    SELECT name, price, mrp, stock, status, images[1], storefront,
           COALESCE(colors, '{}'::text[]), COALESCE(sizes, '{}'::text[])
      INTO v_name, v_price, v_mrp, v_stock, v_status, v_image, v_storefront,
           v_colors, v_sizes
    FROM products
    WHERE id = v_product_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'product_not_found';
    END IF;

    -- A Boutique item is invisible to a guest, just as RLS hides it.
    IF v_storefront = 'boutique' AND NOT public.is_boutique_member() THEN
      RAISE EXCEPTION 'product_not_found';
    END IF;

    IF v_status IS DISTINCT FROM 'live' THEN
      RAISE EXCEPTION 'product_unavailable';
    END IF;

    v_sku := NULL;
    v_variant_label := COALESCE(v_color, '') || ' / ' || COALESCE(v_size, '');

    IF EXISTS (SELECT 1 FROM product_variants WHERE product_id = v_product_id) THEN
      SELECT sku, price_override, stock
        INTO v_variant
      FROM product_variants
      WHERE product_id = v_product_id
        AND CASE WHEN v_storefront = 'boutique' THEN
          (NULLIF(trim(size), '') IS NOT DISTINCT FROM v_size) AND
          (NULLIF(trim(color), '') IS NOT DISTINCT FROM v_color)
        ELSE
          (v_size IS NULL OR size = v_size) AND
          (v_color IS NULL OR color = v_color)
        END
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'invalid_variant';
      END IF;

      v_sku := v_variant.sku;
      IF v_variant.stock IS NOT NULL THEN
        v_stock := v_variant.stock;
      END IF;
      IF v_variant.price_override IS NOT NULL THEN
        v_price := v_variant.price_override;
      END IF;
    ELSIF v_storefront = 'boutique' THEN
      -- Variant-less Boutique pieces still validate the options they expose.
      IF NOT (
        (v_color IS NULL AND cardinality(array_remove(v_colors, '')) = 0)
        OR (v_color IS NOT NULL AND v_color = ANY(v_colors))
      ) OR NOT (
        (v_size IS NULL AND cardinality(array_remove(v_sizes, '')) = 0)
        OR (v_size IS NOT NULL AND v_size = ANY(v_sizes))
      ) THEN
        RAISE EXCEPTION 'invalid_variant';
      END IF;
    END IF;

    IF v_storefront = 'boutique' THEN
      -- Do not silently charge a different price than the one acknowledged in
      -- the cart. Omitting expected_price is allowed; the live price is still
      -- authoritative and the customer never supplies a total.
      IF v_item ? 'expected_price'
         AND (v_item->>'expected_price') IS NOT NULL
         AND (v_item->>'expected_price')::numeric IS DISTINCT FROM v_price THEN
        RAISE EXCEPTION 'boutique_price_changed';
      END IF;

      -- Repeated lines of the same SKU (or the same product-level stock) must
      -- not each pass the per-line stock check independently.
      v_stock_key := jsonb_build_array(v_product_id, v_sku)::text;
      v_seen := jsonb_set(
        v_seen,
        ARRAY[v_stock_key],
        to_jsonb(COALESCE((v_seen->>v_stock_key)::bigint, 0) + v_qty)
      );
      IF (v_seen->>v_stock_key)::bigint > v_stock THEN
        RAISE EXCEPTION 'insufficient_stock:%', v_name;
      END IF;
    END IF;

    -- Stock is validated but NOT decremented here — matching create_order's
    -- existing semantics (stock is deducted later by confirm_order).
    IF v_stock IS NULL OR v_stock < v_qty THEN
      RAISE EXCEPTION 'insufficient_stock:%', v_name;
    END IF;

    v_subtotal := v_subtotal + (v_price * v_qty);
    v_mrp_total := v_mrp_total + (v_mrp * v_qty);

    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product_id,
      'name', v_name,
      'sku', COALESCE(v_sku, v_product_id),
      'variant', v_variant_label,
      'price', v_price,
      'quantity', v_qty,
      'image', v_image
    );
  END LOOP;

  v_discount := GREATEST(v_mrp_total - v_subtotal, 0);
  v_shipping_fee := CASE
    WHEN v_subtotal >= c_free_shipping_threshold THEN 0
    ELSE c_standard_shipping_fee
  END;

  IF p_coupon IS NOT NULL AND length(trim(p_coupon)) > 0 THEN
    SELECT *
      INTO v_coupon
    FROM coupons
    WHERE upper(code) = upper(trim(p_coupon))
      AND active = true
      AND (start_date IS NULL OR start_date <= CURRENT_DATE)
      AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE)
      AND (usage_limit IS NULL OR used_count < usage_limit)
    LIMIT 1;

    IF FOUND AND v_subtotal >= COALESCE(v_coupon.min_order, 0) THEN
      IF v_coupon.discount_type = 'percentage' THEN
        v_coupon_discount := round(v_subtotal * COALESCE(v_coupon.discount_value, 0) / 100.0, 2);
        IF v_coupon.max_discount_cap IS NOT NULL THEN
          v_coupon_discount := LEAST(v_coupon_discount, v_coupon.max_discount_cap);
        END IF;
      ELSE
        v_coupon_discount := COALESCE(v_coupon.discount_value, 0);
      END IF;
    END IF;
  END IF;

  v_coupon_discount := LEAST(GREATEST(v_coupon_discount, 0), v_subtotal);
  v_total := GREATEST(v_subtotal + v_shipping_fee - v_coupon_discount, 0);

  RETURN jsonb_build_object(
    'lines', v_lines,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'shipping_fee', v_shipping_fee,
    'coupon_discount', v_coupon_discount,
    'total', v_total
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. add_boutique_cart_item — atomic add to the existing shared cart
-- ----------------------------------------------------------------------------
-- The ordinary cart UNIQUE constraint uses nullable colour/size columns, where
-- NULLs compare as distinct. Boutique pieces commonly have no size and may have
-- no colour, so an advisory transaction lock plus an IS NOT DISTINCT FROM
-- lookup keeps one row per exact selection. Price, variant and stock are
-- revalidated through pv_quote before the row is written.
CREATE OR REPLACE FUNCTION public.add_boutique_cart_item(
  p_product_id text,
  p_color text,
  p_size text,
  p_quantity integer,
  p_expected_price numeric
)
RETURNS public.cart_items
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_color    text := NULLIF(trim(COALESCE(p_color, '')), '');
  v_size     text := NULLIF(trim(COALESCE(p_size, '')), '');
  v_item     cart_items;
  v_quantity integer;
  v_found    boolean;
BEGIN
  IF NOT public.is_boutique_member() THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;

  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 10 THEN
    RAISE EXCEPTION 'invalid_item';
  END IF;

  IF p_product_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM products
    WHERE id = p_product_id AND storefront = 'boutique'
  ) THEN
    RAISE EXCEPTION 'product_unavailable';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      jsonb_build_array(v_uid, p_product_id, v_color, v_size)::text,
      0
    )
  );

  SELECT *
    INTO v_item
  FROM cart_items
  WHERE user_id = v_uid
    AND product_id = p_product_id
    AND color IS NOT DISTINCT FROM v_color
    AND size IS NOT DISTINCT FROM v_size
  FOR UPDATE;
  v_found := FOUND;

  IF v_found THEN
    v_quantity := v_item.quantity + p_quantity;
  ELSE
    v_quantity := p_quantity;
  END IF;

  IF v_quantity > 10 THEN
    RAISE EXCEPTION 'cart_quantity_limit';
  END IF;

  -- Revalidate membership, live status, exact variant, price and stock.
  PERFORM public.pv_quote(
    jsonb_build_array(jsonb_build_object(
      'product_id', p_product_id,
      'quantity', v_quantity,
      'color', v_color,
      'size', v_size,
      'expected_price', p_expected_price
    )),
    NULL
  );

  IF NOT v_found THEN
    INSERT INTO cart_items (user_id, product_id, quantity, color, size)
    VALUES (v_uid, p_product_id, v_quantity, v_color, v_size)
    RETURNING * INTO v_item;
  ELSE
    UPDATE cart_items
       SET quantity = v_quantity
     WHERE id = v_item.id
     RETURNING * INTO v_item;
  END IF;

  RETURN v_item;
END;
$$;

REVOKE ALL ON FUNCTION public.add_boutique_cart_item(text, text, text, integer, numeric)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_boutique_cart_item(text, text, text, integer, numeric)
  TO authenticated;
