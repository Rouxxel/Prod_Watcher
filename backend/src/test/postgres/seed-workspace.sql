INSERT INTO public.ecosystems (id, name)
VALUES ('00000000-0000-4000-a000-000000000001', 'Migration fixture');

INSERT INTO public.workspace_settings (id, ecosystem_id, business_name, tax_rate, receipt_footer)
VALUES ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000001',
        'Market fixture', 0.075, 'Fixture receipt');
