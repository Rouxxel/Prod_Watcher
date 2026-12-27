-- H2-compatible schema for integration tests (mirrors squashed Flyway V1–V14; idempotent for shared in-memory DB).
-- Demo ecosystem id matches V21 backfill (tests use DB defaults when entities omit ecosystem_id).

CREATE TABLE IF NOT EXISTS ecosystems (
    id          UUID NOT NULL PRIMARY KEY,
    name        VARCHAR(255) NOT NULL DEFAULT '',
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO ecosystems (id, name)
SELECT '33333333-3333-4333-8333-333333333301', 'Acme Demo Test'
WHERE NOT EXISTS (
    SELECT 1 FROM ecosystems WHERE id = '33333333-3333-4333-8333-333333333301'
);

CREATE TABLE IF NOT EXISTS profiles (
    id            UUID NOT NULL PRIMARY KEY,
    name          VARCHAR(255) NOT NULL,
    email         VARCHAR(255) NOT NULL UNIQUE,
    active        BOOLEAN      NOT NULL DEFAULT TRUE,
    language      VARCHAR(2)   CHECK (language IN ('en', 'es')),
    ecosystem_id  UUID         REFERENCES ecosystems (id),
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_roles (
    id       UUID NOT NULL PRIMARY KEY,
    user_id  UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    role     VARCHAR(32) NOT NULL,
    CONSTRAINT user_roles_user_role_unique UNIQUE (user_id, role)
);

CREATE TABLE IF NOT EXISTS warehouses (
    id            UUID NOT NULL PRIMARY KEY,
    name          VARCHAR(255) NOT NULL,
    location      VARCHAR(255) NOT NULL,
    country_code  VARCHAR(2),
    region_code   VARCHAR(6),
    street_address VARCHAR(255),
    ecosystem_id  UUID         NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    address_status varchar(16) NOT NULL DEFAULT 'UNVERIFIED',
    CONSTRAINT warehouses_address_status_valid CHECK (
        address_status = 'UNVERIFIED'
        OR (country_code IS NOT NULL AND address_status IN ('VERIFIED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED'))
    ),
    CONSTRAINT warehouses_address_complete CHECK (
        (country_code IS NULL AND region_code IS NULL AND street_address IS NULL)
        OR
        (country_code IS NOT NULL AND REGEXP_LIKE(country_code, '^[A-Z]{2}$')
            AND street_address IS NOT NULL AND TRIM(street_address) <> ''
            AND (region_code IS NULL OR (
                REGEXP_LIKE(region_code, '^[A-Z]{2}-[A-Z0-9]{1,3}$') AND LEFT(region_code, 2) = country_code
            )))
    )
);

CREATE TABLE IF NOT EXISTS tax_categories (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    code varchar(64) NOT NULL,
    PRIMARY KEY (ecosystem_id, code)
);

CREATE TABLE IF NOT EXISTS tax_rates (
    ecosystem_id uuid NOT NULL,
    category_code varchar(64) NOT NULL,
    effective_from timestamp with time zone NOT NULL,
    effective_until timestamp with time zone,
    rate numeric(7,6) NOT NULL CHECK (rate BETWEEN 0 AND 1),
    exempt boolean NOT NULL CHECK (NOT exempt OR rate = 0),
    PRIMARY KEY (ecosystem_id, category_code, effective_from),
    FOREIGN KEY (ecosystem_id, category_code) REFERENCES tax_categories(ecosystem_id, code),
    CHECK (effective_until IS NULL OR effective_until > effective_from)
);

CREATE TABLE IF NOT EXISTS products (
    id                    UUID NOT NULL PRIMARY KEY,
    name                  VARCHAR(255)   NOT NULL,
    sku                   VARCHAR(255)   NOT NULL,
    category              VARCHAR(255)   NOT NULL,
    price_currency        VARCHAR(3) NOT NULL DEFAULT 'USD',
    price                 DECIMAL(14, 4) NOT NULL CHECK (price >= 0),
    default_warehouse_id  UUID           NOT NULL REFERENCES warehouses (id),
    low_stock_threshold   INT            NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
    images                VARCHAR(255) ARRAY NOT NULL,
    ecosystem_id          UUID           NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    created_at            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    base_unit             VARCHAR(5) NOT NULL DEFAULT 'PIECE',
    quantity_precision    INT NOT NULL DEFAULT 0,
    units_per_case        DECFLOAT(40),
    tax_category_code VARCHAR(64),
    price_convention VARCHAR(5) CHECK (price_convention IN ('GROSS', 'NET')),
    CHECK ((tax_category_code IS NULL) = (price_convention IS NULL)),
    FOREIGN KEY (ecosystem_id, tax_category_code) REFERENCES tax_categories(ecosystem_id, code),
    CONSTRAINT products_ecosystem_sku_unique UNIQUE (ecosystem_id, sku),
    CONSTRAINT products_ecosystem_id_unique UNIQUE (ecosystem_id, id),
    CONSTRAINT products_unit_precision_check CHECK (
        base_unit IN ('PIECE', 'KG', 'L')
        AND quantity_precision BETWEEN 0 AND 3
        AND (base_unit <> 'PIECE' OR quantity_precision = 0)
    ),
    CONSTRAINT products_units_per_case_check CHECK (
        units_per_case IS NULL OR (
            units_per_case > 0 AND units_per_case < 1000000000
            AND units_per_case = TRUNC(units_per_case, quantity_precision)
        )
    )
);

CREATE TABLE IF NOT EXISTS product_barcodes (
    ecosystem_id UUID NOT NULL,
    product_id UUID NOT NULL,
    kind VARCHAR(4) NOT NULL CHECK (kind IN ('BASE', 'CASE')),
    barcode VARCHAR(128) NOT NULL CHECK (REGEXP_LIKE(barcode, '^[!-~]+$')),
    PRIMARY KEY (product_id, kind),
    CONSTRAINT product_barcodes_tenant_code_unique UNIQUE (ecosystem_id, barcode),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES products (ecosystem_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS suppliers (
    id UUID PRIMARY KEY,
    ecosystem_id UUID NOT NULL REFERENCES ecosystems (id),
    name VARCHAR(128) NOT NULL CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    name_key VARCHAR NOT NULL CHECK (CHAR_LENGTH(name_key) > 0),
    contact_name VARCHAR(128),
    contact_email VARCHAR(254),
    contact_phone VARCHAR(64),
    payment_terms VARCHAR(500),
    archived_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (ecosystem_id, id),
    UNIQUE (ecosystem_id, name_key)
);

CREATE TABLE IF NOT EXISTS product_supplier_references (
    ecosystem_id UUID NOT NULL,
    supplier_id UUID NOT NULL,
    part_number VARCHAR(128) NOT NULL CHECK (CHAR_LENGTH(TRIM(part_number)) > 0),
    product_id UUID NOT NULL,
    PRIMARY KEY (ecosystem_id, supplier_id, part_number),
    FOREIGN KEY (ecosystem_id, supplier_id) REFERENCES suppliers (ecosystem_id, id),
    FOREIGN KEY (ecosystem_id, product_id) REFERENCES products (ecosystem_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stock_movements (
    ledger_position     bigint GENERATED BY DEFAULT AS IDENTITY,
    id                  UUID NOT NULL PRIMARY KEY,
    type                VARCHAR(32) NOT NULL,
    product_id          UUID        NOT NULL REFERENCES products (id),
    qty                 NUMERIC(13,3) NOT NULL CHECK (qty > 0),
    from_warehouse_id   UUID        REFERENCES warehouses (id),
    to_warehouse_id     UUID        REFERENCES warehouses (id),
    user_id             UUID        REFERENCES profiles (id),
    provider            VARCHAR(255),
    recipient           VARCHAR(255),
    note                VARCHAR(255),
    ecosystem_id        UUID        NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    created_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT stock_movements_type_warehouses_check CHECK (
        (type = 'IN' AND to_warehouse_id IS NOT NULL AND from_warehouse_id IS NULL AND provider IS NOT NULL AND TRIM(provider) <> '' AND recipient IS NULL)
        OR (type = 'OUT' AND from_warehouse_id IS NOT NULL AND to_warehouse_id IS NULL AND provider IS NULL AND recipient IS NOT NULL AND TRIM(recipient) <> '')
        OR (type = 'TRANSFER' AND from_warehouse_id IS NOT NULL AND to_warehouse_id IS NOT NULL AND from_warehouse_id <> to_warehouse_id AND provider IS NULL AND recipient IS NULL)
        OR (type = 'ADJUSTMENT' AND provider IS NULL AND recipient IS NULL AND ((from_warehouse_id IS NOT NULL AND to_warehouse_id IS NULL) OR (to_warehouse_id IS NOT NULL AND from_warehouse_id IS NULL)))
    )
);

CREATE TABLE IF NOT EXISTS audit_entries (
    id            UUID NOT NULL PRIMARY KEY,
    user_id       UUID         REFERENCES profiles (id),
    action        VARCHAR(255) NOT NULL,
    entity        VARCHAR(255) NOT NULL,
    entity_id     UUID         NOT NULL,
    details       VARCHAR(255),
    entity_label  VARCHAR(255),
    ecosystem_id  UUID         NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
    id            UUID NOT NULL PRIMARY KEY,
    items         JSON         NOT NULL,
    payment       JSON,
    currency      VARCHAR(3),
    subtotal      DECIMAL(14, 4) NOT NULL CHECK (subtotal >= 0),
    tax           DECIMAL(14, 4) NOT NULL CHECK (tax >= 0),
    total         DECIMAL(14, 4) NOT NULL CHECK (total >= 0),
    cashier_id    UUID         NOT NULL REFERENCES profiles (id),
    status        VARCHAR(32)  NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded', 'void_')),
    ecosystem_id  UUID         NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT transactions_workspace_id_unique UNIQUE (ecosystem_id, id)
);

-- PostgreSQL tests exercise the deferred links and the costing trigger.
CREATE TABLE IF NOT EXISTS inventory_cost_inputs (
    movement_id uuid PRIMARY KEY,
    transaction_id uuid,
    line_index integer,
    sale boolean NOT NULL DEFAULT false,
    source_movement_id uuid,
    source_offset numeric(13,3) NOT NULL DEFAULT 0,
    unit_cost numeric(18,6),
    currency varchar(3),
    UNIQUE (transaction_id, line_index, sale)
);

CREATE TABLE IF NOT EXISTS external_sale_references (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id) ON DELETE CASCADE,
    provider varchar(120) NOT NULL CHECK (length(trim(provider)) > 0),
    external_reference varchar(240) NOT NULL CHECK (length(trim(external_reference)) > 0),
    kind varchar(10) NOT NULL CHECK (kind IN ('SALE', 'CORRECTION')),
    transaction_id uuid,
    original_external_reference varchar(240),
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

CREATE TABLE IF NOT EXISTS workspace_settings (
    id                  UUID DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL PRIMARY KEY,
    business_name       VARCHAR(255) NOT NULL DEFAULT '',
    contact_email       VARCHAR(255) NOT NULL DEFAULT '',
    tax_rate            DECIMAL(6, 4) NOT NULL DEFAULT 0.16,
    tax_label           VARCHAR(255) NOT NULL DEFAULT 'Tax',
    receipt_footer      VARCHAR(255),
    receipt_logo_url    VARCHAR(255),
    business_mode       VARCHAR(32) NOT NULL DEFAULT 'auto',
    business_country    VARCHAR(2) CHECK (business_country IN ('DE', 'VE')),
    base_currency       VARCHAR(3) CHECK (REGEXP_LIKE(base_currency, '^[A-Z]{3}$')),
    accepted_tender_currencies JSON NOT NULL DEFAULT JSON '[]',
    tender_exchange_policy     JSON,
    business_time_zone  VARCHAR(128),
    sales_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
    ecosystem_id        UUID NOT NULL DEFAULT '33333333-3333-4333-8333-333333333301' REFERENCES ecosystems (id),
    updated_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by          UUID REFERENCES profiles (id) ON DELETE SET NULL,
    CONSTRAINT workspace_settings_ecosystem_unique UNIQUE (ecosystem_id),
    CONSTRAINT workspace_settings_tax_rate_check CHECK (tax_rate >= 0 AND tax_rate <= 1),
    CONSTRAINT workspace_settings_business_mode_check CHECK (business_mode IN ('auto', 'single', 'multi'))
);

CREATE INDEX IF NOT EXISTS idx_ecosystems_name ON ecosystems (name);
CREATE INDEX IF NOT EXISTS idx_profiles_ecosystem_id ON profiles (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles (user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles (role);
CREATE INDEX IF NOT EXISTS idx_warehouses_name ON warehouses (name);
CREATE INDEX IF NOT EXISTS idx_warehouses_ecosystem_id ON warehouses (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
CREATE INDEX IF NOT EXISTS idx_products_default_warehouse_id ON products (default_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_products_ecosystem_id ON products (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_from_warehouse_id ON stock_movements (from_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_to_warehouse_id ON stock_movements (to_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements (created_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_user_id ON stock_movements (user_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_ecosystem_id ON stock_movements (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_audit_entries_entity ON audit_entries (entity);
CREATE INDEX IF NOT EXISTS idx_audit_entries_entity_id ON audit_entries (entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_entries_created_at ON audit_entries (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entries_user_id ON audit_entries (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_entries_ecosystem_id ON audit_entries (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_transactions_cashier_id ON transactions (cashier_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions (created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions (status);
CREATE INDEX IF NOT EXISTS idx_transactions_ecosystem_id ON transactions (ecosystem_id);
CREATE INDEX IF NOT EXISTS idx_workspace_settings_ecosystem_id ON workspace_settings (ecosystem_id);

DROP VIEW IF EXISTS product_stock_summary;
DROP VIEW IF EXISTS inventory_balances;

CREATE VIEW inventory_balances AS
SELECT
    sm.ecosystem_id,
    sm.product_id,
    sm.warehouse_id,
    SUM(sm.delta) AS quantity
FROM (
    SELECT ecosystem_id, product_id, to_warehouse_id AS warehouse_id, qty AS delta
    FROM stock_movements WHERE type = 'IN'
    UNION ALL
    SELECT ecosystem_id, product_id, from_warehouse_id, -qty FROM stock_movements WHERE type = 'OUT'
    UNION ALL
    SELECT ecosystem_id, product_id, from_warehouse_id, -qty FROM stock_movements WHERE type = 'TRANSFER'
    UNION ALL
    SELECT ecosystem_id, product_id, to_warehouse_id, qty FROM stock_movements WHERE type = 'TRANSFER'
    UNION ALL
    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM stock_movements WHERE type = 'ADJUSTMENT' AND from_warehouse_id IS NOT NULL
    UNION ALL
    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM stock_movements WHERE type = 'ADJUSTMENT' AND to_warehouse_id IS NOT NULL
) AS sm
GROUP BY sm.ecosystem_id, sm.product_id, sm.warehouse_id;

CREATE VIEW product_stock_summary AS
SELECT
    p.id AS product_id,
    p.default_warehouse_id AS warehouse_id,
    COALESCE(ib.quantity, 0) AS quantity
FROM products p
LEFT JOIN inventory_balances ib
    ON ib.product_id = p.id
   AND ib.warehouse_id = p.default_warehouse_id
   AND ib.ecosystem_id = p.ecosystem_id;

-- Demo workspace settings (mirrors Flyway V18 seed + V21 ecosystem backfill).
INSERT INTO workspace_settings (
    id, business_name, contact_email, tax_rate, tax_label, receipt_footer, business_mode, ecosystem_id
)
SELECT
    '00000000-0000-4000-8000-000000000001',
    'ProdWatch Demo Co.',
    'ops@prodwatch.app',
    0.16,
    'VAT',
    'Thank you for your purchase!',
    'auto',
    '33333333-3333-4333-8333-333333333301'
WHERE NOT EXISTS (
    SELECT 1 FROM workspace_settings WHERE id = '00000000-0000-4000-8000-000000000001'
);

CREATE TABLE IF NOT EXISTS opening_imports (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    import_key uuid NOT NULL,
    preview_id varchar(64) NOT NULL,
    request_hash varchar(64) NOT NULL,
    posted_rows integer NOT NULL CHECK (posted_rows BETWEEN 1 AND 5000),
    submitted_by uuid NOT NULL REFERENCES profiles(id),
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ecosystem_id, import_key),
    UNIQUE (ecosystem_id, preview_id)
);

CREATE TABLE IF NOT EXISTS opening_import_rows (
    ecosystem_id uuid NOT NULL,
    import_key uuid NOT NULL,
    row_number integer NOT NULL CHECK (row_number >= 2),
    movement_id uuid NOT NULL UNIQUE REFERENCES stock_movements(id),
    PRIMARY KEY (ecosystem_id, import_key, row_number),
    FOREIGN KEY (ecosystem_id, import_key) REFERENCES opening_imports(ecosystem_id, import_key)
);


CREATE TABLE IF NOT EXISTS stock_counts (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    product_id uuid NOT NULL REFERENCES products(id),
    warehouse_id uuid NOT NULL REFERENCES warehouses(id),
    started_by uuid NOT NULL REFERENCES profiles(id),
    started_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    baseline_quantity numeric(30,3) NOT NULL,
    baseline_cutoff bigint NOT NULL,
    finished_by uuid REFERENCES profiles(id),
    finished_at timestamp with time zone,
    reviewed_cutoff bigint,
    expected_quantity numeric(30,3),
    counted_quantity numeric(30,3) CHECK (counted_quantity >= 0),
    reason varchar(240),
    adjustment_id uuid UNIQUE REFERENCES stock_movements(id),
    CHECK ((finished_at IS NULL AND finished_by IS NULL AND reviewed_cutoff IS NULL AND
            expected_quantity IS NULL AND counted_quantity IS NULL AND reason IS NULL AND adjustment_id IS NULL)
        OR (finished_at IS NOT NULL AND finished_by IS NOT NULL AND reviewed_cutoff >= baseline_cutoff AND
            reviewed_cutoff IS NOT NULL AND expected_quantity IS NOT NULL AND counted_quantity IS NOT NULL AND
            reason IS NOT NULL AND length(trim(reason)) > 0 AND
            ((counted_quantity = expected_quantity) = (adjustment_id IS NULL))))
);
CREATE INDEX IF NOT EXISTS stock_counts_history_idx ON stock_counts(ecosystem_id, started_at DESC, id);

ALTER TABLE profiles ADD CONSTRAINT IF NOT EXISTS profiles_workspace_id_unique UNIQUE (ecosystem_id, id);
ALTER TABLE warehouses ADD CONSTRAINT IF NOT EXISTS warehouses_workspace_id_unique UNIQUE (ecosystem_id, id);

CREATE TABLE IF NOT EXISTS warehouse_assignments (
    ecosystem_id uuid NOT NULL,
    user_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    PRIMARY KEY (ecosystem_id, user_id, warehouse_id),
    FOREIGN KEY (ecosystem_id, user_id) REFERENCES profiles (ecosystem_id, id) ON DELETE CASCADE,
    FOREIGN KEY (ecosystem_id, warehouse_id) REFERENCES warehouses (ecosystem_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS warehouse_assignments_site_idx ON warehouse_assignments (ecosystem_id, warehouse_id);

CREATE TABLE IF NOT EXISTS audit_warehouse_sites (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    audit_id uuid NOT NULL REFERENCES audit_entries(id) ON DELETE CASCADE,
    warehouse_id uuid NOT NULL,
    PRIMARY KEY (audit_id,warehouse_id)
);

CREATE TABLE operation_results (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    operation_key uuid NOT NULL,
    actor_id uuid NOT NULL,
    kind varchar(24) NOT NULL,
    request_hash char(64) NOT NULL,
    response_json text,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ecosystem_id, operation_key)
);

-- Each shipment starts with one ordinary OUT ledger posting. Each receipt adds one IN.
CREATE TABLE shipments (
    id uuid PRIMARY KEY REFERENCES stock_movements(id),
    ecosystem_id uuid NOT NULL,
    to_warehouse_id uuid NOT NULL,
    FOREIGN KEY (ecosystem_id, to_warehouse_id) REFERENCES warehouses(ecosystem_id, id)
);
CREATE INDEX shipments_destination_idx ON shipments(ecosystem_id, to_warehouse_id);

CREATE TABLE shipment_resolutions (
    id uuid PRIMARY KEY,
    shipment_id uuid NOT NULL REFERENCES shipments(id),
    kind varchar(7) NOT NULL CHECK (kind IN ('RECEIPT', 'LOSS')),
    qty numeric(13,3) NOT NULL CHECK (qty > 0),
    reason varchar(240),
    actor_id uuid NOT NULL REFERENCES profiles(id),
    created_at timestamp with time zone NOT NULL,
    movement_id uuid UNIQUE REFERENCES stock_movements(id),
    CHECK ((kind = 'RECEIPT') = (movement_id IS NOT NULL)),
    CHECK (kind <> 'LOSS' OR (reason IS NOT NULL AND length(trim(reason)) > 0))
);
CREATE INDEX shipment_resolutions_history_idx ON shipment_resolutions(shipment_id, created_at, id);

ALTER TABLE transactions ADD CONSTRAINT IF NOT EXISTS transactions_workspace_id_unique UNIQUE (ecosystem_id, id);

CREATE TABLE fiscal_issuance_requests (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    provider varchar(120) NOT NULL CHECK (length(trim(provider)) > 0),
    kind varchar(10) NOT NULL CHECK (kind IN ('SALE', 'CORRECTION')),
    original_operation_id uuid,
    language varchar(64) NOT NULL CHECK (length(trim(language)) > 0),
    payload bytea NOT NULL CHECK (octet_length(payload) > 0),
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
    provider_reference varchar(240) NOT NULL CHECK (length(trim(provider_reference)) > 0),
    media_type varchar(120) NOT NULL CHECK (length(trim(media_type)) > 0),
    artifact bytea NOT NULL CHECK (octet_length(artifact) > 0),
    recorded_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ecosystem_id, transaction_id, operation_id),
    FOREIGN KEY (ecosystem_id, transaction_id, operation_id)
        REFERENCES fiscal_issuance_requests (ecosystem_id, transaction_id, id)
);

ALTER TABLE fiscal_issuance_requests ADD FOREIGN KEY (ecosystem_id, transaction_id, original_operation_id)
    REFERENCES fiscal_documents (ecosystem_id, transaction_id, operation_id);
