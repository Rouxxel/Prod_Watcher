-- Existing movements precede every physical count. New positions are allocated after taking the
-- same product lock used to take the count snapshot, including for direct database inserts.
ALTER TABLE public.stock_movements ADD COLUMN ledger_position bigint;
CREATE SEQUENCE public.stock_movement_position_seq OWNED BY public.stock_movements.ledger_position;
CREATE FUNCTION public.assign_stock_movement_position() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.products WHERE id = NEW.product_id AND ecosystem_id = NEW.ecosystem_id FOR SHARE;
    NEW.ledger_position := nextval('public.stock_movement_position_seq');
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_stock_movement_position() FROM PUBLIC;
CREATE TRIGGER stock_movement_position BEFORE INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.assign_stock_movement_position();

CREATE TABLE stock_counts (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    product_id uuid NOT NULL REFERENCES products(id),
    warehouse_id uuid NOT NULL REFERENCES warehouses(id),
    started_by uuid NOT NULL REFERENCES profiles(id),
    started_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    baseline_quantity numeric NOT NULL,
    baseline_cutoff bigint NOT NULL,
    finished_by uuid REFERENCES profiles(id),
    finished_at timestamp with time zone,
    reviewed_cutoff bigint,
    expected_quantity numeric,
    counted_quantity numeric CHECK (counted_quantity >= 0),
    reason varchar(240),
    adjustment_id uuid UNIQUE REFERENCES stock_movements(id),
    CHECK ((finished_at IS NULL AND finished_by IS NULL AND reviewed_cutoff IS NULL AND
            expected_quantity IS NULL AND counted_quantity IS NULL AND reason IS NULL AND adjustment_id IS NULL)
        OR (finished_at IS NOT NULL AND finished_by IS NOT NULL AND reviewed_cutoff >= baseline_cutoff AND
            reviewed_cutoff IS NOT NULL AND expected_quantity IS NOT NULL AND counted_quantity IS NOT NULL AND
            reason IS NOT NULL AND length(trim(reason)) > 0 AND
            ((counted_quantity = expected_quantity) = (adjustment_id IS NULL))))
);
CREATE INDEX stock_counts_history_idx ON stock_counts(ecosystem_id, started_at DESC, id);
ALTER TABLE public.stock_counts ENABLE ROW LEVEL SECURITY;
