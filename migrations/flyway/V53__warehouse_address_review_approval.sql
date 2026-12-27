ALTER TABLE public.warehouses
    DROP CONSTRAINT warehouses_address_status_valid,
    ADD CONSTRAINT warehouses_address_status_valid CHECK (
        address_status = 'UNVERIFIED'
        OR (country_code IS NOT NULL AND address_status IN ('VERIFIED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED'))
    );
