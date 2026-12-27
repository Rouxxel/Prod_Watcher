ALTER TABLE public.warehouses
    ADD COLUMN address_status varchar(16) NOT NULL DEFAULT 'UNVERIFIED',
    ADD CONSTRAINT warehouses_address_status_valid CHECK (
        address_status = 'UNVERIFIED'
        OR (country_code IS NOT NULL AND address_status IN ('VERIFIED', 'REVIEW_REQUESTED'))
    );

-- Direct client writes from Supabase still follow the existing warehouse policies.
-- Protect the server-owned verdict and clear it when a client replaces the address.
CREATE FUNCTION public.guard_warehouse_address_status() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF TG_OP = 'INSERT' THEN
            NEW.address_status := 'UNVERIFIED';
        ELSIF (NEW.country_code, NEW.region_code, NEW.street_address)
                IS DISTINCT FROM (OLD.country_code, OLD.region_code, OLD.street_address) THEN
            NEW.address_status := 'UNVERIFIED';
        ELSE
            NEW.address_status := OLD.address_status;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_warehouse_address_status
    BEFORE INSERT OR UPDATE ON public.warehouses
    FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_address_status();
