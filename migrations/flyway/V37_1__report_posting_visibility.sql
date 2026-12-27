-- A database snapshot captures committed postings even when transactions finish out of order.
-- Existing rows predate every report. Adding a nullable column first avoids rewriting ledger history.
ALTER TABLE stock_movements ADD COLUMN report_xid xid8;
ALTER TABLE shipment_resolutions ADD COLUMN report_xid xid8;

-- All insertion paths, including authenticated SQL clients, get the actual posting transaction.
CREATE FUNCTION public.stamp_inventory_report_xid() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.report_xid := pg_current_xact_id();
    ELSE
        NEW.report_xid := OLD.report_xid;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_inventory_report_xid() FROM PUBLIC;
CREATE TRIGGER stock_movement_report_xid BEFORE INSERT OR UPDATE OF report_xid ON stock_movements
FOR EACH ROW EXECUTE FUNCTION public.stamp_inventory_report_xid();
CREATE TRIGGER shipment_resolution_report_xid BEFORE INSERT OR UPDATE OF report_xid ON shipment_resolutions
FOR EACH ROW EXECUTE FUNCTION public.stamp_inventory_report_xid();

CREATE TABLE inventory_report_cutoffs (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL REFERENCES ecosystems(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    posting_snapshot pg_snapshot NOT NULL,
    as_of timestamptz NOT NULL,
    business_day date NOT NULL,
    business_zone text NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT (CURRENT_TIMESTAMP + interval '24 hours')
);
CREATE INDEX inventory_report_cutoffs_expiry ON inventory_report_cutoffs(expires_at);
ALTER TABLE inventory_report_cutoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inventory_report_cutoffs FROM anon, authenticated;
