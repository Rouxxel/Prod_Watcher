\set ON_ERROR_STOP on

-- Run before opening an isolated logical restore to traffic. Source XIDs and
-- snapshots do not describe transaction visibility in the restored cluster.
BEGIN;

LOCK TABLE public.inventory_report_cutoffs IN ACCESS EXCLUSIVE MODE;
DELETE FROM public.inventory_report_cutoffs;

ALTER TABLE public.stock_movements DISABLE TRIGGER stock_movement_report_xid;
UPDATE public.stock_movements SET report_xid = NULL WHERE report_xid IS NOT NULL;
ALTER TABLE public.stock_movements ENABLE TRIGGER stock_movement_report_xid;

ALTER TABLE public.shipment_resolutions DISABLE TRIGGER shipment_resolution_report_xid;
UPDATE public.shipment_resolutions SET report_xid = NULL WHERE report_xid IS NOT NULL;
ALTER TABLE public.shipment_resolutions ENABLE TRIGGER shipment_resolution_report_xid;

-- Archives taken before audit snapshot stamping (V41) lack this column.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.audit_entries'::regclass
          AND attname = 'report_xid' AND NOT attisdropped
    ) THEN
        ALTER TABLE public.audit_entries DISABLE TRIGGER audit_report_xid;
        UPDATE public.audit_entries SET report_xid = NULL WHERE report_xid IS NOT NULL;
        ALTER TABLE public.audit_entries ENABLE TRIGGER audit_report_xid;
    END IF;
END;
$$;

COMMIT;
