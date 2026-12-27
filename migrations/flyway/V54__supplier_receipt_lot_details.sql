ALTER TABLE public.supplier_receipt_lines
    ADD COLUMN lot_code varchar(128),
    ADD COLUMN expiry_date date;
