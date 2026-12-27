DROP VIEW public.product_stock_summary;
DROP VIEW public.inventory_balances;

-- Untyped numeric retains the submitted value until the checks run.
ALTER TABLE public.stock_movements
    ALTER COLUMN qty TYPE numeric,
    ADD CONSTRAINT stock_movements_qty_limit_check CHECK (qty < 10000000000);

CREATE FUNCTION public.check_movement_quantity_precision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    sku_precision integer;
BEGIN
    SELECT p.quantity_precision INTO sku_precision
    FROM public.products p
    WHERE p.id = NEW.product_id AND p.ecosystem_id = NEW.ecosystem_id
    FOR SHARE;

    IF NOT FOUND OR NEW.qty <> trunc(NEW.qty, sku_precision) THEN
        RAISE EXCEPTION 'Movement quantity is incompatible with the product precision'
            USING ERRCODE = '23514', CONSTRAINT = 'stock_movements_qty_precision_check';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_movement_quantity_precision() FROM PUBLIC;

CREATE TRIGGER stock_movements_qty_precision
BEFORE INSERT OR UPDATE OF qty, product_id, ecosystem_id ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.check_movement_quantity_precision();

-- Keep earlier movements representable, including quantities that may be returned later.
CREATE FUNCTION public.check_product_quantity_precision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.stock_movements sm
        WHERE sm.product_id = NEW.id AND sm.ecosystem_id = NEW.ecosystem_id
          AND sm.qty <> trunc(sm.qty, NEW.quantity_precision)
    ) THEN
        RAISE EXCEPTION 'New product precision cannot represent prior stock movements'
            USING ERRCODE = '23514', CONSTRAINT = 'products_movement_precision_check';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER products_movement_precision
BEFORE UPDATE OF quantity_precision ON public.products
FOR EACH ROW WHEN (NEW.quantity_precision < OLD.quantity_precision)
EXECUTE FUNCTION public.check_product_quantity_precision();

CREATE VIEW public.inventory_balances AS
SELECT
    sm.ecosystem_id,
    sm.product_id,
    sm.warehouse_id,
    SUM(sm.delta) AS quantity
FROM (
    SELECT ecosystem_id, product_id, to_warehouse_id AS warehouse_id, qty AS delta
    FROM public.stock_movements
    WHERE type = 'IN'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'OUT'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND from_warehouse_id IS NOT NULL

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND to_warehouse_id IS NOT NULL
) AS sm
GROUP BY sm.ecosystem_id, sm.product_id, sm.warehouse_id;

CREATE VIEW public.product_stock_summary AS
SELECT
    p.id AS product_id,
    p.default_warehouse_id AS warehouse_id,
    COALESCE(ib.quantity, 0) AS quantity
FROM public.products p
LEFT JOIN public.inventory_balances ib
    ON ib.product_id = p.id
   AND ib.warehouse_id = p.default_warehouse_id
   AND ib.ecosystem_id = p.ecosystem_id;

GRANT SELECT ON public.inventory_balances TO authenticated, service_role;
GRANT SELECT ON public.product_stock_summary TO authenticated, service_role;

ALTER VIEW public.inventory_balances SET (security_invoker = true);
ALTER VIEW public.product_stock_summary SET (security_invoker = true);
