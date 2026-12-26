package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Consumer;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.reports.BestSellers;
import com.prodwatch.api.dto.reports.SalesSummary;
import com.prodwatch.api.dto.reports.SettlementClose;
import com.prodwatch.api.dto.reports.SettlementReport;
import com.prodwatch.api.dto.reports.SettlementReport.Attribution;
import com.prodwatch.api.dto.reports.InventoryCostReport.Margin;
import com.prodwatch.api.dto.reports.InventoryCostReport.MarginRow;
import com.prodwatch.api.dto.transaction.SalePayment;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.entity.WorkspaceSettings;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;
import com.prodwatch.api.util.Validators.ValidationException;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SettlementReportService {
    private static final String PERIOD_SALES = """
            with reversal_audits as not materialized (
                select id, entity_id, created_at, action from audit_entries
                where ecosystem_id = :tenant and entity = 'transaction'
                  and action in ('TRANSACTION_REFUNDED', 'TRANSACTION_VOIDED')
            ), candidate_ids as (
                select id from transactions where ecosystem_id = :tenant
                  and created_at >= :start and created_at < :end
                union
                select entity_id from reversal_audits where created_at >= :start and created_at < :end
            )
            select sale.id, sale.items, sale.payment, sale.currency, sale.subtotal, sale.total, sale.tax,
                sale.created_at as sale_at, reversal.created_at as reversed_at, reversal.action,
                sale.created_at >= :start and sale.created_at < :end as sold_in_period,
                sale.status <> 'completed' and reversal.created_at is null as undated_correction,
                reversal.created_at >= :start and reversal.created_at < :end as reversed_in_period
            from candidate_ids ids
            join transactions sale on sale.id = ids.id and sale.ecosystem_id = :tenant
            left join lateral (
                select audit.created_at, audit.action from reversal_audits audit
                where audit.entity_id = sale.id and audit.created_at >= sale.created_at
                order by audit.created_at, audit.id limit 1
            ) reversal on true
            order by sale.id
            """;
    private static final String PERIOD_COSTS = """
            select period.*, costs.breakdown from (
            """ + PERIOD_SALES + """
            ) period
            left join lateral (
                select jsonb_agg(to_jsonb(val)) as breakdown from (
                    select movement.from_warehouse_id as site, part.currency,
                        sum(part.quantity) as quantity, sum(part.amount) as amount
                    from inventory_cost_inputs input
                    join stock_movements movement on movement.id = input.movement_id
                        and movement.ecosystem_id = :tenant
                    join inventory_cost_parts part on part.movement_id = movement.id
                    where input.transaction_id = period.id and input.sale
                    group by movement.from_warehouse_id, part.currency
                ) val
            ) costs on true
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper json;
    private final WarehouseAccess access;
    private final WarehouseRepository warehouses;
    private final WorkspaceSettingsRepository settings;

    public SettlementReportService(NamedParameterJdbcTemplate jdbc, ObjectMapper json, WarehouseAccess access,
            WarehouseRepository warehouses, WorkspaceSettingsRepository settings) {
        this.jdbc = jdbc;
        this.json = json;
        this.access = access;
        this.warehouses = warehouses;
        this.settings = settings;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SettlementReport daily(LocalDate date, UUID warehouseId, CurrentUser user) {
        return daily(date, reportScope(warehouseId, user));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SalesSummary monthly(YearMonth month, UUID warehouseId, CurrentUser user) {
        ReportScope scope = reportScope(warehouseId, user);
        Period period = Period.between(month.atDay(1), month.plusMonths(1).atDay(1), scope.zone());
        var totals = new SalesTotals();
        var days = new TreeMap<LocalDate, SalesTotals>();
        read(period, scope, false, sale -> {
            if (sale.addSales(scope, (date, sites, currency, gross, tax, event) -> {
                totals.add(sites, currency, gross, tax, event);
                days.computeIfAbsent(date, ignored -> new SalesTotals()).add(sites, currency, gross, tax, event);
            })) totals.undatedCorrections++;
        });
        return new SalesSummary(scope.zone().getId(), period.start(), period.end(), totals.undatedCorrections,
                totals.rows(), days.entrySet().stream()
                        .map(entry -> new SalesSummary.Day(entry.getKey(), entry.getValue().rows())).toList());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public BestSellers bestSellers(LocalDate from, LocalDate to, UUID warehouseId, CurrentUser user) {
        if (from.isAfter(to) || from.getYear() < 1 || to.getYear() > 9999) {
            throw new ValidationException(400, "Invalid business date range");
        }
        ReportScope scope = reportScope(warehouseId, user);
        Period period = Period.between(from, to.plusDays(1), scope.zone());
        var rankings = new ProductSalesRanking();
        read(period, scope, false, sale -> rankings.add(sale, warehouseId));

        var units = new LinkedHashMap<UUID, ProductUnit>();
        if (!rankings.productIds().isEmpty()) {
            // Base units are fixed at product creation. Missing products cannot establish a comparable unit.
            String ids = "{" + String.join(",", rankings.productIds().stream().map(UUID::toString).toList()) + "}";
            jdbc.query("""
                    select id, base_unit from products
                    where ecosystem_id = :tenant and id = any(cast(:ids as uuid[]))
                    """, Map.of("tenant", scope.tenant(), "ids", ids), rs -> {
                        units.put(rs.getObject("id", UUID.class), ProductUnit.valueOf(rs.getString("base_unit")));
                    });
        }
        return rankings.report(scope.zone(), period.start(), period.end(), units);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Margin margin(YearMonth month, UUID warehouseId, CurrentUser user) {
        InventoryCostReportService.requireReportReader(user);
        if (month.getYear() < 1 || month.getYear() > 9999) {
            throw new BusinessRuleException("Invalid business month", "VALIDATION_FAILED");
        }
        ReportScope scope = reportScope(warehouseId, user);
        Period period = Period.between(month.atDay(1), month.plusMonths(1).atDay(1), scope.zone());
        var totals = new MarginTotals();
        read(period, scope, false, true, sale -> totals.add(sale, scope));
        return new Margin(scope.zone().getId(), totals.undated, totals.rows(), totals.nativeRows());
    }

    @Transactional(readOnly = true)
    public SettlementClose closed(LocalDate date, CurrentUser user) {
        return readClose(date, TenantContext.requireEcosystemId(user))
                .orElseThrow(() -> new ResourceNotFoundException("No saved close for this business date"));
    }

    @Transactional
    public SettlementClose close(LocalDate date, CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        // Serialize same-workspace closes. After waiting, the next statement sees the committed snapshot.
        jdbc.queryForObject("select id from ecosystems where id = :tenant for no key update",
                Map.of("tenant", tenant), UUID.class);
        var existing = readClose(date, tenant);
        if (existing.isPresent()) return existing.get();

        ReportScope scope = reportScope(null, user);
        Instant closedAt = Instant.now();
        if (date.plusDays(1).atStartOfDay(scope.zone()).toInstant().isAfter(closedAt)) {
            throw new BusinessRuleException("The business day is still open", "SETTLEMENT_DAY_OPEN");
        }
        Map<UUID, String> names = new LinkedHashMap<>();
        warehouses.findAllByEcosystem_Id(tenant).stream().sorted(Comparator.comparing(Warehouse::getId))
                .forEach(warehouse -> names.put(warehouse.getId(), warehouse.getName()));
        var close = new SettlementClose(closedAt, user.getUserId(), names, daily(date, scope));
        try {
            jdbc.update("""
                    insert into settlement_closes (ecosystem_id, business_date, snapshot)
                    values (:tenant, :date, cast(:snapshot as jsonb))
                    """, Map.of("tenant", tenant, "date", date, "snapshot", json.writeValueAsString(close)));
            return close;
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot serialize the settlement close", ex);
        }
    }

    private Optional<SettlementClose> readClose(LocalDate date, UUID tenant) {
        return jdbc.query("""
                select snapshot from settlement_closes where ecosystem_id = :tenant and business_date = :date
                """, Map.of("tenant", tenant, "date", date), (rs, row) -> {
                    try {
                        return json.readValue(rs.getString("snapshot"), SettlementClose.class);
                    } catch (JsonProcessingException ex) {
                        throw new SQLException("Cannot read the settlement close", ex);
                    }
                }).stream().findFirst();
    }

    private ReportScope reportScope(UUID warehouseId, CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        WarehouseAccess.Scope scope = access.forUser(user);
        if (warehouseId != null) {
            scope.require(warehouseId);
            warehouses.findByIdAndEcosystem_Id(warehouseId, tenant)
                    .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
        }
        ZoneId zone = settings.findByEcosystem_Id(tenant)
                .map(WorkspaceSettings::getBusinessTimeZone).map(ZoneId::of).orElse(ZoneId.of("UTC"));
        return new ReportScope(tenant, scope, warehouseId, zone);
    }

    private SettlementReport daily(LocalDate date, ReportScope scope) {
        Period period = Period.between(date, date.plusDays(1), scope.zone());
        var tenders = new Accumulator();
        var sales = new SalesTotals();
        read(period, scope, true, sale -> {
            if (scope.matches(sale.sites())) {
                tenders.add(sale.sites(), sale.currency(), sale.gross(), sale.payment(), sale.soldAt() != null,
                        sale.reversedAt() != null);
            }
            if (sale.addSales(scope, (day, sites, currency, gross, tax, event) ->
                    sales.add(sites, currency, gross, tax, event))) sales.undatedCorrections++;
        });
        return new SettlementReport(date, scope.zone().getId(), period.start(), period.end(),
                sales.undatedCorrections, tenders.rows(), sales.rows());
    }

    private void read(Period period, ReportScope scope, boolean includeTenders, Consumer<BookedSale> consume) {
        read(period, scope, includeTenders, false, consume);
    }

    private void read(Period period, ReportScope scope, boolean includeTenders, boolean includeCosts,
            Consumer<BookedSale> consume) {
        if (!scope.access().workspaceWide() && scope.access().sites().isEmpty()) return;
        var lineReader = json.reader().with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
        jdbc.query(includeCosts ? PERIOD_COSTS : PERIOD_SALES,
                Map.of("tenant", scope.tenant(), "start", period.start().atOffset(ZoneOffset.UTC),
                "end", period.end().atOffset(ZoneOffset.UTC)), rs -> {
            boolean sold = rs.getBoolean("sold_in_period");
            boolean reversed = rs.getBoolean("reversed_in_period");
            if (!sold && !reversed) return;

            try {
                JsonNode items = lineReader.readTree(rs.getString("items"));
                Sites sites = sites(items);
                if (!scope.access().workspaceWide() && (sites.attribution() == Attribution.UNKNOWN_SITE
                        || !scope.access().sites().containsAll(sites.ids()))) return;

                String bookedPayment = includeTenders && scope.matches(sites) ? rs.getString("payment") : null;
                SalePayment payment = bookedPayment == null ? null : json.readValue(bookedPayment, SalePayment.class);
                Instant bookedAt = rs.getObject("sale_at", OffsetDateTime.class).toInstant();
                String bookedCosts = includeCosts ? rs.getString("breakdown") : null;
                JsonNode costs = bookedCosts == null ? null : lineReader.readTree(bookedCosts);
                consume.accept(new BookedSale(items, sites, rs.getString("currency"), rs.getBigDecimal("total"),
                        rs.getBigDecimal("tax"), payment, rs.getBigDecimal("subtotal"), bookedAt, sold ? bookedAt : null,
                        reversed ? rs.getObject("reversed_at", OffsetDateTime.class).toInstant() : null,
                        rs.getBoolean("undated_correction"), "TRANSACTION_VOIDED".equals(rs.getString("action")), costs));
            } catch (JsonProcessingException ex) {
                throw new SQLException("Cannot read booked transaction " + rs.getObject("id"), ex);
            }
        });
    }

    private static Sites sites(JsonNode items) {
        if (items.isEmpty()) return new Sites(Attribution.UNKNOWN_SITE, List.of());
        var ids = new HashSet<UUID>();
        boolean missingSite = false;
        for (JsonNode line : items) {
            JsonNode site = line.path("warehouseId");
            if (site.isTextual()) ids.add(UUID.fromString(site.textValue()));
            else missingSite = true;
        }
        if (missingSite) return new Sites(Attribution.UNKNOWN_SITE, List.of());
        Attribution attribution = ids.size() == 1 ? Attribution.SINGLE_SITE : Attribution.MULTI_SITE;
        return new Sites(attribution, ids.stream().sorted().toList());
    }

    record Sites(Attribution attribution, List<UUID> ids) {}

    private record Period(Instant start, Instant end) {
        static Period between(LocalDate start, LocalDate end, ZoneId zone) {
            return new Period(start.atStartOfDay(zone).toInstant(), end.atStartOfDay(zone).toInstant());
        }
    }

    private record ReportScope(UUID tenant, WarehouseAccess.Scope access, UUID warehouseId, ZoneId zone) {
        boolean matches(Sites sites) {
            return warehouseId == null || (sites.attribution() == Attribution.SINGLE_SITE
                    && sites.ids().get(0).equals(warehouseId));
        }
    }

    private enum Event { SALE, REFUND, VOID }

    @FunctionalInterface
    private interface SaleAmounts {
        void add(LocalDate date, Sites sites, String currency, BigDecimal gross, BigDecimal tax, Event event);
    }

    record BookedSale(JsonNode items, Sites sites, String currency, BigDecimal gross, BigDecimal tax,
            SalePayment payment, BigDecimal subtotal, Instant bookedAt, Instant soldAt, Instant reversedAt,
            boolean undatedCorrection, boolean voided, JsonNode costs) {
        boolean addSales(ReportScope scope, SaleAmounts consume) {
            // Only use individual amounts when the recorded lines reconcile to the booked sale.
            var parts = new LinkedHashMap<UUID, Money>();
            var total = new Money(BigDecimal.ZERO, BigDecimal.ZERO);
            if (sites.attribution() != Attribution.UNKNOWN_SITE) {
                for (JsonNode line : items) {
                    JsonNode amounts = line.path("amounts");
                    if (!amounts.path("gross").isNumber() || !amounts.path("tax").isNumber()) {
                        parts.clear();
                        break;
                    }
                    var part = new Money(lineAmount(amounts, "gross"), lineAmount(amounts, "tax"));
                    parts.merge(UUID.fromString(line.path("warehouseId").textValue()), part, Money::plus);
                    total = total.plus(part);
                }
            }
            Map<Sites, Money> locations = new LinkedHashMap<>();
            if (parts.isEmpty() || total.gross().compareTo(gross) != 0 || total.tax().compareTo(tax) != 0) {
                locations.put(sites, new Money(gross, tax));
            } else {
                parts.forEach((id, amount) -> locations.put(new Sites(Attribution.SINGLE_SITE, List.of(id)), amount));
            }
            locations.entrySet().removeIf(entry -> !scope.matches(entry.getKey()));
            locations.forEach((location, value) -> post(scope.zone(), consume, location, value));
            return soldAt != null && undatedCorrection && !locations.isEmpty();
        }

        static BigDecimal lineAmount(JsonNode amounts, String field) {
            BigDecimal value = amounts.path(field).decimalValue();
            int scale = amounts.path("bookingPrecision").asInt(-1);
            return scale >= value.scale() && scale <= 4 ? value.setScale(scale) : value;
        }

        private void post(ZoneId zone, SaleAmounts consume, Sites location, Money value) {
            if (soldAt != null) {
                consume.add(soldAt.atZone(zone).toLocalDate(), location, currency, value.gross(), value.tax(), Event.SALE);
            }
            if (reversedAt != null) {
                consume.add(reversedAt.atZone(zone).toLocalDate(), location, currency, value.gross(),
                        value.tax(), voided ? Event.VOID : Event.REFUND);
            }
        }
    }

    private record Money(BigDecimal gross, BigDecimal tax) {
        Money plus(Money other) {
            return new Money(gross.add(other.gross), tax.add(other.tax));
        }
    }

    private static final class MarginTotals {
        private final Map<String, MarginAmounts> values = new TreeMap<>(Comparator.nullsLast(String::compareTo));
        private final Map<String, BigDecimal> nativeCogs = new TreeMap<>();
        private int undated;

        void add(BookedSale sale, ReportScope scope) {
            var events = new java.util.EnumMap<Event, BigDecimal>(Event.class);
            if (sale.addSales(scope, (date, sites, currency, gross, tax, event) ->
                    events.merge(event, gross.subtract(tax), BigDecimal::add))) undated++;
            if (events.isEmpty()) return;

            BigDecimal expected = BigDecimal.ZERO;
            boolean verified = !sale.items().isEmpty();
            String site = scope.warehouseId() == null ? null : scope.warehouseId().toString();
            for (JsonNode line : sale.items()) {
                if (site != null && !site.equals(line.path("warehouseId").asText())) continue;
                if (line.path("qty").isNumber()) expected = expected.add(line.path("qty").decimalValue());
                else verified = false;
            }
            BigDecimal knownQuantity = BigDecimal.ZERO;
            var known = new TreeMap<String, BigDecimal>();
            if (sale.costs() != null) {
                for (JsonNode part : sale.costs()) {
                    if (site != null && !site.equals(part.path("site").asText())) continue;
                    if (part.path("currency").isNull()) continue;
                    knownQuantity = knownQuantity.add(part.path("quantity").decimalValue());
                    known.merge(part.path("currency").asText(), part.path("amount").decimalValue(), BigDecimal::add);
                }
            }
            boolean missing = !verified || expected.signum() <= 0 || knownQuantity.compareTo(expected) != 0;
            boolean unknownCurrency = sale.currency() == null;
            boolean mismatch = !unknownCurrency && known.keySet().stream().anyMatch(code -> !code.equals(sale.currency()));
            BigDecimal comparableCost = unknownCurrency ? BigDecimal.ZERO
                    : known.getOrDefault(sale.currency(), BigDecimal.ZERO);
            var amounts = values.computeIfAbsent(sale.currency(), ignored -> new MarginAmounts());
            events.forEach((event, amount) -> {
                int direction = event == Event.SALE ? 1 : -1;
                known.forEach((currency, cost) ->
                        nativeCogs.merge(currency, direction == 1 ? cost : cost.negate(), BigDecimal::add));
                amounts.add(direction, amount, comparableCost, missing, mismatch, unknownCurrency);
            });
        }

        List<MarginRow> rows() {
            return values.entrySet().stream().map(entry -> entry.getValue().row(entry.getKey())).toList();
        }

        List<com.prodwatch.api.dto.reports.InventoryCostReport.Money> nativeRows() {
            return nativeCogs.entrySet().stream()
                    .map(entry -> new com.prodwatch.api.dto.reports.InventoryCostReport.Money(
                            entry.getKey(), InventoryCostReportService.decimal(entry.getValue())))
                    .toList();
        }
    }

    private static final class MarginAmounts {
        private BigDecimal net = BigDecimal.ZERO;
        private BigDecimal coveredRevenue = BigDecimal.ZERO;
        private BigDecimal cogs = BigDecimal.ZERO;
        private int missingEvents;
        private int mismatchEvents;
        private int unknownCurrencyEvents;

        void add(int direction, BigDecimal revenue, BigDecimal cost, boolean missing, boolean mismatch,
                boolean unknownCurrency) {
            net = net.add(direction == 1 ? revenue : revenue.negate());
            if (missing) missingEvents++;
            if (mismatch) mismatchEvents++;
            if (unknownCurrency) unknownCurrencyEvents++;
            if (missing || mismatch || unknownCurrency) return;
            coveredRevenue = coveredRevenue.add(direction == 1 ? revenue : revenue.negate());
            cogs = cogs.add(direction == 1 ? cost : cost.negate());
        }

        MarginRow row(String currency) {
            return new MarginRow(currency, InventoryCostReportService.decimal(net),
                    InventoryCostReportService.decimal(coveredRevenue), InventoryCostReportService.decimal(cogs),
                    InventoryCostReportService.decimal(coveredRevenue.subtract(cogs)), missingEvents,
                    mismatchEvents, unknownCurrencyEvents);
        }
    }

    private record SalesKey(Sites sites, String currency) {}

    private static final class SalesAmountsByEvent {
        private BigDecimal sales = BigDecimal.ZERO;
        private BigDecimal refunds = BigDecimal.ZERO;
        private BigDecimal voids = BigDecimal.ZERO;
        private BigDecimal tax = BigDecimal.ZERO;

        void add(BigDecimal gross, BigDecimal tax, Event event) {
            switch (event) {
                case SALE -> sales = sales.add(gross);
                case REFUND -> refunds = refunds.add(gross);
                case VOID -> voids = voids.add(gross);
            }
            this.tax = switch (event) {
                case SALE -> this.tax.add(tax);
                case REFUND, VOID -> this.tax.subtract(tax);
            };
        }
    }

    private static final class SalesTotals {
        private final Map<SalesKey, SalesAmountsByEvent> values = new LinkedHashMap<>();
        private int undatedCorrections;

        void add(Sites sites, String currency, BigDecimal gross, BigDecimal tax, Event event) {
            values.computeIfAbsent(new SalesKey(sites, currency), ignored -> new SalesAmountsByEvent())
                    .add(gross, tax, event);
        }

        List<SalesSummary.Row> rows() {
            var rows = new ArrayList<SalesSummary.Row>();
            values.forEach((key, money) -> rows.add(new SalesSummary.Row(key.sites().attribution(), key.sites().ids(),
                    key.currency(), money.sales.toPlainString(), money.refunds.toPlainString(),
                    money.voids.toPlainString(), money.sales.subtract(money.refunds).subtract(money.voids).toPlainString(),
                    money.tax.toPlainString())));
            rows.sort(Comparator.comparing(SalesSummary.Row::attribution)
                    .thenComparing(row -> row.warehouseIds().toString())
                    .thenComparing(row -> Objects.toString(row.currency(), "")));
            return rows;
        }
    }

    private record Key(Sites sites, String currency, String method) {}

    private static final class Amounts {
        private BigDecimal received = BigDecimal.ZERO;
        private BigDecimal change = BigDecimal.ZERO;
        private BigDecimal corrections = BigDecimal.ZERO;

        void add(BigDecimal incoming, BigDecimal outgoing, boolean sold, boolean reversed) {
            if (sold) {
                received = received.add(incoming);
                change = change.add(outgoing);
            }
            if (reversed) corrections = corrections.subtract(incoming.subtract(outgoing));
        }
    }

    private static final class Accumulator {
        private final Map<Key, Amounts> totals = new LinkedHashMap<>();

        void add(Sites sites, String saleCurrency, BigDecimal saleTotal, SalePayment payment,
                boolean sold, boolean reversed) {
            if (payment == null || payment.tenders().isEmpty()) {
                total(sites, saleCurrency, "UNCLASSIFIED").add(saleTotal, BigDecimal.ZERO, sold, reversed);
                return;
            }
            for (SalePayment.Tender tender : payment.tenders()) {
                total(sites, tender.currency(), tender.method().name())
                        .add(tender.amount(), BigDecimal.ZERO, sold, reversed);
            }
            SalePayment.Change change = payment.change();
            if (change != null) {
                total(sites, change.currency(), SalePayment.Method.CASH.name())
                        .add(BigDecimal.ZERO, change.amount(), sold, reversed);
            }
        }

        private Amounts total(Sites sites, String currency, String method) {
            return totals.computeIfAbsent(new Key(sites, currency, method), ignored -> new Amounts());
        }

        List<SettlementReport.Row> rows() {
            var rows = new ArrayList<SettlementReport.Row>();
            totals.forEach((key, amounts) -> rows.add(new SettlementReport.Row(key.sites().attribution(),
                    key.sites().ids(), key.currency(), key.method(), amounts.received.toPlainString(),
                    amounts.change.toPlainString(), amounts.corrections.toPlainString(),
                    amounts.received.subtract(amounts.change).add(amounts.corrections).toPlainString())));
            rows.sort(Comparator.comparing(SettlementReport.Row::attribution)
                    .thenComparing(row -> row.warehouseIds().toString())
                    .thenComparing(row -> Objects.toString(row.currency(), ""))
                    .thenComparing(SettlementReport.Row::method));
            return rows;
        }
    }
}
