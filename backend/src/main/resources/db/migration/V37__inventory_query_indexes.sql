CREATE INDEX idx_products_workspace_name_id ON public.products (ecosystem_id, lower(name), id);
CREATE INDEX idx_products_workspace_sku_id ON public.products (ecosystem_id, lower(sku), id);
