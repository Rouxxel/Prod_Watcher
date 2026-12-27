ALTER TABLE public.transactions
    ADD COLUMN payment jsonb,
    ADD CHECK (jsonb_typeof(payment) = 'object');

ALTER TABLE public.workspace_settings
    ADD COLUMN accepted_tender_currencies jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN tender_exchange_policy jsonb,
    ADD CHECK (jsonb_typeof(accepted_tender_currencies) = 'array'),
    ADD CHECK (jsonb_typeof(tender_exchange_policy) = 'object');
