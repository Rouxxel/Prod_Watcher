CREATE TABLE public.opening_imports (
    ecosystem_id uuid NOT NULL REFERENCES public.ecosystems(id),
    import_key uuid NOT NULL,
    preview_id varchar(64) NOT NULL,
    request_hash varchar(64) NOT NULL,
    posted_rows integer NOT NULL CHECK (posted_rows BETWEEN 1 AND 5000),
    submitted_by uuid NOT NULL REFERENCES public.profiles(id),
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ecosystem_id, import_key),
    UNIQUE (ecosystem_id, preview_id)
);

CREATE TABLE public.opening_import_rows (
    ecosystem_id uuid NOT NULL,
    import_key uuid NOT NULL,
    row_number integer NOT NULL CHECK (row_number >= 2),
    movement_id uuid NOT NULL UNIQUE REFERENCES public.stock_movements(id),
    PRIMARY KEY (ecosystem_id, import_key, row_number),
    FOREIGN KEY (ecosystem_id, import_key) REFERENCES public.opening_imports(ecosystem_id, import_key)
);

ALTER TABLE public.opening_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opening_import_rows ENABLE ROW LEVEL SECURITY;
