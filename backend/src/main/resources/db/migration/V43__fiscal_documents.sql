-- V42 already creates this index through its workspace identity constraint.
CREATE UNIQUE INDEX IF NOT EXISTS transactions_workspace_id_unique ON transactions (ecosystem_id, id);

CREATE TABLE fiscal_issuance_requests (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    provider varchar(120) COLLATE "C" NOT NULL CHECK (length(trim(provider)) > 0),
    kind varchar(10) NOT NULL CHECK (kind IN ('SALE', 'CORRECTION')),
    original_operation_id uuid,
    language varchar(64) NOT NULL CHECK (length(trim(language)) > 0),
    payload bytea NOT NULL CHECK (octet_length(payload) > 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ecosystem_id, transaction_id, kind),
    UNIQUE (ecosystem_id, transaction_id, id),
    FOREIGN KEY (ecosystem_id, transaction_id) REFERENCES transactions (ecosystem_id, id),
    CHECK ((kind = 'SALE' AND original_operation_id IS NULL)
        OR (kind = 'CORRECTION' AND original_operation_id IS NOT NULL AND original_operation_id <> id))
);

CREATE TABLE fiscal_documents (
    operation_id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    provider_reference varchar(240) COLLATE "C" NOT NULL CHECK (length(trim(provider_reference)) > 0),
    media_type varchar(120) NOT NULL CHECK (length(trim(media_type)) > 0),
    artifact bytea NOT NULL CHECK (octet_length(artifact) > 0),
    recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ecosystem_id, transaction_id, operation_id),
    FOREIGN KEY (ecosystem_id, transaction_id, operation_id)
        REFERENCES fiscal_issuance_requests (ecosystem_id, transaction_id, id)
);

ALTER TABLE fiscal_issuance_requests ADD FOREIGN KEY (ecosystem_id, transaction_id, original_operation_id)
    REFERENCES fiscal_documents (ecosystem_id, transaction_id, operation_id);

CREATE FUNCTION prevent_fiscal_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Fiscal issuance records are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER fiscal_issuance_requests_append_only
    BEFORE UPDATE OR DELETE ON fiscal_issuance_requests
    FOR EACH ROW EXECUTE FUNCTION prevent_fiscal_history_change();
CREATE TRIGGER fiscal_documents_append_only
    BEFORE UPDATE OR DELETE ON fiscal_documents
    FOR EACH ROW EXECUTE FUNCTION prevent_fiscal_history_change();

ALTER TABLE fiscal_issuance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiscal_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fiscal_issuance_requests, fiscal_documents FROM anon, authenticated;
