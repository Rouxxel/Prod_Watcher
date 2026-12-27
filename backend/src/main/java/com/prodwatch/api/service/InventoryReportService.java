package com.prodwatch.api.service;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import javax.sql.DataSource;
import com.prodwatch.api.dto.reports.InventoryReport.*;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InventoryReportService {
    public static final String WORKBOOK_CONTENT_TYPE = InventoryWorkbook.CONTENT_TYPE;
    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate queries;
    private final WarehouseAccess access;

    public InventoryReportService(DataSource dataSource, WarehouseAccess access) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.jdbc.setFetchSize(256); // PostgreSQL uses a cursor inside the export transaction.
        this.queries = new NamedParameterJdbcTemplate(jdbc);
        this.access = access;
    }

    // Capture the posting snapshot before reading any pages. Expiry cleanup uses a separate,
    // short transaction from the report queries and never waits for competing cleanup workers.
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public UUID resolveCutoff(Filter filter, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker, AppRole.inspector);
        UUID tenant = TenantContext.requireEcosystemId(user);
        if (filter.cutoff() != null) {
            if (filter.businessDay() != null || filter.asOf() != null) {
                throw new BusinessRuleException("Pass either a cutoff or a report date", "REPORT_INVALID_WINDOW");
            }
            return filter.cutoff();
        }
        Instant now = jdbc.queryForObject("select current_timestamp", Timestamp.class).toInstant();
        Instant asOf = filter.asOf() == null ? now : filter.asOf();
        if (asOf.isAfter(now)) throw new BusinessRuleException("Report cutoff is in the future", "REPORT_INVALID_WINDOW");
        String zone = jdbc.queryForObject("""
                select coalesce((select business_time_zone from workspace_settings where ecosystem_id = ?), 'UTC')
                """, String.class, tenant);
        LocalDate lastDay = asOf.atZone(ZoneId.of(zone)).toLocalDate();
        LocalDate day = filter.businessDay() == null ? lastDay : filter.businessDay();
        if (day.isAfter(lastDay)) throw new BusinessRuleException("Business day follows cutoff", "REPORT_INVALID_WINDOW");
        jdbc.update("""
                delete from inventory_report_cutoffs where id in (select id from inventory_report_cutoffs
                    where expires_at <= current_timestamp order by expires_at limit 128 for update skip locked)
                """);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                insert into inventory_report_cutoffs(id, ecosystem_id, user_id, posting_snapshot, as_of, business_day, business_zone)
                values (?, ?, ?, pg_current_snapshot(), ?, ?, ?)
                """, id, tenant, user.getUserId(), Timestamp.from(asOf), day, zone);
        return id;
    }

    private record Window(UUID id, LocalDate day, String zone, Instant asOf, String snapshot) {}
    private record Query(Window window, String events, MapSqlParameterSource params) {}

    private Query query(UUID id, Filter filter, CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        Window window = jdbc.query("""
                select posting_snapshot::text, as_of, business_day, business_zone from inventory_report_cutoffs
                where id = ? and ecosystem_id = ? and user_id = ? and expires_at > current_timestamp
                """, (rs, row) -> new Window(id, rs.getObject("business_day", LocalDate.class),
                    rs.getString("business_zone"), rs.getTimestamp("as_of").toInstant(), rs.getString("posting_snapshot")),
                id, tenant, user.getUserId()).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Report cutoff expired or unavailable",
                        "REPORT_CUTOFF_UNAVAILABLE"));
        var scope = access.forUser(user);
        if (filter.warehouseId() != null) {
            boolean warehouseAvailable = scope.workspaceWide()
                    ? Boolean.TRUE.equals(jdbc.queryForObject(
                            "select exists(select 1 from warehouses where ecosystem_id = ? and id = ?)",
                            Boolean.class, tenant, filter.warehouseId()))
                    : scope.allows(filter.warehouseId());
            if (!warehouseAvailable) {
                throw new ResourceNotFoundException("Warehouse not found", "REPORT_WAREHOUSE_NOT_FOUND");
            }
        }
        var params = new MapSqlParameterSource().addValue("tenant", tenant).addValue("user", user.getUserId())
                .addValue("snapshot", window.snapshot()).addValue("asOf", Timestamp.from(window.asOf()))
                .addValue("dayStart", Timestamp.from(window.day().atStartOfDay(ZoneId.of(window.zone())).toInstant()))
                .addValue("dayEnd", Timestamp.from(window.day().plusDays(1).atStartOfDay(ZoneId.of(window.zone())).toInstant()));
        String product = "", site = "";
        if (filter.productId() != null) {
            product = " and m.product_id = :product";
            params.addValue("product", filter.productId());
        }
        if (filter.warehouseId() != null) {
            site = " and e.site = :site";
            params.addValue("site", filter.warehouseId());
        }
        String scopeSql = scope.workspaceWide() ? "" : """
                 and exists (select 1 from warehouse_assignments a where a.ecosystem_id = :tenant
                             and a.user_id = :user and a.warehouse_id = e.site)
                """;
        return new Query(window, EVENTS.formatted(product, site, scopeSql), params);
    }

    // The ledger constraint permits exactly one incoming and/or outgoing leg. Shipment dispatch
    // adds destination transit; receipt moves it to on-hand at the receipt movement's own instant.
    private static final String EVENTS = """
            with postings as (
                select m.id, m.product_id, m.from_warehouse_id, m.to_warehouse_id, m.qty, m.created_at,
                       m.type::text as kind
                from stock_movements m where m.ecosystem_id = :tenant and m.created_at <= :asOf
                  and m.created_at < :dayEnd and (m.report_xid is null or
                      pg_visible_in_snapshot(m.report_xid, cast(:snapshot as pg_snapshot))) %s
            ), dispatches as (
                select m.*, s.to_warehouse_id as destination from postings m
                join shipments s on s.id = m.id and s.ecosystem_id = :tenant
            ), legs as (
                select m.id, m.product_id, m.from_warehouse_id as site, m.created_at,
                       case when d.id is null then m.kind else 'DISPATCH' end as kind, -m.qty as delta, 0::numeric as transit
                from postings m left join dispatches d on d.id = m.id where m.from_warehouse_id is not null
                union all
                select m.id, m.product_id, m.to_warehouse_id, m.created_at,
                       case when r.id is null then m.kind else 'RECEIPT' end, m.qty, -coalesce(r.qty,0)
                from postings m left join shipment_resolutions r on r.movement_id = m.id
                where m.to_warehouse_id is not null
                union all
                select d.id, d.product_id, d.destination, d.created_at, 'DISPATCH', 0, d.qty from dispatches d
                union all
                select r.id, d.product_id, d.destination, r.created_at, 'LOSS', 0, -r.qty
                from dispatches d join shipment_resolutions r on r.shipment_id = d.id
                where r.kind = 'LOSS' and r.created_at <= :asOf and r.created_at < :dayEnd
                  and (r.report_xid is null or pg_visible_in_snapshot(r.report_xid, cast(:snapshot as pg_snapshot)))
            ), events as (
                select e.*, p.base_unit from legs e join products p on p.id = e.product_id and p.ecosystem_id = :tenant
                where true %s %s
            )
            """;
    private static final String BALANCES = """
            , balances as (
                select product_id, site, base_unit, sum(case when created_at < :dayStart then delta else 0 end) opening,
                       sum(case when created_at >= :dayStart then delta else 0 end) movement,
                       sum(delta) closing, sum(transit) in_transit from events group by product_id, site, base_unit
            )
            """;
    private static final String ROWS = """
            select b.*, p.sku, p.name as product_name, w.name as warehouse_name from balances b
            join products p on p.id = b.product_id join warehouses w on w.id = b.site and w.ecosystem_id = :tenant
            order by b.product_id, b.site
            """;

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Summary summary(UUID id, Filter filter, int page, int size, CurrentUser user) {
        Query q = query(id, filter, user);
        paginate(q.params(), page, size);
        String balances = q.events() + BALANCES;
        record UnitGroup(Totals totals, long rows) {}
        var groups = queries.query(balances + """
                select base_unit, count(*) as rows, sum(opening) opening, sum(movement) movement,
                       sum(closing) closing, sum(in_transit) in_transit from balances group by base_unit order by base_unit
                """, q.params(), (rs, n) -> new UnitGroup(new Totals(rs.getString("base_unit"), decimal(rs, "opening"),
                        decimal(rs, "movement"), decimal(rs, "closing"), decimal(rs, "in_transit")), rs.getLong("rows")));
        List<Row> items = queries.query(balances + ROWS + " limit :size offset :offset", q.params(),
                (rs, n) -> row(rs));
        var window = q.window();
        return new Summary(id, window.day(), window.zone(), window.asOf(), items, page, size,
                groups.stream().mapToLong(UnitGroup::rows).sum(), groups.stream().map(UnitGroup::totals).toList());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Detail movements(UUID id, Filter filter, int page, int size, CurrentUser user) {
        Query q = query(id, filter, user);
        paginate(q.params(), page, size);
        String period = " from events where created_at >= :dayStart ";
        long total = queries.queryForObject(q.events() + "select count(*)" + period, q.params(), Long.class);
        var items = queries.query(q.events() + "select *" + period +
                "order by created_at desc, id, site limit :size offset :offset", q.params(), (rs, n) ->
                    new Movement(rs.getObject("id", UUID.class), rs.getObject("product_id", UUID.class),
                            rs.getObject("site", UUID.class), rs.getString("base_unit"), rs.getString("kind"),
                            rs.getTimestamp("created_at").toInstant(), decimal(rs, "delta"), decimal(rs, "transit")));
        var window = q.window();
        return new Detail(id, window.day(), window.zone(), window.asOf(), items, page, size, total);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public void export(UUID id, Filter filter, CurrentUser user, HttpServletResponse response) throws IOException {
        Query q = query(id, filter, user);
        try (var stream = queries.queryForStream(q.events() + BALANCES + ROWS, q.params(), (rs, n) -> row(rs))) {
            response.setContentType("text/csv;charset=UTF-8");
            response.setHeader("Content-Disposition", "attachment; filename=inventory-" + q.window().day() + ".csv");
            response.setHeader("X-Report-Cutoff", id.toString());
            var writer = new BufferedWriter(new OutputStreamWriter(response.getOutputStream(), StandardCharsets.UTF_8));
            writer.write("productId,sku,productName,warehouseId,warehouseName,baseUnit,opening,movement,closing,inTransit\r\n");
            var rows = stream.iterator();
            while (rows.hasNext()) {
                Row row = rows.next();
                writer.write(String.join(",", row.productId().toString(), cell(row.sku()), cell(row.productName()),
                        row.warehouseId().toString(), cell(row.warehouseName()), row.baseUnit(), row.opening(),
                        row.movement(), row.closing(), row.inTransit()));
                writer.write("\r\n");
            }
            writer.flush();
        }
    }

    public record ReportFile(Path path, LocalDate day) implements AutoCloseable {
        @Override
        public void close() throws IOException {
            Files.deleteIfExists(path);
        }
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ, timeout = 120)
    public ReportFile workbook(UUID id, Filter filter, CurrentUser user, boolean spanish) throws IOException {
        return reportFile(id, filter, user, spanish, ".xlsx", null);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ, timeout = 120)
    public ReportFile pdf(UUID id, Filter filter, CurrentUser user, boolean spanish, String section) throws IOException {
        InventoryReportTables.Section only = switch (section) {
            case "full" -> null;
            case "products" -> InventoryReportTables.Section.PRODUCTS;
            case "warehouses" -> InventoryReportTables.Section.WAREHOUSES;
            case "stock-movements" -> InventoryReportTables.Section.MOVEMENTS;
            case "inventory-audit" -> InventoryReportTables.Section.AUDIT;
            default -> throw new BusinessRuleException("Unknown inventory PDF section", "REPORT_INVALID_SECTION");
        };
        return reportFile(id, filter, user, spanish, ".pdf", only);
    }

    private ReportFile reportFile(UUID id, Filter filter, CurrentUser user, boolean spanish,
                                  String extension, InventoryReportTables.Section only) throws IOException {
        Query q = query(id, filter, user);
        boolean workspaceWide = user.getRole() == AppRole.admin;
        q.params().addValue("site", filter.warehouseId()).addValue("product", filter.productId())
                .addValue("wide", workspaceWide);
        Window window = q.window();
        ZoneId zone = ZoneId.of(window.zone());
        String asOf = window.asOf().atZone(zone).toOffsetDateTime().toString();
        String capturedAt = jdbc.queryForObject("select current_timestamp", Timestamp.class)
                .toInstant().atZone(zone).toOffsetDateTime().toString();
        var context = new InventoryReportTables.Context(id.toString(), window.day().toString(), zone, asOf, capturedAt,
                filter.warehouseId() == null ? null : filter.warehouseId().toString(),
                filter.productId() == null ? null : filter.productId().toString(), workspaceWide, spanish);
        Path path = Files.createTempFile("prodwatch-inventory-", extension);
        boolean complete = false;
        try {
            try (InventoryReportTables.Output output = ".pdf".equals(extension)
                    ? new InventoryReportPdf(path, context, only) : new InventoryWorkbook(Files.newOutputStream(path))) {
                new InventoryReportTables(output, queries, q.params(), q.events(), BALANCES, context).write(only);
            }
            complete = true;
            return new ReportFile(path, window.day());
        } finally {
            if (!complete) Files.deleteIfExists(path);
        }
    }

    private static Row row(ResultSet rs) throws SQLException {
        return new Row(rs.getObject("product_id", UUID.class), rs.getString("sku"), rs.getString("product_name"),
                rs.getObject("site", UUID.class), rs.getString("warehouse_name"), rs.getString("base_unit"),
                decimal(rs, "opening"), decimal(rs, "movement"), decimal(rs, "closing"), decimal(rs, "in_transit"));
    }

    private static String decimal(ResultSet rs, String column) throws SQLException {
        return rs.getBigDecimal(column).toPlainString();
    }

    private static void paginate(MapSqlParameterSource params, int page, int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BusinessRuleException("Page must be nonnegative and size must be 1 to 100", "REPORT_INVALID_PAGE");
        }
        params.addValue("size", size).addValue("offset", (long) page * size);
    }

    private static String cell(String text) {
        String trimmed = text.stripLeading();
        if ((!trimmed.isEmpty() && "=+-@".indexOf(trimmed.charAt(0)) >= 0)
                || (!text.isEmpty() && Character.isISOControl(text.charAt(0)))) text = "'" + text;
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }
}
