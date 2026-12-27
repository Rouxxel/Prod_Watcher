-- Capture audit posting visibility using the same cutoff as the inventory ledger.
ALTER TABLE audit_entries ADD COLUMN report_xid xid8;
CREATE TRIGGER audit_report_xid BEFORE INSERT OR UPDATE OF report_xid ON audit_entries
FOR EACH ROW EXECUTE FUNCTION public.stamp_inventory_report_xid();
