CREATE TABLE public.supplier_receipts (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    supplier_name text NOT NULL,
    order_id uuid,
    actor_id uuid NOT NULL,
    document_kind text NOT NULL CHECK (document_kind IN ('DELIVERY', 'INVOICE', 'RECEIPT')),
    document_reference text NOT NULL,
    reference_key text NOT NULL,
    document_date text,
    source_name text NOT NULL,
    source_digest char(64) NOT NULL,
    source_bytes bytea NOT NULL CHECK (octet_length(source_bytes) BETWEEN 1 AND 8388608),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (ecosystem_id, id),
    UNIQUE (ecosystem_id, source_digest),
    UNIQUE (ecosystem_id, supplier_id, document_kind, reference_key),
    FOREIGN KEY (ecosystem_id, warehouse_id) REFERENCES public.warehouses (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, supplier_id) REFERENCES public.suppliers (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, order_id) REFERENCES public.purchase_orders (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, actor_id) REFERENCES public.profiles (ecosystem_id, id)
);

CREATE INDEX supplier_receipts_warehouse_idx
    ON public.supplier_receipts (ecosystem_id, warehouse_id, confirmed_at DESC, id);

CREATE TABLE public.supplier_receipt_lines (
    ecosystem_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    product_id uuid NOT NULL,
    product_name text NOT NULL,
    part_number varchar(128) NOT NULL,
    base_unit varchar(5) NOT NULL CHECK (base_unit IN ('PIECE', 'KG', 'L')),
    confirmed_qty numeric(13,3) NOT NULL CHECK (confirmed_qty > 0),
    order_id uuid,
    order_line_id uuid,
    movement_id uuid NOT NULL UNIQUE REFERENCES public.stock_movements (id),
    CHECK ((order_id IS NULL) = (order_line_id IS NULL)),
    PRIMARY KEY (ecosystem_id, receipt_id, product_id),
    FOREIGN KEY (ecosystem_id, receipt_id) REFERENCES public.supplier_receipts (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES public.products (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, order_id, order_line_id)
        REFERENCES public.purchase_order_lines (ecosystem_id, order_id, id)
);

ALTER TABLE public.supplier_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_receipt_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_receipts, public.supplier_receipt_lines FROM anon, authenticated;
