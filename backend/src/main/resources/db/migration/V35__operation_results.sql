CREATE TABLE operation_results (
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id),
    operation_key uuid NOT NULL,
    actor_id uuid NOT NULL,
    kind varchar(24) NOT NULL,
    request_hash char(64) NOT NULL,
    response_json text,
    created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ecosystem_id, operation_key)
);
ALTER TABLE public.operation_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operation_results FROM anon, authenticated;

-- Direct ledger withdrawals take the same SKU lock as API checkout before checking availability.
CREATE FUNCTION public.guard_stock_withdrawal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    available numeric;
BEGIN
    PERFORM 1 FROM public.products
     WHERE id = NEW.product_id AND ecosystem_id = NEW.ecosystem_id FOR UPDATE;
    SELECT quantity INTO available FROM public.inventory_balances
     WHERE ecosystem_id = NEW.ecosystem_id AND product_id = NEW.product_id
       AND warehouse_id = NEW.from_warehouse_id;
    IF COALESCE(available, 0) < NEW.qty THEN
        RAISE EXCEPTION 'Insufficient stock' USING ERRCODE = '23514', CONSTRAINT = 'sufficient_stock_for_withdrawal';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_stock_withdrawal() FROM PUBLIC;
CREATE TRIGGER check_stock_withdrawal BEFORE INSERT ON public.stock_movements
FOR EACH ROW WHEN (NEW.from_warehouse_id IS NOT NULL)
EXECUTE FUNCTION public.guard_stock_withdrawal();
