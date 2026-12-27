ALTER TABLE transactions ADD CONSTRAINT transactions_workspace_id_unique UNIQUE (ecosystem_id, id);

CREATE TABLE external_sale_references (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id) ON DELETE CASCADE,
    provider varchar(120) COLLATE "C" NOT NULL CHECK (length(trim(provider)) > 0),
    external_reference varchar(240) COLLATE "C" NOT NULL CHECK (length(trim(external_reference)) > 0),
    kind varchar(10) NOT NULL CHECK (kind IN ('SALE', 'CORRECTION')),
    transaction_id uuid,
    original_external_reference varchar(240) COLLATE "C",
    correction_type varchar(6) CHECK (correction_type IN ('REFUND', 'VOID')),
    issued_at varchar(40),
    request_hash varchar(64) NOT NULL,
    PRIMARY KEY (ecosystem_id, provider, external_reference),
    UNIQUE (ecosystem_id, transaction_id, kind),
    FOREIGN KEY (ecosystem_id, transaction_id) REFERENCES transactions(ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, provider, original_external_reference)
        REFERENCES external_sale_references(ecosystem_id, provider, external_reference),
    CHECK (
        (kind = 'SALE' AND original_external_reference IS NULL AND correction_type IS NULL)
        OR (kind = 'CORRECTION' AND original_external_reference IS NOT NULL AND correction_type IS NOT NULL
            AND original_external_reference <> external_reference)
    )
);

ALTER TABLE public.external_sale_references ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.external_sale_references FROM anon, authenticated;
