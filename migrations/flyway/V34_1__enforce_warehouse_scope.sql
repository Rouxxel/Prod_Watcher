-- Capture the sites associated with an audit event. Unattributed history remains visible to admins.
CREATE TABLE public.audit_warehouse_sites (
    ecosystem_id uuid NOT NULL REFERENCES public.ecosystems(id),
    audit_id uuid NOT NULL REFERENCES public.audit_entries(id) ON DELETE CASCADE,
    warehouse_id uuid NOT NULL,
    PRIMARY KEY (audit_id, warehouse_id)
);
CREATE INDEX audit_warehouse_sites_scope ON public.audit_warehouse_sites(ecosystem_id, warehouse_id, audit_id);
ALTER TABLE public.audit_warehouse_sites ENABLE ROW LEVEL SECURITY;
INSERT INTO public.audit_warehouse_sites (ecosystem_id, audit_id, warehouse_id)
SELECT DISTINCT a.ecosystem_id, a.id, site.id FROM public.audit_entries a
JOIN public.stock_movements m ON a.entity = 'movement' AND m.id = a.entity_id AND m.ecosystem_id = a.ecosystem_id
CROSS JOIN LATERAL (VALUES (m.from_warehouse_id),(m.to_warehouse_id)) site(id)
WHERE site.id IS NOT NULL
UNION
SELECT a.ecosystem_id, a.id, a.entity_id FROM public.audit_entries a WHERE a.entity = 'warehouse' AND a.entity_id IS NOT NULL
UNION
SELECT a.ecosystem_id, a.id, c.warehouse_id FROM public.audit_entries a JOIN public.stock_counts c
ON a.entity = 'stock_count' AND c.id = a.entity_id AND c.ecosystem_id = a.ecosystem_id
UNION
SELECT a.ecosystem_id, a.id, m.to_warehouse_id FROM public.audit_entries a JOIN public.opening_import_rows r
ON a.entity = 'opening_import' AND r.import_key = a.entity_id AND r.ecosystem_id = a.ecosystem_id
JOIN public.stock_movements m ON m.id = r.movement_id WHERE m.to_warehouse_id IS NOT NULL;

-- Backfill sale event attribution only when every line carries an original workspace warehouse.
INSERT INTO public.audit_warehouse_sites(ecosystem_id, audit_id, warehouse_id)
SELECT DISTINCT t.ecosystem_id, a.id, w.id FROM public.audit_entries a
JOIN public.transactions t ON a.entity = 'transaction' AND a.entity_id = t.id AND a.ecosystem_id = t.ecosystem_id
CROSS JOIN LATERAL jsonb_array_elements(t.items) line
JOIN public.warehouses w ON w.ecosystem_id = t.ecosystem_id AND w.id::text = line->>'warehouseId'
WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t.items) other_line
                  WHERE NOT EXISTS (SELECT 1 FROM public.warehouses other_w
                                    WHERE other_w.ecosystem_id = t.ecosystem_id AND other_w.id::text = other_line->>'warehouseId'));

-- Backend-only maintenance functions must not serve as client-side operational routes.
REVOKE EXECUTE ON FUNCTION public.seed_demo_activity(), public.bootstrap_assign_admin(uuid) FROM PUBLIC, anon, authenticated;

-- Existing role and tenant policies still apply. These additional policies restrict their results by site.
CREATE FUNCTION public.can_access_warehouse(tenant uuid, site uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT tenant = public.current_user_ecosystem_id() AND public.is_active_user(auth.uid()) AND
        (public.has_role(auth.uid(), 'admin') OR EXISTS (SELECT 1 FROM public.warehouse_assignments a
         WHERE a.ecosystem_id = tenant AND a.user_id = auth.uid() AND a.warehouse_id = site))
$$;
REVOKE ALL ON FUNCTION public.can_access_warehouse(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_warehouse(uuid, uuid) TO authenticated, service_role;
CREATE POLICY warehouse_scope ON public.warehouses AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_access_warehouse(ecosystem_id, id)) WITH CHECK (public.can_access_warehouse(ecosystem_id, id));
CREATE POLICY product_scope ON public.products AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_access_warehouse(ecosystem_id, default_warehouse_id))
    WITH CHECK (public.can_access_warehouse(ecosystem_id, default_warehouse_id));
CREATE POLICY movement_scope ON public.stock_movements AS RESTRICTIVE FOR ALL TO authenticated
    USING ((from_warehouse_id IS NULL OR public.can_access_warehouse(ecosystem_id, from_warehouse_id))
       AND (to_warehouse_id IS NULL OR public.can_access_warehouse(ecosystem_id, to_warehouse_id)))
    WITH CHECK ((from_warehouse_id IS NULL OR public.can_access_warehouse(ecosystem_id, from_warehouse_id))
       AND (to_warehouse_id IS NULL OR public.can_access_warehouse(ecosystem_id, to_warehouse_id)));
CREATE FUNCTION public.can_read_sale_sites(tenant uuid, lines jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT public.can_access_warehouse(tenant, NULL) OR (jsonb_array_length(lines) > 0 AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(lines) line WHERE NOT EXISTS (
            SELECT 1 FROM public.warehouse_assignments a WHERE a.ecosystem_id = tenant AND a.user_id = auth.uid()
            AND a.warehouse_id::text = line->>'warehouseId')))
$$;
REVOKE ALL ON FUNCTION public.can_read_sale_sites(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_sale_sites(uuid, jsonb) TO authenticated, service_role;
CREATE POLICY transaction_scope ON public.transactions AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.can_read_sale_sites(ecosystem_id, items)) WITH CHECK (public.can_read_sale_sites(ecosystem_id, items));
CREATE FUNCTION public.can_read_audit_sites(tenant uuid, audit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT public.can_access_warehouse(tenant, NULL) OR EXISTS (
        SELECT 1 FROM public.audit_warehouse_sites s LEFT JOIN public.warehouse_assignments a
        ON a.ecosystem_id = s.ecosystem_id AND a.warehouse_id = s.warehouse_id AND a.user_id = auth.uid()
        WHERE s.ecosystem_id = tenant AND s.audit_id = audit GROUP BY s.audit_id
        HAVING count(*) = count(a.warehouse_id))
$$;
REVOKE ALL ON FUNCTION public.can_read_audit_sites(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_audit_sites(uuid, uuid) TO authenticated, service_role;
CREATE POLICY audit_scope ON public.audit_entries AS RESTRICTIVE FOR SELECT TO authenticated
    USING (public.can_read_audit_sites(ecosystem_id,id));

CREATE FUNCTION public.authenticated_site_balances()
RETURNS TABLE(ecosystem_id uuid, product_id uuid, warehouse_id uuid, quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
SELECT
    sm.ecosystem_id,
    sm.product_id,
    sm.warehouse_id,
    SUM(sm.delta) AS quantity
FROM (
    SELECT ecosystem_id, product_id, to_warehouse_id AS warehouse_id, qty AS delta
    FROM public.stock_movements
    WHERE type = 'IN'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'OUT'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND from_warehouse_id IS NOT NULL

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND to_warehouse_id IS NOT NULL
) AS sm
WHERE sm.ecosystem_id = public.current_user_ecosystem_id()
    AND public.can_access_warehouse(sm.ecosystem_id, sm.warehouse_id)
    AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'warehouse_manager')
      OR public.has_role(auth.uid(), 'warehouse_worker') OR public.has_role(auth.uid(), 'inspector'))
GROUP BY sm.ecosystem_id, sm.product_id, sm.warehouse_id
$$;
REVOKE ALL ON FUNCTION public.authenticated_site_balances() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.authenticated_site_balances() TO authenticated, service_role;

CREATE OR REPLACE VIEW public.inventory_balances WITH (security_invoker=true) AS
SELECT
    sm.ecosystem_id,
    sm.product_id,
    sm.warehouse_id,
    SUM(sm.delta) AS quantity
FROM (
    SELECT ecosystem_id, product_id, to_warehouse_id AS warehouse_id, qty AS delta
    FROM public.stock_movements
    WHERE type = 'IN'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'OUT'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'TRANSFER'

    UNION ALL

    SELECT ecosystem_id, product_id, from_warehouse_id, -qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND from_warehouse_id IS NOT NULL

    UNION ALL

    SELECT ecosystem_id, product_id, to_warehouse_id, qty
    FROM public.stock_movements
    WHERE type = 'ADJUSTMENT'
      AND to_warehouse_id IS NOT NULL
) AS sm
WHERE current_user <> 'authenticated'
GROUP BY sm.ecosystem_id, sm.product_id, sm.warehouse_id
UNION ALL
SELECT * FROM public.authenticated_site_balances() WHERE current_user = 'authenticated';
