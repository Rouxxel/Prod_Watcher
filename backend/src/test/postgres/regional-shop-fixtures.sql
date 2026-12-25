-- Synthetic shop inputs. Roll back the ledger rows after checking the migrated schema.
BEGIN;

DO $$
DECLARE
    shop record;
    workspace_id uuid;
    site_id uuid;
    operator_id uuid;
    item_id uuid;
    balance integer;
    variance integer;
BEGIN
    FOR shop IN
        SELECT * FROM (VALUES
            ('Berlin Fixture Shop', 'Berlin', 'DE-COFFEE', 'Coffee', 'EUR', 48, 47, -1),
            ('Tienda de prueba Caracas', 'Caracas', 'VE-RICE', 'Arroz', 'USD', 10, 11, 1)
        ) AS cases(site, city, sku, item, currency, received, counted, expected_variance)
    LOOP
        INSERT INTO public.ecosystems (name) VALUES (shop.site) RETURNING id INTO workspace_id;
        INSERT INTO public.warehouses (ecosystem_id, name, location)
        VALUES (workspace_id, shop.site, shop.city) RETURNING id INTO site_id;

        operator_id := gen_random_uuid();
        INSERT INTO auth.users (id, email) VALUES (operator_id, shop.sku || '@fixture.invalid');
        UPDATE public.profiles SET ecosystem_id = workspace_id WHERE id = operator_id;

        INSERT INTO public.products (ecosystem_id, default_warehouse_id, sku, name, category, price, price_currency)
        VALUES (workspace_id, site_id, shop.sku, shop.item, 'General', 10, shop.currency)
        RETURNING id INTO item_id;

        INSERT INTO public.stock_movements
            (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
        VALUES (workspace_id, item_id, operator_id, 'IN', shop.received, site_id, 'Synthetic supplier');
        SELECT quantity INTO balance FROM public.inventory_balances
        WHERE ecosystem_id = workspace_id AND product_id = item_id AND warehouse_id = site_id;
        variance := shop.counted - balance;
        IF variance IS DISTINCT FROM shop.expected_variance THEN
            RAISE EXCEPTION '% expected variance %, obtained %', shop.sku, shop.expected_variance, variance;
        END IF;

        -- Post a regular manual adjustment for the observed whole-piece difference.
        INSERT INTO public.stock_movements
            (ecosystem_id, product_id, user_id, type, qty, from_warehouse_id, to_warehouse_id, note)
        VALUES (workspace_id, item_id, operator_id, 'ADJUSTMENT', abs(variance),
                CASE WHEN variance < 0 THEN site_id END,
                CASE WHEN variance > 0 THEN site_id END, 'Synthetic recount');
        SELECT quantity INTO balance FROM public.inventory_balances
        WHERE ecosystem_id = workspace_id AND product_id = item_id AND warehouse_id = site_id;
        IF balance IS DISTINCT FROM shop.counted THEN
            RAISE EXCEPTION '% expected stock %, obtained %', shop.sku, shop.counted, balance;
        END IF;
    END LOOP;
END $$;

-- Reference arithmetic for proposed sales behavior. These examples do not post a sale.
DO $$
DECLARE
    gross_eur numeric;
    tax_eur numeric;
    due_usd constant numeric := 10;
    paid_usd constant numeric := 4;
    paid_ves constant numeric := 350;
    ves_per_usd constant numeric := 50;
    change_ves numeric;
BEGIN
    SELECT sum(gross), sum(gross - round(gross / (1 + rate), 2))
    INTO gross_eur, tax_eur
    FROM (VALUES (11.90, 0.19), (10.70, 0.07)) AS basket(gross, rate);
    IF gross_eur IS DISTINCT FROM 22.60 OR tax_eur IS DISTINCT FROM 2.60 THEN
        RAISE EXCEPTION 'German basket expected EUR 22.60 gross and EUR 2.60 tax';
    END IF;

    change_ves := paid_ves - (due_usd - paid_usd) * ves_per_usd;
    IF change_ves <> 50 OR paid_ves - change_ves <> 300 THEN
        RAISE EXCEPTION 'Venezuelan basket expected VES 50 change and VES 300 retained';
    END IF;
END $$;

ROLLBACK;
