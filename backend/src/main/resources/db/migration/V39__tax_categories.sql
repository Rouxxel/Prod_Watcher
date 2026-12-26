CREATE TABLE public.tax_categories (
    ecosystem_id uuid NOT NULL REFERENCES public.ecosystems(id),
    code varchar(64) NOT NULL,
    PRIMARY KEY (ecosystem_id, code)
);

CREATE TABLE public.tax_rates (
    ecosystem_id uuid NOT NULL,
    category_code varchar(64) NOT NULL,
    effective_from timestamp with time zone NOT NULL,
    effective_until timestamp with time zone,
    rate numeric(7,6) NOT NULL CHECK (rate BETWEEN 0 AND 1),
    exempt boolean NOT NULL CHECK (NOT exempt OR rate = 0),
    PRIMARY KEY (ecosystem_id, category_code, effective_from),
    FOREIGN KEY (ecosystem_id, category_code) REFERENCES public.tax_categories(ecosystem_id, code),
    CHECK (effective_until IS NULL OR effective_until > effective_from)
);

ALTER TABLE public.tax_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_rates ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.products
    ADD COLUMN tax_category_code varchar(64),
    ADD COLUMN price_convention varchar(5),
    ADD CHECK ((tax_category_code IS NULL) = (price_convention IS NULL)),
    ADD CHECK (price_convention IN ('GROSS', 'NET')),
    ADD FOREIGN KEY (ecosystem_id, tax_category_code) REFERENCES public.tax_categories(ecosystem_id, code);
