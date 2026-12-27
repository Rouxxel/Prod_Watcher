CREATE TABLE public.suppliers (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL REFERENCES public.ecosystems (id),
    name varchar(128) NOT NULL CHECK (char_length(trim(name)) > 0),
    name_key text COLLATE "C" NOT NULL CHECK (char_length(name_key) > 0),
    UNIQUE (ecosystem_id, id),
    UNIQUE (ecosystem_id, name_key)
);

CREATE TABLE public.product_supplier_references (
    ecosystem_id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    part_number varchar(128) COLLATE "C" NOT NULL CHECK (char_length(trim(part_number)) > 0),
    product_id uuid NOT NULL,
    PRIMARY KEY (ecosystem_id, supplier_id, part_number),
    FOREIGN KEY (ecosystem_id, supplier_id) REFERENCES public.suppliers (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES public.products (ecosystem_id, id) ON DELETE CASCADE
);

CREATE INDEX product_supplier_references_product_idx
    ON public.product_supplier_references (ecosystem_id, product_id);

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_supplier_references ENABLE ROW LEVEL SECURITY;
