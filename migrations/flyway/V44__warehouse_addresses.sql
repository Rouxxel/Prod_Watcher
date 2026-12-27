ALTER TABLE public.warehouses
    ADD COLUMN country_code varchar(2),
    ADD COLUMN region_code varchar(6),
    ADD COLUMN street_address varchar(255),
    ADD CONSTRAINT warehouses_address_complete CHECK (
        (country_code IS NULL AND region_code IS NULL AND street_address IS NULL)
        OR
        (country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$'
            AND street_address IS NOT NULL AND btrim(street_address) <> ''
            AND (region_code IS NULL OR (
                region_code ~ '^[A-Z]{2}-[A-Z0-9]{1,3}$' AND left(region_code, 2) = country_code
            )))
    );
