CREATE TABLE settlement_closes (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems (id),
    business_date date NOT NULL,
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    PRIMARY KEY (ecosystem_id, business_date)
);

CREATE FUNCTION prevent_settlement_close_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Settlement closes are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER settlement_closes_append_only
    BEFORE UPDATE OR DELETE ON settlement_closes
    FOR EACH ROW EXECUTE FUNCTION prevent_settlement_close_change();

ALTER TABLE settlement_closes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON settlement_closes FROM anon, authenticated;
