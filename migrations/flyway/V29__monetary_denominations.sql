-- The pre-regional catalog displayed USD. Historical receipt denominations were never recorded.
ALTER TABLE public.products
    ADD COLUMN price_currency varchar(3) NOT NULL DEFAULT 'USD' CHECK (price_currency ~ '^[A-Z]{3}$'),
    ALTER COLUMN price TYPE numeric(14,4);

ALTER TABLE public.transactions
    ADD COLUMN currency varchar(3) CHECK (currency ~ '^[A-Z]{3}$'),
    ALTER COLUMN subtotal TYPE numeric(14,4),
    ALTER COLUMN tax TYPE numeric(14,4),
    ALTER COLUMN total TYPE numeric(14,4);
