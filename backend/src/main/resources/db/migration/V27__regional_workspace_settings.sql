-- Existing workspaces retain checkout and have no inferred regional settings.
ALTER TABLE workspace_settings
    ADD COLUMN business_country VARCHAR(2) CHECK (business_country IN ('DE', 'VE')),
    ADD COLUMN base_currency VARCHAR(3) CHECK (base_currency ~ '^[A-Z]{3}$'),
    ADD COLUMN business_time_zone VARCHAR(128),
    ADD COLUMN sales_enabled BOOLEAN NOT NULL DEFAULT TRUE;
