DO $$
BEGIN
    IF (SELECT count(*) FROM public.flyway_schema_history
        WHERE version IN ('26', '27', '28') AND success AND checksum IS NOT NULL) <> 3 THEN
        RAISE EXCEPTION 'Expected successful V26, V27 and V28 migrations';
    END IF;

    IF NOT EXISTS (SELECT FROM public.workspace_settings w JOIN public.ecosystems e ON e.id = w.ecosystem_id
                   WHERE e.name = 'Migration fixture' AND w.business_name = 'Market fixture'
                     AND w.id = '00000000-0000-4000-a000-000000000002'
                     AND sales_enabled AND business_country IS NULL
                     AND base_currency IS NULL AND business_time_zone IS NULL) THEN
        RAISE EXCEPTION 'Fixture workspace lost its regional defaults';
    END IF;
END $$;

SELECT entity_label FROM public.audit_entries LIMIT 0;
SELECT language FROM public.profiles LIMIT 0;
