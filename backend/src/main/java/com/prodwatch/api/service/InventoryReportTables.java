package com.prodwatch.api.service;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** Complete workbook queries. The report service supplies the scoped ledger and its posting snapshot. */
final class InventoryReportTables {
    enum Section {
        SUMMARY("Summary|Resumen"),
        PRODUCTS("Products|Productos"),
        WAREHOUSES("Warehouses|Almacenes"),
        STOCK("Stock by Warehouse|Existencias por almacén"),
        MOVEMENTS("Stock Movements|Movimientos de inventario"),
        AUDIT("Inventory Audit|Auditoría de inventario");

        final String title;

        Section(String title) {
            this.title = title;
        }
    }

    record Context(String cutoff, String day, ZoneId zone, String ledgerCutoff, String capturedAt,
                   String warehouseId, String productId, boolean workspaceWide, boolean spanish) {
        String scope() {
            if (warehouseId != null) return label("Selected warehouse|Almacén seleccionado");
            return workspaceWide ? label("Workspace warehouses|Almacenes del espacio de trabajo")
                    : label("Assigned warehouses|Almacenes asignados");
        }

        String label(String pair) {
            int separator = pair.indexOf('|');
            if (separator < 0) return pair;
            return spanish ? pair.substring(separator + 1) : pair.substring(0, separator);
        }
    }

    interface Output extends AutoCloseable {
        Table table(Section section, String title, String... columns) throws IOException;
        default boolean spreadsheet() { return false; }
        void finish() throws IOException;
        @Override void close() throws IOException;
    }

    interface Table extends AutoCloseable {
        void row(Object... cells) throws IOException;
        @Override void close() throws IOException;
    }
    private static final String SITES = """
            , scoped_sites as (
                select w.* from warehouses w where w.ecosystem_id = :tenant
                  and (cast(:site as uuid) is null or w.id = :site)
                  and (:wide or exists (select 1 from warehouse_assignments a
                       where a.ecosystem_id = :tenant and a.user_id = :user and a.warehouse_id = w.id))
            )
            """;
    private static final String STOCK = """
            , stock as (
                select b.*, p.sku, p.name, nullif(p.price, 0) as price, p.price_currency,
                       b.closing * nullif(p.price, 0) as retail
                from balances b join products p on p.id = b.product_id and p.ecosystem_id = :tenant
            )
            """;
    private static final String CATALOG = """
            , catalog as (
                select p.* from products p where p.ecosystem_id = :tenant
                    and (cast(:product as uuid) is null or p.id = :product)
                    and ((:wide and cast(:site as uuid) is null)
                         or p.default_warehouse_id in (select id from scoped_sites)
                         or p.id in (select product_id from balances))
            )
            """;
    private static final String TOTALS = """
            select totals.*, w.name as warehouse_name from (
                select 'UNIT' as kind, site, base_unit as code, count(distinct product_id) as skus,
                       sum(opening) as opening, sum(movement) as movement, sum(closing) as closing,
                       sum(in_transit) as in_transit, count(*) filter (where price is null and closing <> 0) as unpriced,
                       null::numeric as retail
                from stock group by grouping sets ((base_unit), (site, base_unit))
                union all
                select 'CURRENCY', site, price_currency, count(distinct product_id),
                       null, null, null, null, null, sum(retail)
                from stock where price is not null group by grouping sets ((price_currency), (site, price_currency))
            ) totals left join scoped_sites w on w.id = totals.site
            order by totals.site nulls first, totals.kind desc, totals.code
            """;
    private static final String PRODUCT_ROWS = """
            , activity as (
                select product_id, sum(greatest(delta, 0)) as inbound, sum(greatest(-delta, 0)) as outbound
                from events where created_at >= :dayStart group by product_id
            ), product_totals as (
                select product_id, sum(closing) as closing, sum(in_transit) as in_transit
                from balances group by product_id
            )
            select p.*, w.name as default_warehouse, w.id as scoped_default_id,
                   array_to_json(p.images)::text as image_urls, coalesce(b.closing, 0) as closing,
                   coalesce(b.in_transit, 0) as in_transit, coalesce(a.inbound, 0) as inbound,
                   coalesce(a.outbound, 0) as outbound, coalesce(a.inbound - a.outbound, 0) as net,
                   coalesce(b.closing, 0) * nullif(p.price, 0) as retail,
                   base.barcode as base_barcode, box.barcode as case_barcode
            from catalog p left join product_totals b on b.product_id = p.id
            left join activity a on a.product_id = p.id
            left join scoped_sites w on w.id = p.default_warehouse_id
            left join product_barcodes base on base.product_id = p.id and base.ecosystem_id = :tenant and base.kind = 'BASE'
            left join product_barcodes box on box.product_id = p.id and box.ecosystem_id = :tenant and box.kind = 'CASE'
            order by p.sku, p.id
            """;
    private static final String MOVEMENT_ROWS = """
            , movement_details as (
                select m.*, r.actor_id as loss_actor, r.reason as loss_reason,
                       nw.name as source_name, nw.id as source_id, dw.name as destination_name, dw.id as destination_id,
                       (:wide or not exists (
                           select 1 from (values (m.from_warehouse_id),
                             (coalesce(dispatched.to_warehouse_id, m.to_warehouse_id)),
                             (receipt.from_warehouse_id)) endpoints(site)
                           where endpoints.site is not null and not exists (
                               select 1 from warehouse_assignments a where a.ecosystem_id = :tenant
                                 and a.user_id = :user and a.warehouse_id = endpoints.site)
                       )) as can_read_details,
                       e.id as event_id, e.site, e.created_at as posted_at, e.kind, e.base_unit, e.delta, e.transit
                from events e
                left join shipment_resolutions r on e.kind = 'LOSS' and r.id = e.id
                left join stock_movements m on m.id = coalesce(r.shipment_id, e.id) and m.ecosystem_id = :tenant
                left join shipments dispatched on dispatched.id = m.id and dispatched.ecosystem_id = :tenant
                left join shipment_resolutions received on received.movement_id = m.id
                left join stock_movements receipt on receipt.id = received.shipment_id and receipt.ecosystem_id = :tenant
                left join scoped_sites nw on nw.id = coalesce(m.from_warehouse_id, receipt.from_warehouse_id)
                left join scoped_sites dw on dw.id = coalesce(dispatched.to_warehouse_id, m.to_warehouse_id)
            )
            select m.*, p.sku, p.name as product_name, w.name as warehouse_name, a.name as actor
            from movement_details m
            join products p on p.id = m.product_id and p.ecosystem_id = :tenant
            join scoped_sites w on w.id = m.site
            left join profiles a on a.id = coalesce(m.loss_actor, m.user_id) and a.ecosystem_id = :tenant
            order by m.posted_at desc, m.event_id, m.site, m.delta
            """;
    private static final String AUDIT_ROWS = """
            select e.*, a.name as actor,
                   coalesce(nullif(e.entity_label, ''), p.name, mp.name, w.name, e.details) as label,
                   (select string_agg(s.warehouse_id::text, ', ' order by s.warehouse_id)
                    from audit_warehouse_sites s where s.ecosystem_id = :tenant and s.audit_id = e.id) as sites
            from audit_entries e
            left join profiles a on a.id = e.user_id and a.ecosystem_id = :tenant
            left join products p on e.entity = 'product' and p.id = e.entity_id and p.ecosystem_id = :tenant
            left join stock_movements m on e.entity = 'movement' and m.id = e.entity_id and m.ecosystem_id = :tenant
            left join products mp on mp.id = m.product_id and mp.ecosystem_id = :tenant
            left join warehouses w on e.entity = 'warehouse' and w.id = e.entity_id and w.ecosystem_id = :tenant
            where e.ecosystem_id = :tenant and e.created_at <= :asOf and e.created_at < :dayEnd
              and (e.report_xid is null or pg_visible_in_snapshot(e.report_xid, cast(:snapshot as pg_snapshot)))
              and e.entity in ('product','warehouse','movement','shipment','stock_count','opening_import','transaction')
              and (cast(:site as uuid) is null or exists (
                  select 1 from audit_warehouse_sites s where s.ecosystem_id = :tenant and s.audit_id = e.id
                    and s.warehouse_id = :site))
              and (cast(:product as uuid) is null or p.id = :product or mp.id = :product or exists (
                  select 1 from stock_counts c where e.entity = 'stock_count' and c.ecosystem_id = :tenant
                  and c.id = e.entity_id and c.product_id = :product))
              and (:wide or exists (
                  select 1 from audit_warehouse_sites s left join warehouse_assignments a
                    on a.ecosystem_id = s.ecosystem_id and a.warehouse_id = s.warehouse_id and a.user_id = :user
                  where s.ecosystem_id = :tenant and s.audit_id = e.id group by s.audit_id
                  having count(a.warehouse_id) = count(*)))
            order by e.created_at desc, e.id
            """;

    private final Output output;
    private final NamedParameterJdbcTemplate jdbc;
    private final MapSqlParameterSource params;
    private final String events;
    private final String balances;
    private final String totals;
    private final Context context;

    InventoryReportTables(Output output, NamedParameterJdbcTemplate jdbc, MapSqlParameterSource params,
                          String events, String balances, Context context) {
        this.output = output;
        this.jdbc = jdbc;
        this.params = params;
        this.events = events + SITES;
        this.balances = this.events + balances;
        this.totals = this.balances + STOCK + CATALOG;
        this.context = context;
    }

    void write(Section only) throws IOException {
        for (Section section : Section.values()) {
            if (only != null && section != only) continue;
            switch (section) {
                case SUMMARY -> summary();
                case PRODUCTS -> products();
                case WAREHOUSES -> warehouses();
                case STOCK -> stock();
                case MOVEMENTS -> movements();
                case AUDIT -> audit();
            }
        }
        output.finish();
    }

    private void summary() throws IOException {
        try (var sheet = table(Section.SUMMARY, "Metric|Métrica", "Warehouse|Almacén", "Unit or currency|Unidad o moneda",
                "Information|Información", "Distinct SKUs|SKU distintos", "Opening|Inicial",
                "Day on-hand change|Cambio diario de existencias", "On hand|Existencias",
                "In transit|En tránsito", "Unpriced stock lines|Líneas sin precio", "Indicative retail value|Valor estimado de venta")) {
            sheet.row(label("Report cutoff ID|ID de corte"), null, null, context.cutoff(), null, null, null, null, null, null, null);
            sheet.row(label("Business day|Fecha comercial"), null, null, context.day(), null, null, null, null, null, null, null);
            sheet.row(label("Ledger cutoff|Corte de inventario"), null, null, context.ledgerCutoff(), null, null, null, null, null, null, null);
            sheet.row(label("Business time zone|Zona horaria comercial"), null, null, context.zone().toString(), null, null, null, null, null, null, null);
            sheet.row(label("Catalog and prices captured at|Catálogo y precios al"), null, null, context.capturedAt(), null, null, null, null, null, null, null);
            sheet.row(label("Warehouse scope|Alcance por almacén"), null, null, context.scope(), null, null, null, null, null, null, null);
            sheet.row(label("Unpriced stock|Existencias sin precio"), null, null,
                    label("Zero selling price is unpriced. In-transit stock is excluded from valuation.|El precio de venta cero se considera sin precio. La valoración excluye las existencias en tránsito."),
                    null, null, null, null, null, null, null);
            if (output.spreadsheet()) {
                sheet.row(label("Spreadsheet precision|Precisión de la hoja de cálculo"), null, null,
                        label("Values exceeding 15 significant digits are stored as exact text.|Los valores de más de 15 dígitos significativos se guardan como texto exacto."),
                        null, null, null, null, null, null, null);
            }
            rows(totals + "select count(distinct id) as skus from catalog", rs -> sheet.row(label("Catalog SKUs|SKU del catálogo"),
                    null, null, null, rs.getLong("skus"), null, null, null, null, null, null));
            rows(totals + TOTALS, rs -> {
                boolean quantity = "UNIT".equals(rs.getString("kind"));
                sheet.row(label(quantity ? "Stock by unit|Existencias por unidad" : "Value by currency|Valor por moneda"),
                        rs.getString("warehouse_name"), quantity ? unit(rs.getString("code")) : rs.getString("code"),
                        rs.getString("site"), rs.getLong("skus"), rs.getBigDecimal("opening"), rs.getBigDecimal("movement"),
                        rs.getBigDecimal("closing"), rs.getBigDecimal("in_transit"), rs.getObject("unpriced"), rs.getBigDecimal("retail"));
            });
        }
    }

    private void products() throws IOException {
        try (var sheet = table(Section.PRODUCTS, productColumns(new String[]{"Product ID|ID de producto", "SKU", "Product|Producto",
                "Category|Categoría", "Base unit|Unidad base", "Quantity precision|Precisión de cantidad",
                "Units per case|Unidades por caja", "Unit barcode|Código de unidad", "Case barcode|Código de caja",
                "Default warehouse|Almacén predeterminado", "Low-stock threshold|Umbral de existencias",
                "Image URLs|URL de imágenes", "Created|Creado", "Updated|Actualizado",
                "On hand|Existencias", "In transit|En tránsito", "Unit selling price|Precio unitario",
                "Currency|Moneda", "Pricing status|Estado del precio", "Indicative retail value|Valor estimado de venta",
                "Day inbound|Entradas del día", "Day outbound|Salidas del día", "Day net|Neto del día",
                "Default warehouse ID|ID de almacén predeterminado"}))) {
            rows(totals + PRODUCT_ROWS, rs -> sheet.row(productColumns(new Object[]{rs.getString("id"), rs.getString("sku"), rs.getString("name"),
                    rs.getString("category"), unit(rs.getString("base_unit")), rs.getInt("quantity_precision"),
                    rs.getBigDecimal("units_per_case"), rs.getString("base_barcode"), rs.getString("case_barcode"),
                    rs.getString("default_warehouse"), rs.getInt("low_stock_threshold"), rs.getString("image_urls"),
                    date(rs, "created_at"), date(rs, "updated_at"), rs.getBigDecimal("closing"),
                    rs.getBigDecimal("in_transit"), rs.getBigDecimal("price"), rs.getString("price_currency"),
                    pricing(rs, "price"), rs.getBigDecimal("retail"), rs.getBigDecimal("inbound"),
                    rs.getBigDecimal("outbound"), rs.getBigDecimal("net"), rs.getString("scoped_default_id")})));
        }
    }

    // Project the same column out of the PDF header and each product row.
    private <T> T[] productColumns(T[] columns) {
        if (output.spreadsheet()) return columns;
        int imageColumn = 11;
        T[] visible = Arrays.copyOf(columns, columns.length - 1);
        System.arraycopy(columns, imageColumn + 1, visible, imageColumn, visible.length - imageColumn);
        return visible;
    }

    private void warehouses() throws IOException {
        try (var sheet = table(Section.WAREHOUSES, "Warehouse ID|ID de almacén", "Warehouse|Almacén",
                "Location|Ubicación", "Distinct ledger SKUs|SKU distintos en el registro", "Created|Creado", "Updated|Actualizado")) {
            rows(balances + """
                    select w.*, coalesce(b.skus, 0) as skus from scoped_sites w left join (
                        select site, count(distinct product_id) as skus from balances group by site
                    ) b on b.site = w.id order by w.name, w.id
                    """, rs -> sheet.row(rs.getString("id"), rs.getString("name"), rs.getString("location"),
                    rs.getLong("skus"), date(rs, "created_at"), date(rs, "updated_at")));
        }
    }

    private void stock() throws IOException {
        try (var sheet = table(Section.STOCK, "Warehouse ID|ID de almacén",
                "Warehouse|Almacén", "Product ID|ID de producto", "SKU", "Product|Producto",
                "Base unit|Unidad base", "Opening|Inicial", "Day on-hand change|Cambio diario de existencias",
                "On hand|Existencias", "In transit|En tránsito", "Unit selling price|Precio unitario",
                "Currency|Moneda", "Pricing status|Estado del precio", "Indicative retail value|Valor estimado de venta")) {
            rows(totals + """
                    select stock.*, w.name as warehouse_name from stock join scoped_sites w on w.id = stock.site
                    order by w.name, w.id, stock.sku, stock.product_id
                    """, rs -> sheet.row(rs.getString("site"), rs.getString("warehouse_name"), rs.getString("product_id"),
                    rs.getString("sku"), rs.getString("name"), unit(rs.getString("base_unit")), rs.getBigDecimal("opening"),
                    rs.getBigDecimal("movement"), rs.getBigDecimal("closing"), rs.getBigDecimal("in_transit"),
                    rs.getBigDecimal("price"), rs.getString("price_currency"), pricing(rs, "price"), rs.getBigDecimal("retail")));
        }
    }

    private void movements() throws IOException {
        try (var sheet = table(Section.MOVEMENTS, "Movement ID|ID de movimiento",
                "Posted|Registrado", "Movement type|Tipo de movimiento", "Warehouse ID|ID de almacén", "Warehouse|Almacén",
                "Product ID|ID de producto", "SKU", "Product|Producto", "Base unit|Unidad base",
                "On-hand change|Cambio de existencias", "Transit change|Cambio en tránsito",
                "Source|Origen", "Destination|Destino", "Actor ID|ID de responsable", "Actor|Responsable",
                "Provider|Proveedor", "Recipient|Destinatario", "Note|Nota", "Loss reason|Motivo de pérdida",
                "Source ID|ID de origen", "Destination ID|ID de destino")) {
            rows(events + MOVEMENT_ROWS, rs -> {
                boolean details = rs.getBoolean("can_read_details");
                String actor = rs.getString("loss_actor");
                if (actor == null) actor = rs.getString("user_id");
                sheet.row(rs.getString("event_id"), date(rs, "posted_at"), movement(rs.getString("kind")),
                        rs.getString("site"), rs.getString("warehouse_name"), rs.getString("product_id"),
                        rs.getString("sku"), rs.getString("product_name"), unit(rs.getString("base_unit")),
                        rs.getBigDecimal("delta"), rs.getBigDecimal("transit"), rs.getString("source_name"),
                        rs.getString("destination_name"), details ? actor : null, details ? rs.getString("actor") : null,
                        details ? rs.getString("provider") : null, details ? rs.getString("recipient") : null,
                        details ? rs.getString("note") : null, details ? rs.getString("loss_reason") : null,
                        rs.getString("source_id"), rs.getString("destination_id"));
            });
        }
    }

    private void audit() throws IOException {
        try (var sheet = table(Section.AUDIT, "Audit ID|ID de auditoría",
                "Posted|Registrado", "Action code|Código de acción", "Entity code|Código de entidad", "Entity ID|ID de entidad",
                "Entity label|Nombre de entidad", "Actor ID|ID de responsable", "Actor|Responsable",
                "Warehouse IDs|ID de almacenes", "Details|Detalles")) {
            rows(AUDIT_ROWS, rs -> sheet.row(rs.getString("id"), date(rs, "created_at"), rs.getString("action"),
                    rs.getString("entity"), rs.getString("entity_id"), rs.getString("label"), rs.getString("user_id"),
                    rs.getString("actor"), rs.getString("sites"), rs.getString("details")));
        }
    }

    private Table table(Section section, String... columns) throws IOException {
        return output.table(section, label(section.title), Arrays.stream(columns).map(this::label).toArray(String[]::new));
    }

    private String pricing(ResultSet rs, String column) throws SQLException {
        var price = rs.getBigDecimal(column);
        return label(price == null || price.signum() == 0 ? "Unpriced|Sin precio" : "Priced|Con precio");
    }

    private String date(ResultSet rs, String column) throws SQLException {
        return DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(rs.getTimestamp(column).toInstant().atZone(context.zone()));
    }

    private String unit(String code) {
        return switch (code) {
            case "PIECE" -> label("Piece|Pieza");
            case "KG" -> "kg";
            case "L" -> "L";
            default -> code;
        };
    }

    private String movement(String code) {
        return label(switch (code) {
            case "IN" -> "Inbound|Entrada";
            case "OUT" -> "Outbound|Salida";
            case "TRANSFER" -> "Transfer|Traslado";
            case "ADJUSTMENT" -> "Adjustment|Ajuste";
            case "DISPATCH" -> "Shipment dispatch|Despacho";
            case "RECEIPT" -> "Shipment receipt|Recepción de envío";
            case "LOSS" -> "Shipment loss|Pérdida en tránsito";
            default -> code;
        });
    }

    private String label(String pair) {
        return context.label(pair);
    }

    @FunctionalInterface
    private interface WriteRow {
        void write(ResultSet rs) throws SQLException, IOException;
    }

    private void rows(String sql, WriteRow row) throws IOException {
        try {
            jdbc.query(sql, params, rs -> {
                try {
                    row.write(rs);
                } catch (IOException ex) {
                    throw new UncheckedIOException(ex);
                }
            });
        } catch (UncheckedIOException ex) {
            throw ex.getCause();
        }
    }
}
