ALTER TABLE public.suppliers
    ADD COLUMN contact_name varchar(128),
    ADD COLUMN contact_email varchar(254),
    ADD COLUMN contact_phone varchar(64),
    ADD COLUMN payment_terms varchar(500),
    ADD COLUMN archived_at timestamp with time zone;
