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


-- Keep inventory changes inside the same database transaction as admin actions.
-- Browser clients never call the service-role-only stock RPCs directly.

CREATE OR REPLACE FUNCTION public.restore_stock_on_order_cancel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.order_status = 'cancelled'
     AND OLD.order_status IS DISTINCT FROM NEW.order_status
     AND COALESCE(OLD.stock_deducted, false) THEN
    PERFORM public.restore_order_stock(OLD.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_restore_stock_on_order_cancel ON public.orders;
CREATE TRIGGER trg_restore_stock_on_order_cancel
AFTER UPDATE OF order_status ON public.orders
FOR EACH ROW
WHEN (NEW.order_status = 'cancelled' AND OLD.order_status IS DISTINCT FROM NEW.order_status)
EXECUTE FUNCTION public.restore_stock_on_order_cancel();

CREATE OR REPLACE FUNCTION public.restore_stock_before_order_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item record;
BEGIN
  IF COALESCE(OLD.stock_deducted, false) THEN
    FOR v_item IN
      SELECT product_id, variant_id, quantity
      FROM public.order_items
      WHERE order_id = OLD.id
      ORDER BY product_id, variant_id NULLS FIRST
    LOOP
      IF v_item.quantity IS NULL OR v_item.quantity < 1 THEN
        RAISE EXCEPTION 'Invalid quantity on order item';
      END IF;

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
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_restore_stock_before_order_delete ON public.orders;
CREATE TRIGGER trg_restore_stock_before_order_delete
BEFORE DELETE ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.restore_stock_before_order_delete();

CREATE OR REPLACE FUNCTION public.reserve_stock_when_razorpay_order_confirmed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.reserve_order_stock(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reserve_stock_when_razorpay_order_confirmed ON public.orders;
CREATE TRIGGER trg_reserve_stock_when_razorpay_order_confirmed
AFTER UPDATE OF is_confirmed ON public.orders
FOR EACH ROW
WHEN (
  NEW.is_confirmed IS TRUE
  AND OLD.is_confirmed IS DISTINCT FROM NEW.is_confirmed
  AND NEW.gateway = 'razorpay'
  AND NEW.payment_status = 'paid'
  AND NOT COALESCE(NEW.stock_deducted, false)
)
EXECUTE FUNCTION public.reserve_stock_when_razorpay_order_confirmed();

REVOKE ALL ON FUNCTION public.restore_stock_on_order_cancel() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_stock_before_order_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_stock_when_razorpay_order_confirmed() FROM PUBLIC, anon, authenticated;
