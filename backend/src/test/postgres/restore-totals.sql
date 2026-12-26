\set tenant '00000000-0000-4000-a000-000000000001'
SELECT 'balances|' || count(*) || '|' || md5(string_agg(to_jsonb(t)::text, E'\n' ORDER BY to_jsonb(t)::text))
FROM (SELECT * FROM public.inventory_balances WHERE ecosystem_id = :'tenant') t;
SELECT 'movements|' || count(*) || '|' || md5(string_agg((to_jsonb(t) - 'report_xid')::text, E'\n' ORDER BY id))
FROM public.stock_movements t WHERE ecosystem_id = :'tenant';
SELECT 'shipments|' || count(*) || '|' || md5(string_agg(to_jsonb(t)::text, E'\n' ORDER BY to_jsonb(t)::text))
FROM public.shipments t WHERE ecosystem_id = :'tenant';
SELECT 'shipment resolutions|' || count(*) || '|' || md5(string_agg((to_jsonb(r) - 'report_xid')::text, E'\n' ORDER BY r.id))
FROM public.shipment_resolutions r JOIN public.shipments s ON s.id = r.shipment_id
WHERE s.ecosystem_id = :'tenant';
SELECT 'audit entries|' || count(*) || '|' || md5(string_agg((to_jsonb(t) - 'report_xid')::text, E'\n' ORDER BY id))
FROM public.audit_entries t WHERE ecosystem_id = :'tenant';
SELECT 'audit sites|' || count(*) || '|' || md5(string_agg(to_jsonb(t)::text, E'\n' ORDER BY audit_id, warehouse_id))
FROM public.audit_warehouse_sites t WHERE ecosystem_id = :'tenant';
SELECT 'sales|' || currency || '|' || status || '|' || count(*) || '|' || sum(subtotal) || '|' || sum(tax) || '|' || sum(total)
    || '|' || md5(string_agg(to_jsonb(t)::text, E'\n' ORDER BY id))
FROM public.transactions t WHERE ecosystem_id = :'tenant' GROUP BY currency, status ORDER BY currency, status;
SELECT 'on hand|' || w.name || '|' || p.base_unit || '|' || sum(b.quantity)
FROM public.inventory_balances b JOIN public.warehouses w ON w.id = b.warehouse_id
JOIN public.products p ON p.id = b.product_id WHERE b.ecosystem_id = :'tenant'
GROUP BY w.id, w.name, p.base_unit ORDER BY w.id, p.base_unit;
SELECT 'in transit|' || w.name || '|' || p.base_unit || '|' || sum(m.qty - coalesce(r.qty, 0))
FROM public.shipments s JOIN public.stock_movements m ON m.id = s.id
JOIN public.products p ON p.id = m.product_id JOIN public.warehouses w ON w.id = s.to_warehouse_id
LEFT JOIN (SELECT shipment_id, sum(qty) AS qty FROM public.shipment_resolutions GROUP BY shipment_id) r ON r.shipment_id = s.id
WHERE s.ecosystem_id = :'tenant' GROUP BY w.id, w.name, p.base_unit ORDER BY w.id, p.base_unit;
