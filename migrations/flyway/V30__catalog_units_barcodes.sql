-- Existing balances and sale quantities already count pieces.
ALTER TABLE public.products
    ADD COLUMN base_unit varchar(5) NOT NULL DEFAULT 'PIECE',
    ADD COLUMN quantity_precision integer NOT NULL DEFAULT 0,
    ADD COLUMN units_per_case numeric,
    ADD CONSTRAINT products_unit_precision_check CHECK (
        base_unit IN ('PIECE', 'KG', 'L')
        AND quantity_precision BETWEEN 0 AND 3
        AND (base_unit <> 'PIECE' OR quantity_precision = 0)
    ),
    ADD CONSTRAINT products_units_per_case_check CHECK (
        units_per_case IS NULL OR (
            units_per_case > 0 AND units_per_case < 1000000000
            AND units_per_case = trunc(units_per_case, quantity_precision)
        )
    ),
    ADD CONSTRAINT products_ecosystem_id_unique UNIQUE (ecosystem_id, id);

CREATE TABLE public.product_barcodes (
    ecosystem_id uuid NOT NULL,
    product_id uuid NOT NULL,
    kind varchar(4) NOT NULL CHECK (kind IN ('BASE', 'CASE')),
    barcode varchar(128) COLLATE "C" NOT NULL CHECK (barcode ~ '^[!-~]+$'),
    PRIMARY KEY (product_id, kind),
    CONSTRAINT product_barcodes_tenant_code_unique UNIQUE (ecosystem_id, barcode),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES public.products (ecosystem_id, id) ON DELETE CASCADE
);

ALTER TABLE public.product_barcodes ENABLE ROW LEVEL SECURITY;
