DO $$
BEGIN
    IF (SELECT count(*) FROM public.flyway_schema_history
        WHERE version IN ('26', '27', '28', '29', '30', '31', '32', '33', '34', '34.1', '35', '36', '37', '37.1', '39', '40', '41', '42') AND success AND checksum IS NOT NULL) <> 18 THEN
        RAISE EXCEPTION 'Expected successful V26 through V42 migrations';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '37') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '36') OR
       to_regclass('public.idx_products_workspace_name_id') IS NULL OR
       to_regclass('public.idx_products_workspace_sku_id') IS NULL THEN
        RAISE EXCEPTION 'Expected catalog indexes to follow shipment migration';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '37.1') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '37') OR
       to_regclass('public.inventory_report_cutoffs_expiry') IS NULL THEN
        RAISE EXCEPTION 'Expected report cutoffs to follow catalog indexes';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '39') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '37.1') OR
       EXISTS (SELECT FROM public.tax_rates) OR EXISTS (SELECT FROM public.tax_categories) THEN
        RAISE EXCEPTION 'Expected empty workspace tax schedules after the cutoff migration';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '40') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '39') THEN
        RAISE EXCEPTION 'Expected tender migration to follow tax categories';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '41') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '40') OR
       NOT EXISTS (SELECT FROM pg_trigger
                   WHERE tgrelid = 'public.audit_entries'::regclass AND tgname = 'audit_report_xid' AND tgenabled = 'O') THEN
        RAISE EXCEPTION 'Expected audit posting visibility after the tender migration';
    END IF;

    IF (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '42') <=
       (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '41') OR
       to_regclass('public.external_sale_references') IS NULL OR EXISTS (SELECT FROM public.external_sale_references) THEN
        RAISE EXCEPTION 'Expected empty external sale references after audit posting visibility';
    END IF;

    IF EXISTS (SELECT FROM public.warehouse_assignments) THEN
        RAISE EXCEPTION 'Existing employees must start without assigned sites';
    END IF;

    IF NOT EXISTS (SELECT FROM public.workspace_settings w JOIN public.ecosystems e ON e.id = w.ecosystem_id
                   WHERE e.name = 'Migration fixture' AND w.business_name = 'Market fixture'
                     AND w.id = '00000000-0000-4000-a000-000000000002'
                     AND sales_enabled AND business_country IS NULL
                     AND base_currency IS NULL AND business_time_zone IS NULL
                     AND accepted_tender_currencies = '[]'::jsonb AND tender_exchange_policy IS NULL) THEN
        RAISE EXCEPTION 'Fixture workspace lost its regional defaults';
    END IF;
    IF NOT EXISTS (SELECT FROM public.products WHERE sku = 'MIGRATION-FIXTURE'
                   AND tax_category_code IS NULL AND price_convention IS NULL
                   AND price = 9999999999.99 AND price_currency = 'USD')
       OR NOT EXISTS (SELECT FROM public.transactions WHERE id = '00000000-0000-4000-a000-000000000006'
                      AND currency IS NULL AND payment IS NULL AND subtotal = 9.87 AND tax = 1.58 AND total = 11.45
                      AND items = '[{"sku":"MIGRATION-FIXTURE","qty":1,"unitPrice":9.87}]'::jsonb) THEN
        RAISE EXCEPTION 'Legacy monetary data changed';
    END IF;
    IF NOT EXISTS (SELECT FROM public.products WHERE id = '00000000-0000-4000-a000-000000000005'
                   AND base_unit = 'PIECE' AND quantity_precision = 0 AND units_per_case IS NULL)
       OR EXISTS (SELECT FROM public.product_barcodes WHERE product_id = '00000000-0000-4000-a000-000000000005')
       OR NOT EXISTS (SELECT FROM public.inventory_balances WHERE product_id = '00000000-0000-4000-a000-000000000005'
                      AND warehouse_id = '00000000-0000-4000-a000-000000000004' AND quantity = 8) THEN
        RAISE EXCEPTION 'Legacy catalog or stock changed';
    END IF;
END $$;

SELECT entity_label FROM public.audit_entries LIMIT 0;
SELECT language FROM public.profiles LIMIT 0;
