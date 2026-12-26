BEGIN;

DO $$
DECLARE
    workspace uuid := '00000000-0000-4000-a000-000000000001';
    other_workspace uuid := gen_random_uuid();
    sku_id uuid := '00000000-0000-4000-a000-000000000005';
BEGIN
    INSERT INTO public.ecosystems (id, name) VALUES (other_workspace, 'Tax fixture');
    INSERT INTO public.tax_categories (ecosystem_id, code) VALUES (workspace, 'sample'), (other_workspace, 'other');
    INSERT INTO public.tax_rates (ecosystem_id, category_code, effective_from, rate, exempt)
        VALUES (workspace, 'sample', '2030-01-01T00:00:00Z', 0.035, false);
    UPDATE public.products SET tax_category_code = 'sample', price_convention = 'GROSS' WHERE id = sku_id;

    BEGIN
        UPDATE public.products SET tax_category_code = 'other' WHERE id = sku_id;
        RAISE EXCEPTION 'Product accepted a category owned by another workspace';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.tax_rates (ecosystem_id, category_code, effective_from, rate, exempt)
            VALUES (workspace, 'sample', '2030-02-01T00:00:00Z', 0.1, true);
        RAISE EXCEPTION 'Exemption accepted a nonzero rate';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF NOT EXISTS (SELECT FROM public.transactions WHERE id = '00000000-0000-4000-a000-000000000006'
                   AND tax = 1.58 AND total = 11.45
                   AND items = '[{"sku":"MIGRATION-FIXTURE","qty":1,"unitPrice":9.87}]'::jsonb) THEN
        RAISE EXCEPTION 'Catalog classification changed a historical receipt';
    END IF;
END $$;

ROLLBACK;
