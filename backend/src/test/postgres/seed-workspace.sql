INSERT INTO public.ecosystems (id, name)
VALUES ('00000000-0000-4000-a000-000000000001', 'Migration fixture');

INSERT INTO public.workspace_settings (id, ecosystem_id, business_name, tax_rate, receipt_footer)
VALUES ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000001',
        'Market fixture', 0.075, 'Fixture receipt');

INSERT INTO auth.users (id, email)
VALUES ('00000000-0000-4000-a000-000000000003', 'cashier@fixture.invalid');

UPDATE public.profiles SET ecosystem_id = '00000000-0000-4000-a000-000000000001'
WHERE id = '00000000-0000-4000-a000-000000000003';

INSERT INTO public.warehouses (id, ecosystem_id, name, location)
VALUES ('00000000-0000-4000-a000-000000000004', '00000000-0000-4000-a000-000000000001', 'Market', 'Main');

INSERT INTO public.products (id, ecosystem_id, default_warehouse_id, name, sku, category, price)
VALUES ('00000000-0000-4000-a000-000000000005', '00000000-0000-4000-a000-000000000001',
        '00000000-0000-4000-a000-000000000004', 'Fixture', 'MIGRATION-FIXTURE', 'General', 9999999999.99);

INSERT INTO public.stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
VALUES ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000005',
        '00000000-0000-4000-a000-000000000003', 'IN', 8, '00000000-0000-4000-a000-000000000004', 'Fixture supplier');

INSERT INTO public.transactions (id, ecosystem_id, cashier_id, items, subtotal, tax, total)
VALUES ('00000000-0000-4000-a000-000000000006', '00000000-0000-4000-a000-000000000001',
        '00000000-0000-4000-a000-000000000003', '[{"sku":"MIGRATION-FIXTURE","qty":1,"unitPrice":9.87}]',
        9.87, 1.58, 11.45);

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-a000-000000000003', 'admin');
INSERT INTO auth.users (id, email)
VALUES ('00000000-0000-4000-a000-000000000071','manager@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '00000000-0000-4000-a000-000000000001'
WHERE id = '00000000-0000-4000-a000-000000000071';
INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-a000-000000000071', 'warehouse_manager');
