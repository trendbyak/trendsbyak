-- COD checkout and idempotent inventory movement.
-- Apply this migration before deploying the Edge Functions that call these RPCs.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS cod_fee numeric(10,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.reserve_order_stock(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item record;
  v_stock integer;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF COALESCE(v_order.stock_deducted, false) THEN
    RETURN;
  END IF;

  FOR v_item IN
    SELECT product_id, variant_id, quantity
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY product_id, variant_id NULLS FIRST
  LOOP
    IF v_item.quantity IS NULL OR v_item.quantity < 1 THEN
      RAISE EXCEPTION 'Invalid quantity on order item';
    END IF;

    IF v_item.variant_id IS NOT NULL THEN
      SELECT stock INTO v_stock
      FROM public.product_variants
      WHERE id = v_item.variant_id
        AND product_id = v_item.product_id
      FOR UPDATE;

      IF NOT FOUND OR COALESCE(v_stock, 0) < v_item.quantity THEN
        RAISE EXCEPTION 'Insufficient variant stock for product %', v_item.product_id;
      END IF;

      UPDATE public.product_variants
      SET stock = stock - v_item.quantity,
          updated_at = now()
      WHERE id = v_item.variant_id;
    ELSE
      SELECT stock INTO v_stock
      FROM public.products
      WHERE id = v_item.product_id
      FOR UPDATE;

      IF NOT FOUND OR COALESCE(v_stock, 0) < v_item.quantity THEN
        RAISE EXCEPTION 'Insufficient stock for product %', v_item.product_id;
      END IF;

      UPDATE public.products
      SET stock = stock - v_item.quantity,
          updated_at = now()
      WHERE id = v_item.product_id;
    END IF;
  END LOOP;

  UPDATE public.orders
  SET stock_deducted = true,
      updated_at = now()
  WHERE id = p_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_order_stock(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item record;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT COALESCE(v_order.stock_deducted, false) THEN
    RETURN;
  END IF;

  FOR v_item IN
    SELECT product_id, variant_id, quantity
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY product_id, variant_id NULLS FIRST
  LOOP
    IF v_item.variant_id IS NOT NULL THEN
      UPDATE public.product_variants
      SET stock = COALESCE(stock, 0) + v_item.quantity,
          updated_at = now()
      WHERE id = v_item.variant_id
        AND product_id = v_item.product_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Variant % for product % no longer exists', v_item.variant_id, v_item.product_id;
      END IF;
    ELSE
      UPDATE public.products
      SET stock = COALESCE(stock, 0) + v_item.quantity,
          updated_at = now()
      WHERE id = v_item.product_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Product % no longer exists', v_item.product_id;
      END IF;
    END IF;
  END LOOP;

  UPDATE public.orders
  SET stock_deducted = false,
      updated_at = now()
  WHERE id = p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_order_stock(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_order_stock(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_order_stock(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid) TO service_role;
