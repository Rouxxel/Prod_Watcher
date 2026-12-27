CREATE TABLE public.purchase_orders (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('DRAFT', 'ORDERED', 'CLOSED', 'CANCELLED')),
    version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    ordered_at timestamptz,
    CHECK (status = 'CANCELLED' OR (status = 'DRAFT') = (ordered_at IS NULL)),
    UNIQUE (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, warehouse_id) REFERENCES public.warehouses (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, supplier_id) REFERENCES public.suppliers (ecosystem_id, id)
);

CREATE INDEX purchase_orders_warehouse_idx
    ON public.purchase_orders (ecosystem_id, warehouse_id, created_at DESC, id);

CREATE INDEX purchase_orders_outstanding_idx
    ON public.purchase_orders (ecosystem_id, warehouse_id, id) WHERE status = 'ORDERED';

CREATE TABLE public.purchase_order_lines (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid NOT NULL,
    product_name text NOT NULL,
    sku text NOT NULL,
    part_number varchar(128) NOT NULL,
    base_unit varchar(5) NOT NULL CHECK (base_unit IN ('PIECE', 'KG', 'L')),
    quantity_precision integer NOT NULL CHECK (quantity_precision BETWEEN 0 AND 3),
    requested_qty numeric NOT NULL CHECK (requested_qty > 0 AND requested_qty < 10000000000),
    received_qty numeric NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= requested_qty),
    CHECK (base_unit <> 'PIECE' OR quantity_precision = 0),
    CHECK (requested_qty = trunc(requested_qty, quantity_precision)),
    CHECK (received_qty = trunc(received_qty, quantity_precision)),
    UNIQUE (ecosystem_id, order_id, product_id),
    UNIQUE (ecosystem_id, order_id, id),
    FOREIGN KEY (ecosystem_id, order_id) REFERENCES public.purchase_orders (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES public.products (ecosystem_id, id)
);

CREATE INDEX purchase_order_lines_product_idx ON public.purchase_order_lines (ecosystem_id, product_id);

CREATE TABLE public.purchase_order_status_events (
    ecosystem_id uuid NOT NULL,
    order_id uuid NOT NULL,
    version integer NOT NULL,
    status text NOT NULL CHECK (status IN ('DRAFT', 'ORDERED', 'CLOSED', 'CANCELLED')),
    actor_id uuid NOT NULL,
    event_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (ecosystem_id, order_id, version),
    FOREIGN KEY (ecosystem_id, order_id) REFERENCES public.purchase_orders (ecosystem_id, id)
);

ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_status_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_orders, public.purchase_order_lines, public.purchase_order_status_events
    FROM anon, authenticated;

-- Keep the open balance representable in the product's base unit for actual receipts.
CREATE FUNCTION public.check_open_order_quantity_precision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.purchase_order_lines l
        JOIN public.purchase_orders o ON l.ecosystem_id = o.ecosystem_id AND l.order_id = o.id
        WHERE l.ecosystem_id = NEW.ecosystem_id AND l.product_id = NEW.id AND o.status = 'ORDERED'
          AND l.requested_qty - l.received_qty <> trunc(l.requested_qty - l.received_qty, NEW.quantity_precision)
    ) THEN
        RAISE EXCEPTION 'New product precision cannot represent open order quantities'
            USING ERRCODE = '23514', CONSTRAINT = 'products_purchase_order_precision_check';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_open_order_quantity_precision() FROM PUBLIC;

CREATE TRIGGER products_purchase_order_precision
BEFORE UPDATE OF quantity_precision ON public.products
FOR EACH ROW WHEN (NEW.quantity_precision < OLD.quantity_precision)
EXECUTE FUNCTION public.check_open_order_quantity_precision();
