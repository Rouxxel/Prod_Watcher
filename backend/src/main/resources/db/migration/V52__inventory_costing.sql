-- Serialize the upgrade with stock posting before establishing the unknown opening pool.
LOCK TABLE public.stock_movements IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.inventory_cost_methods (
    ecosystem_id uuid PRIMARY KEY REFERENCES public.ecosystems(id),
    method text NOT NULL CHECK (method IN ('WEIGHTED_AVERAGE', 'FIFO'))
);

-- Written by trusted services before Hibernate inserts the linked movement. Direct stock ledger
-- inserts have no reviewed metadata and still update quantities and cost pools in the same transaction.
CREATE TABLE public.inventory_cost_inputs (
    movement_id uuid PRIMARY KEY REFERENCES public.stock_movements(id) DEFERRABLE INITIALLY DEFERRED,
    transaction_id uuid REFERENCES public.transactions(id) DEFERRABLE INITIALLY DEFERRED,
    line_index integer CHECK (line_index >= 0),
    sale boolean NOT NULL DEFAULT false,
    source_movement_id uuid REFERENCES public.stock_movements(id),
    source_offset numeric(13,3) NOT NULL DEFAULT 0 CHECK (source_offset >= 0),
    unit_cost numeric(18,6) CHECK (unit_cost >= 0),
    currency varchar(3) CHECK (currency ~ '^[A-Z]{3}$'),
    CHECK ((unit_cost IS NULL) = (currency IS NULL)),
    CHECK ((transaction_id IS NULL) = (line_index IS NULL)),
    CHECK (NOT sale OR (transaction_id IS NOT NULL AND source_movement_id IS NULL)),
    CHECK (source_offset = 0 OR source_movement_id IS NOT NULL)
);
CREATE UNIQUE INDEX inventory_cost_input_transaction_line_idx
    ON public.inventory_cost_inputs(transaction_id, line_index, sale) WHERE transaction_id IS NOT NULL;

CREATE TABLE public.inventory_cost_layers (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ecosystem_id uuid NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    -- Null currencies identify unknown quantities. Negative historical balances are unknown debt.
    currency varchar(3),
    quantity numeric NOT NULL CHECK (quantity <> 0 AND (quantity > 0 OR currency IS NULL)),
    amount numeric,
    average_pool boolean NOT NULL,
    CHECK ((currency IS NULL) = (amount IS NULL)),
    CHECK (amount >= 0)
);
CREATE INDEX inventory_cost_layer_site_idx
    ON public.inventory_cost_layers(ecosystem_id, product_id, warehouse_id, id);
CREATE UNIQUE INDEX inventory_cost_layer_average_idx
    ON public.inventory_cost_layers(ecosystem_id, product_id, warehouse_id, currency) NULLS NOT DISTINCT
    WHERE average_pool;
CREATE UNIQUE INDEX inventory_cost_layer_debt_idx
    ON public.inventory_cost_layers(ecosystem_id, product_id, warehouse_id) WHERE quantity < 0;

-- Every post-upgrade movement freezes its method. Withdrawals also freeze their ordered allocation.
CREATE TABLE public.inventory_cost_bookings (
    movement_id uuid PRIMARY KEY REFERENCES public.stock_movements(id),
    ecosystem_id uuid NOT NULL,
    method text NOT NULL CHECK (method IN ('WEIGHTED_AVERAGE', 'FIFO'))
);
CREATE INDEX inventory_cost_booking_tenant_idx ON public.inventory_cost_bookings(ecosystem_id);
CREATE TABLE public.inventory_cost_parts (
    movement_id uuid NOT NULL REFERENCES public.inventory_cost_bookings(movement_id),
    part integer NOT NULL,
    currency varchar(3),
    quantity numeric NOT NULL CHECK (quantity > 0),
    amount numeric CHECK (amount >= 0),
    CHECK ((currency IS NULL) = (amount IS NULL)),
    PRIMARY KEY (movement_id, part)
);

ALTER TABLE public.inventory_cost_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_layers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_cost_methods, public.inventory_cost_inputs, public.inventory_cost_layers,
    public.inventory_cost_bookings, public.inventory_cost_parts FROM PUBLIC, anon, authenticated;

INSERT INTO public.inventory_cost_layers (ecosystem_id, product_id, warehouse_id, quantity, average_pool)
SELECT ecosystem_id, product_id, warehouse_id, quantity, true FROM public.inventory_balances WHERE quantity <> 0;

-- The same product lock serializes every stock insert, including direct inbound writes and
-- return postings. Withdrawal checks already acquire this lock before reading stock.
CREATE OR REPLACE FUNCTION public.assign_stock_movement_position() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.products WHERE id = NEW.product_id AND ecosystem_id = NEW.ecosystem_id FOR UPDATE;
    NEW.ledger_position := nextval('public.stock_movement_position_seq');
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.put_inventory_cost(
    tenant uuid, product uuid, site uuid, denomination varchar, qty numeric, value numeric, weighted boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    debt record;
    remaining numeric := qty;
BEGIN
    SELECT id, quantity INTO debt FROM public.inventory_cost_layers
    WHERE ecosystem_id = tenant AND product_id = product AND warehouse_id = site AND quantity < 0;
    IF FOUND THEN
        remaining := greatest(0, qty + debt.quantity);
        IF qty + debt.quantity >= 0 THEN
            DELETE FROM public.inventory_cost_layers WHERE id = debt.id;
        ELSE
            UPDATE public.inventory_cost_layers SET quantity = quantity + qty WHERE id = debt.id;
        END IF;
        value := round((value * remaining)::numeric(100,36) / qty, 18);
    END IF;
    IF remaining = 0 THEN RETURN; END IF;

    INSERT INTO public.inventory_cost_layers (ecosystem_id, product_id, warehouse_id, currency, quantity, amount, average_pool)
    VALUES (tenant, product, site, denomination, remaining, value, weighted)
    ON CONFLICT (ecosystem_id, product_id, warehouse_id, currency) WHERE average_pool
    DO UPDATE SET quantity = inventory_cost_layers.quantity + excluded.quantity,
                  amount = inventory_cost_layers.amount + excluded.amount;
END;
$$;
REVOKE ALL ON FUNCTION public.put_inventory_cost(uuid, uuid, uuid, varchar, numeric, numeric, boolean) FROM PUBLIC;

CREATE FUNCTION public.book_inventory_cost() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    inputs public.inventory_cost_inputs%ROWTYPE;
    method text;
    weighted boolean;
    layer record;
    part record;
    available numeric;
    processed numeric := 0;
    allocated numeric := 0;
    portion numeric;
    value numeric;
    part_no integer := 0;
    stop_at numeric;
    source_offset numeric := 0;
    source_id uuid;
    source_qty numeric;
BEGIN
    -- Method changes take the exclusive form of this lock in a separate statement before checking
    -- for bookings. The method remains fixed from the first post-upgrade movement.
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('inventory-cost:' || NEW.ecosystem_id::text, 0));
    SELECT m.method INTO method FROM public.inventory_cost_methods m WHERE m.ecosystem_id = NEW.ecosystem_id;
    method := coalesce(method, 'WEIGHTED_AVERAGE');
    weighted := method = 'WEIGHTED_AVERAGE';
    SELECT * INTO inputs FROM public.inventory_cost_inputs WHERE movement_id = NEW.id;

    INSERT INTO public.inventory_cost_bookings VALUES (NEW.id, NEW.ecosystem_id, method);
    IF NEW.from_warehouse_id IS NOT NULL THEN
        SELECT coalesce(sum(quantity), 0) INTO available FROM public.inventory_cost_layers
        WHERE ecosystem_id = NEW.ecosystem_id AND product_id = NEW.product_id
          AND warehouse_id = NEW.from_warehouse_id AND quantity > 0;
        IF available < NEW.qty THEN
            RAISE EXCEPTION 'Inventory cost quantity does not reconcile with the stock ledger'
                USING ERRCODE = '23514', CONSTRAINT = 'inventory_cost_quantity_reconciles';
        END IF;
        FOR layer IN
            SELECT id, currency, quantity, amount FROM public.inventory_cost_layers
            WHERE ecosystem_id = NEW.ecosystem_id AND product_id = NEW.product_id
              AND warehouse_id = NEW.from_warehouse_id AND quantity > 0 ORDER BY id
        LOOP
            EXIT WHEN allocated = NEW.qty;
            IF weighted THEN
                -- Round cumulative quantities so that the parts always add back to the withdrawal.
                processed := processed + layer.quantity;
                portion := round((NEW.qty * processed)::numeric(100,36) / available, 18) - allocated;
            ELSE
                portion := least(layer.quantity, NEW.qty - allocated);
            END IF;
            IF portion = 0 THEN CONTINUE; END IF;
            value := CASE WHEN portion = layer.quantity THEN layer.amount
                          ELSE round((layer.amount * portion)::numeric(100,36) / layer.quantity, 18) END;
            part_no := part_no + 1;
            INSERT INTO public.inventory_cost_parts VALUES (NEW.id, part_no, layer.currency, portion, value);
            IF portion = layer.quantity THEN
                DELETE FROM public.inventory_cost_layers WHERE id = layer.id;
            ELSE
                UPDATE public.inventory_cost_layers SET quantity = quantity - portion, amount = amount - value
                WHERE id = layer.id;
            END IF;
            allocated := allocated + portion;
        END LOOP;
    END IF;

    IF NEW.to_warehouse_id IS NULL THEN RETURN NEW; END IF;

    IF NEW.from_warehouse_id IS NOT NULL THEN
        source_id := NEW.id;
    ELSE
        source_id := inputs.source_movement_id;
        source_offset := coalesce(inputs.source_offset, 0);
    END IF;
    IF source_id IS NULL THEN
        PERFORM public.put_inventory_cost(NEW.ecosystem_id, NEW.product_id, NEW.to_warehouse_id,
            inputs.currency, NEW.qty, inputs.unit_cost * NEW.qty, weighted);
        RETURN NEW;
    END IF;

    stop_at := source_offset + NEW.qty;
    SELECT m.qty INTO source_qty FROM public.stock_movements m
    JOIN public.inventory_cost_bookings b ON b.movement_id = m.id AND b.method = 'WEIGHTED_AVERAGE'
    WHERE m.id = source_id AND m.ecosystem_id = NEW.ecosystem_id AND m.product_id = NEW.product_id;

    -- Weighted dispatches are homogeneous pools. Each partial receipt carries its proportional
    -- share of every part. Taking differences of cumulative shares preserves the dispatch value.
    IF source_qty IS NOT NULL AND stop_at <= source_qty THEN
        allocated := 0;
        FOR part IN
            SELECT p.currency, p.quantity, p.amount,
                row_number() OVER (ORDER BY p.quantity DESC, p.part DESC) = 1 AS remainder
            FROM public.inventory_cost_parts p WHERE p.movement_id = source_id
            ORDER BY p.quantity, p.part
        LOOP
            portion := CASE WHEN part.remainder THEN NEW.qty - allocated
                ELSE round((part.quantity * stop_at)::numeric(100,36) / source_qty, 18)
                    - round((part.quantity * source_offset)::numeric(100,36) / source_qty, 18) END;
            IF portion <= 0 THEN CONTINUE; END IF;
            value := round((part.amount * stop_at)::numeric(100,36) / source_qty, 18)
                - round((part.amount * source_offset)::numeric(100,36) / source_qty, 18);
            PERFORM public.put_inventory_cost(NEW.ecosystem_id, NEW.product_id, NEW.to_warehouse_id,
                part.currency, portion, value, weighted);
            allocated := allocated + portion;
        END LOOP;
        IF allocated = NEW.qty THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'Weighted inventory cost source quantity does not reconcile'
            USING ERRCODE = '23514', CONSTRAINT = 'inventory_cost_source_quantity_reconciles';
    END IF;

    -- FIFO shipments receive a window in dispatch order, including any quantity consumed by
    -- earlier losses. Refunds and immediate transfers receive the entire original allocation.
    processed := 0;
    allocated := 0;
    FOR part IN
        SELECT p.currency, p.quantity, p.amount FROM public.inventory_cost_parts p
        JOIN public.stock_movements m ON m.id = p.movement_id
        WHERE p.movement_id = source_id AND m.ecosystem_id = NEW.ecosystem_id AND m.product_id = NEW.product_id
        ORDER BY p.part
    LOOP
        EXIT WHEN processed >= stop_at;
        portion := least(processed + part.quantity, stop_at) - greatest(processed, source_offset);
        IF portion > 0 THEN
            -- Differences of cumulative values preserve every booked amount across partial receipts.
            value := round((part.amount * least(part.quantity, stop_at - processed))::numeric(100,36) / part.quantity, 18)
                - round((part.amount * greatest(0, source_offset - processed))::numeric(100,36) / part.quantity, 18);
            PERFORM public.put_inventory_cost(NEW.ecosystem_id, NEW.product_id, NEW.to_warehouse_id,
                part.currency, portion, value, weighted);
            allocated := allocated + portion;
        END IF;
        processed := processed + part.quantity;
    END LOOP;
    IF allocated < NEW.qty THEN
        -- A pre-upgrade source has no allocation. Its returned or received quantity is unknown.
        IF EXISTS (SELECT 1 FROM public.inventory_cost_bookings b WHERE b.movement_id = source_id) THEN
            RAISE EXCEPTION 'Inventory cost source quantity does not reconcile'
                USING ERRCODE = '23514', CONSTRAINT = 'inventory_cost_source_quantity_reconciles';
        END IF;
        PERFORM public.put_inventory_cost(NEW.ecosystem_id, NEW.product_id, NEW.to_warehouse_id,
            NULL, NEW.qty - allocated, NULL, weighted);
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.book_inventory_cost() FROM PUBLIC;
CREATE TRIGGER stock_movement_cost AFTER INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.book_inventory_cost();
