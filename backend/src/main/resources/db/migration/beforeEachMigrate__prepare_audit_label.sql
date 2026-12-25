-- V17 backfills a label that historical installations already had.
-- Supply it at the same point on a fresh install or a retry from V16.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "${flyway:defaultSchema}"."${flyway:table}" WHERE version = '16' AND success)
       AND NOT EXISTS (SELECT 1 FROM "${flyway:defaultSchema}"."${flyway:table}" WHERE version = '17' AND success)
    THEN
        ALTER TABLE public.audit_entries ADD COLUMN IF NOT EXISTS entity_label text;
    END IF;
END;
$$;
