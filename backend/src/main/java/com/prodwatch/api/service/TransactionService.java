package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.prodwatch.api.dto.settings.CurrencyUnit;
import com.prodwatch.api.dto.settings.ExchangeRate;
import com.prodwatch.api.dto.settings.SettingsResponse;
import com.prodwatch.api.dto.transaction.SalePayment;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.product.ProductTax.PriceConvention;
import com.prodwatch.api.dto.product.TaxRate;
import com.prodwatch.api.dto.transaction.QuoteRequest;
import com.prodwatch.api.dto.transaction.SaleQuote;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.transaction.TransactionResponse;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.InventoryBalanceId;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.StockMovement;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Transaction;
import com.prodwatch.api.entity.TransactionLineItem;
import com.prodwatch.api.entity.TransactionStatus;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.InventoryCostPosting;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.TransactionRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TransactionService {

    private final WarehouseAccess access;
    private final TransactionRepository transactionRepository;
    private final ProductRepository productRepository;
    private final ProfileRepository profileRepository;
    private final StockMovementRepository stockMovementRepository;
    private final InventoryCostPosting costs;
    private final WarehouseRepository warehouseRepository;
    private final InventoryBalanceService inventoryBalanceService;
    private final AuditService auditService;
    private final SettingsService settingsService;
    private final ProductTaxService productTaxes;
    private final ObjectMapper json;
    private final UUID posWarehouseId;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;

    public TransactionService(
            WarehouseAccess access,
            TransactionRepository transactionRepository,
            ProductRepository productRepository,
            ProfileRepository profileRepository,
            StockMovementRepository stockMovementRepository,
            InventoryCostPosting costs,
            WarehouseRepository warehouseRepository,
            InventoryBalanceService inventoryBalanceService,
            AuditService auditService,
            SettingsService settingsService,
            ProductTaxService productTaxes,
            ObjectMapper json,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            @Value("${prodwatch.pos.warehouse-id:#{null}}") UUID posWarehouseId) {
        this.access = access;
        this.transactionRepository = transactionRepository;
        this.productRepository = productRepository;
        this.profileRepository = profileRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.costs = costs;
        this.warehouseRepository = warehouseRepository;
        this.inventoryBalanceService = inventoryBalanceService;
        this.auditService = auditService;
        this.settingsService = settingsService;
        this.productTaxes = productTaxes;
        this.json = json;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.posWarehouseId = posWarehouseId;
    }

    @Transactional(readOnly = true)
    public List<TransactionResponse> list(
            UUID cashierId, TransactionStatus status, Instant from, Instant to, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        return transactionRepository
                .findWithFilters(ecosystemId, cashierId, status == null ? null : status.name(), from, to)
                .stream()
                .filter(tx -> visible(tx, scope))
                .map(this::toResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public TransactionResponse get(UUID id, CurrentUser user) {
        var scope = access.forUser(user);
        if (!scope.workspaceWide()) {
            Transaction tx = load(id, user);
            if (!visible(tx, scope)) throw new ResourceNotFoundException("Transaction not found");
            return toResponse(tx);
        }
        String cacheKey = RedisCacheKeys.transaction(TenantContext.requireEcosystemId(user), id);
        return cacheService
                .cacheGet(cacheKey, TransactionResponse.class)
                .orElseGet(() -> {
                    TransactionResponse response = toResponse(load(id, user));
                    cacheService.cacheSet(cacheKey, response, cacheTtls.transaction());
                    return response;
                });
    }

    @Transactional
    public SaleQuote quote(QuoteRequest dto, CurrentUser cashier) {
        return prepare(dto.items(), cashier).quote();
    }

    @Transactional
    public TransactionResponse checkout(TransactionCreate dto, CurrentUser cashier) {
        UUID ecosystemId = TenantContext.requireEcosystemId(cashier);
        List<QuoteRequest.Line> requested = dto.items().stream()
                .map(item -> new QuoteRequest.Line(item.productId(), item.qty(), item.warehouseId())).toList();
        PreparedSale prepared = prepare(requested, cashier);
        SaleQuote quote = prepared.quote();
        if ((dto.quoteToken() != null || dto.tenders() != null
                || quote.items().stream().anyMatch(i -> i.amounts().categoryCode() != null))
                && !quote.quoteToken().equals(dto.quoteToken())) {
            throw new BusinessRuleException("Refresh the sale quote", "CART_PRICE_CHANGED");
        }
        if (dto.currency() != null && !quote.currency().equals(dto.currency())) {
            throw new BusinessRuleException("Cart currency no longer matches the catalog", "CART_PRICE_CHANGED");
        }
        for (int index = 0; index < quote.items().size(); index++) {
            CartItemDto expected = dto.items().get(index);
            TransactionLineItem current = quote.items().get(index);
            if (!current.sku().equals(expected.sku()) || current.unitPrice().compareTo(expected.unitPrice()) != 0) {
                throw new BusinessRuleException("Cart item no longer matches the catalog", "CART_PRICE_CHANGED");
            }
        }
        assertAmountMatches("subtotal", dto.subtotal(), quote.subtotal());
        assertAmountMatches("tax", dto.tax(), quote.tax());
        assertAmountMatches("total", dto.total(), quote.total());
        SalePayment payment = bookPayment(dto, quote, prepared.settings(), prepared.saleTime());
        Profile cashierProfile = profileRepository
                .findByIdAndEcosystem_Id(cashier.getUserId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        Transaction transaction = transactionRepository.save(Transaction.create(
                quote.items(), quote.subtotal(), quote.tax(), quote.total(), cashierProfile, quote.currency(), payment));
        List<ValidatedLine> lines = prepared.lines();

        for (int index = 0; index < lines.size(); index++) {
            ValidatedLine line = lines.get(index);
            var movement = stockMovementRepository.save(StockMovement.create(
                    StockMovementType.OUT,
                    line.product(),
                    line.quantity(),
                    line.warehouse(),
                    null,
                    cashierProfile,
                    null,
                    "POS customer",
                    "POS sale " + transaction.getId()));
            costs.sale(movement.getId(), transaction.getId(), index);
        }

        auditService.logAt(
                cashier.getUserId(),
                "TRANSACTION_COMPLETED",
                "transaction",
                transaction.getId(),
                null, lines.stream().map(line -> line.warehouse().getId()).distinct().toArray(UUID[]::new));
        for (ValidatedLine line : lines) {
            inventoryBalanceService.evictStockDisplay(
                    ecosystemId, line.product().getId(), line.warehouse().getId());
        }
        return toResponse(transaction);
    }

    @Transactional
    public TransactionResponse refund(UUID id, CurrentUser user) {
        return reverse(id, user, TransactionStatus.refunded, "TRANSACTION_REFUNDED");
    }

    @Transactional
    public TransactionResponse voidTransaction(UUID id, CurrentUser user) {
        return reverse(id, user, TransactionStatus.void_, "TRANSACTION_VOIDED");
    }

    private TransactionResponse reverse(
            UUID id, CurrentUser user, TransactionStatus newStatus, String auditAction) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Transaction transaction = transactionRepository.findForReversal(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Transaction not found"));
        if (!visible(transaction, access.forUser(user))) throw new ResourceNotFoundException("Transaction not found");
        if (transaction.getStatus() != TransactionStatus.completed) {
            throw new BusinessRuleException("Only completed transactions can be reversed", "SALE_NOT_REVERSIBLE");
        }

        Profile actor = profileRepository
                .findByIdAndEcosystem_Id(user.getUserId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        Warehouse posWarehouse = resolvePosWarehouse(ecosystemId);

        List<TransactionLineItem> items = transaction.getItems();
        var products = productRepository.lockForPosting(ecosystemId,
                items.stream().map(TransactionLineItem::productId).distinct().toList())
                .stream().collect(Collectors.toMap(Product::getId, Function.identity()));
        for (int index = 0; index < items.size(); index++) {
            TransactionLineItem item = items.get(index);
            Product product = products.get(item.productId());
            if (product == null) throw new ResourceNotFoundException("Product not found");
            Warehouse warehouse = item.warehouseId() != null
                    ? warehouseRepository
                            .findByIdAndEcosystem_Id(item.warehouseId(), ecosystemId)
                            .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"))
                    : warehouseForProduct(product, posWarehouse);

            var movement = stockMovementRepository.save(StockMovement.create(
                    StockMovementType.IN,
                    product,
                    item.qty(),
                    null,
                    warehouse,
                    actor,
                    "POS return",
                    null,
                    newStatus + " " + transaction.getId()));
            costs.reversal(movement.getId(), transaction.getId(), index);
            inventoryBalanceService.evictStockDisplay(ecosystemId, item.productId(), warehouse.getId());
        }

        transaction.setStatus(newStatus);
        if (transaction.getItems().stream().anyMatch(item -> item.warehouseId() == null)) {
            auditService.log(user.getUserId(), auditAction, "transaction", id, null);
        } else {
            auditService.logAt(user.getUserId(), auditAction, "transaction", id, null,
                    transaction.getItems().stream().map(TransactionLineItem::warehouseId).distinct().toArray(UUID[]::new));
        }
        cacheService.cacheDelete(RedisCacheKeys.transaction(ecosystemId, transaction.getId()));
        TransactionResponse response = toResponse(transaction);
        cacheService.cacheSet(RedisCacheKeys.transaction(ecosystemId, transaction.getId()), response, cacheTtls.transaction());
        return response;
    }

    private PreparedSale prepare(List<QuoteRequest.Line> requested, CurrentUser cashier) {
        UUID ecosystemId = TenantContext.requireEcosystemId(cashier);
        var settings = settingsService.forPricing(ecosystemId);
        if (!settings.salesEnabled()) {
            throw new BusinessRuleException("Sales are disabled for this workspace", "SALES_DISABLED");
        }
        List<ValidatedLine> lines = validateAndResolveLines(requested, resolvePosWarehouse(ecosystemId),
                ecosystemId, access.forUser(cashier));
        String currency = lines.get(0).product().getPriceCurrency();
        int scale = CurrencyUnit.find(currency).minorUnits();
        Instant saleTime = Instant.now();
        List<TransactionLineItem> items = new ArrayList<>();
        Map<String, TaxRate> rates = new HashMap<>();
        BigDecimal subtotal = BigDecimal.ZERO;
        BigDecimal tax = BigDecimal.ZERO;
        LegacyAllocation legacy = new LegacyAllocation(scale, settings.taxRate());
        for (ValidatedLine line : lines) {
            Product product = line.product();
            if (!currency.equals(product.getPriceCurrency())) {
                throw new BusinessRuleException("All cart items must use the same currency", "CART_PRICE_CHANGED");
            }
            var classification = product.getTax();
            TransactionLineItem.Amounts amounts;
            if (classification == null) {
                amounts = legacy.allocate(line.lineTotal());
            } else {
                TaxRate rate = rates.computeIfAbsent(classification.categoryCode(),
                        code -> productTaxes.effectiveRate(ecosystemId, product, saleTime).orElseThrow());
                amounts = classifiedAmounts(line, rate, scale);
            }
            items.add(new TransactionLineItem(product.getId(), product.getName(), product.getSku(), line.quantity(),
                    product.getPrice().setScale(scale), line.warehouse().getId(), amounts));
            subtotal = subtotal.add(amounts.net());
            tax = tax.add(amounts.tax());
        }
        BigDecimal total = subtotal.add(tax);
        if (total.compareTo(BigDecimal.TEN.pow(10)) >= 0) {
            throw new BusinessRuleException("Transaction total exceeds supported precision",
                    "SALE_TOTAL_TOO_LARGE");
        }
        SaleQuote quote = new SaleQuote(List.copyOf(items), subtotal, tax, total, currency, token(currency, items));
        return new PreparedSale(lines, quote, settings, saleTime);
    }

    private static SalePayment bookPayment(
            TransactionCreate checkout, SaleQuote quote, SettingsResponse settings, Instant saleTime) {
        if (checkout.tenders() == null) {
            if (checkout.changeCurrency() != null) {
                throw new BusinessRuleException("Change requires tender details", "INVALID_TENDER");
            }
            return null;
        }
        if (checkout.tenders().isEmpty()) {
            throw new BusinessRuleException("Provide at least one tender", "INVALID_TENDER");
        }

        int saleScale = CurrencyUnit.find(quote.currency()).minorUnits();
        String baseCurrency = Objects.requireNonNullElse(settings.baseCurrency(), "USD");
        BigDecimal paid = BigDecimal.ZERO.setScale(saleScale);
        List<SalePayment.Tender> tenders = new ArrayList<>();
        Map<String, TenderBalance> balances = new HashMap<>();
        for (SalePayment.Input input : checkout.tenders()) {
            CurrencyUnit unit = CurrencyUnit.find(input.currency());
            if (unit == null || (!input.currency().equals(quote.currency())
                    && !input.currency().equals(baseCurrency)
                    && !settings.acceptedTenderCurrencies().contains(input.currency()))) {
                throw new BusinessRuleException("This workspace does not accept the tender currency",
                        "TENDER_CURRENCY_NOT_ACCEPTED");
            }
            BigDecimal amount = tenderAmount(input.amount(), unit.minorUnits());
            ExchangeRate rate = tenderRate(input, quote.currency(), settings, saleTime);
            TenderBalance balance = balances.computeIfAbsent(input.currency(),
                    code -> new TenderBalance(code, unit.minorUnits(), rate));
            BigDecimal before = balance.toSale(balance.amount, saleScale);
            balance.amount = balance.amount.add(amount);
            if (input.method() == SalePayment.Method.CASH) {
                balance.cash = balance.cash.add(amount);
            }
            // Allocate the rounded change in the cumulative amount. Splitting a payment
            // into more lines cannot change the sale credit for that currency.
            BigDecimal saleAmount = balance.toSale(balance.amount, saleScale).subtract(before);
            paid = paid.add(saleAmount);
            tenders.add(new SalePayment.Tender(input.method(), input.currency(), amount, unit.minorUnits(),
                    saleAmount, rate));
        }

        BigDecimal excess = paid.subtract(quote.total());
        if (excess.signum() < 0) {
            throw new BusinessRuleException("Tender does not cover the total", "INSUFFICIENT_TENDER");
        }
        SalePayment.Change change = excess.signum() == 0 ? null
                : bookChange(balances.get(checkout.changeCurrency()), excess, saleScale);
        return new SalePayment(tenders, change);
    }

    private static BigDecimal tenderAmount(BigDecimal amount, int scale) {
        if (amount.signum() <= 0 || amount.compareTo(BigDecimal.TEN.pow(10)) >= 0
                || amount.stripTrailingZeros().scale() > scale) {
            throw new BusinessRuleException("Tender amount must be positive and use the currency's minor units",
                    "INVALID_TENDER");
        }
        return amount.setScale(scale, RoundingMode.UNNECESSARY);
    }

    private static ExchangeRate tenderRate(
            SalePayment.Input input, String saleCurrency, SettingsResponse settings, Instant saleTime) {
        if (saleCurrency.equals(input.currency())) {
            if (input.exchangeRate() != null) {
                throw new BusinessRuleException("Same-currency tender has no exchange rate", "INVALID_TENDER");
            }
            return null;
        }
        var policy = settings.tenderExchangePolicy();
        ExchangeRate rate = policy == null ? null : policy.rates().stream()
                .filter(candidate -> candidate.connects(saleCurrency, input.currency()))
                .findFirst().orElse(null);
        if (rate == null || rate.asOf().isAfter(saleTime)) {
            throw new BusinessRuleException("No current exchange rate for this tender", "TENDER_RATE_UNAVAILABLE");
        }
        if (rate.asOf().isBefore(saleTime.minusSeconds(policy.maxRateAgeSeconds()))) {
            throw new BusinessRuleException("The exchange rate for this tender has expired", "TENDER_RATE_STALE");
        }
        if (!rate.matches(input.exchangeRate())) {
            throw new BusinessRuleException("Confirm the current exchange rate for this tender", "TENDER_RATE_CHANGED");
        }
        return rate;
    }

    private static SalePayment.Change bookChange(TenderBalance balance, BigDecimal excess, int saleScale) {
        if (balance == null || balance.cash.signum() == 0) {
            throw new BusinessRuleException("Select a cash tender currency for change", "TENDER_CHANGE_UNAVAILABLE");
        }
        BigDecimal credited = balance.toSale(balance.amount, saleScale);
        BigDecimal netCredit = credited.subtract(excess);
        // A range of foreign minor units can round to the same sale credit.
        // Preserve the noncash tender when choosing a net amount within that range.
        BigDecimal remaining = balance.fromSale(netCredit).max(balance.amount.subtract(balance.cash));
        BigDecimal change = balance.amount.subtract(remaining);
        if (change.signum() <= 0 || balance.toSale(remaining, saleScale).compareTo(netCredit) != 0) {
            throw new BusinessRuleException("The selected cash tender cannot return exact change",
                    "TENDER_CHANGE_UNAVAILABLE");
        }
        return new SalePayment.Change(balance.currency, change, balance.scale, excess, balance.rate);
    }

    private static final class TenderBalance {
        private final String currency;
        private final int scale;
        private final ExchangeRate rate;
        private BigDecimal amount = BigDecimal.ZERO;
        private BigDecimal cash = BigDecimal.ZERO;

        TenderBalance(String currency, int scale, ExchangeRate rate) {
            this.currency = currency;
            this.scale = scale;
            this.rate = rate;
        }

        BigDecimal toSale(BigDecimal tenderAmount, int saleScale) {
            return convert(tenderAmount, saleScale, rate == null || currency.equals(rate.fromCurrency()));
        }

        BigDecimal fromSale(BigDecimal saleAmount) {
            return convert(saleAmount, scale, rate == null || currency.equals(rate.toCurrency()));
        }

        private BigDecimal convert(BigDecimal amount, int scale, boolean multiply) {
            if (rate == null) return amount.setScale(scale, RoundingMode.HALF_UP);
            return multiply ? amount.multiply(rate.rate()).setScale(scale, RoundingMode.HALF_UP)
                    : amount.divide(rate.rate(), scale, RoundingMode.HALF_UP);
        }
    }

    private static TransactionLineItem.Amounts classifiedAmounts(ValidatedLine line, TaxRate rate, int scale) {
        PriceConvention convention = line.product().getTax().priceConvention();
        BigDecimal booked = line.lineTotal().setScale(scale, RoundingMode.HALF_UP);
        BigDecimal net;
        BigDecimal gross;
        if (convention == PriceConvention.GROSS) {
            gross = booked;
            net = gross.divide(BigDecimal.ONE.add(rate.rate()), scale, RoundingMode.HALF_UP);
        } else {
            net = booked;
            gross = net.add(net.multiply(rate.rate()).setScale(scale, RoundingMode.HALF_UP));
        }
        return new TransactionLineItem.Amounts(rate.categoryCode(), convention, rate.rate(), rate.effectiveFrom(),
                rate.exempt(), scale, net, gross.subtract(net), gross, booked.subtract(line.lineTotal()));
    }

    // Allocate differences of cumulative rounded amounts, so flat-tax receipts still round the basket once.
    private static final class LegacyAllocation {
        private final int scale;
        private final BigDecimal rate;
        private BigDecimal exact = BigDecimal.ZERO;
        private BigDecimal booked = BigDecimal.ZERO;
        private BigDecimal tax = BigDecimal.ZERO;

        LegacyAllocation(int scale, BigDecimal rate) {
            this.scale = scale;
            this.rate = rate;
        }

        TransactionLineItem.Amounts allocate(BigDecimal raw) {
            exact = exact.add(raw);
            BigDecimal nextBooked = exact.setScale(scale, RoundingMode.HALF_UP);
            BigDecimal nextTax = nextBooked.multiply(rate).setScale(scale, RoundingMode.HALF_UP);
            BigDecimal lineNet = nextBooked.subtract(booked);
            BigDecimal lineTax = nextTax.subtract(tax);
            booked = nextBooked;
            tax = nextTax;
            return new TransactionLineItem.Amounts(null, PriceConvention.NET, rate, null, false, scale,
                    lineNet, lineTax, lineNet.add(lineTax), lineNet.subtract(raw));
        }
    }

    private String token(String currency, List<TransactionLineItem> items) {
        try {
            // Normalize decimal representations just as the posting request fingerprint does.
            byte[] bytes = json.writeValueAsBytes(json.valueToTree(List.of(currency, items)));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (JsonProcessingException | NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Cannot identify the sale quote", ex);
        }
    }

    private List<ValidatedLine> validateAndResolveLines(
            List<QuoteRequest.Line> items, Warehouse posWarehouse, UUID ecosystemId, WarehouseAccess.Scope scope) {
        List<ValidatedLine> lines = new ArrayList<>();
        Map<InventoryBalanceId, BigDecimal> requestedByStock = new HashMap<>();
        // Every cart acquires the SKU locks in database order before the first balance read.
        Map<UUID, Product> products = productRepository.lockForPosting(ecosystemId,
                        items.stream().map(QuoteRequest.Line::productId).distinct().toList()).stream()
                .collect(Collectors.toMap(Product::getId, Function.identity()));
        for (QuoteRequest.Line item : items) {
            Product product = products.get(item.productId());
            if (product == null) throw new ResourceNotFoundException("Product not found: " + item.productId());
            Warehouse warehouse = resolveWarehouse(item, product, posWarehouse, ecosystemId);
            scope.require(warehouse.getId());
            BigDecimal quantity = StockQuantity.validate(product, item.qty());
            InventoryBalanceId stock = new InventoryBalanceId(product.getId(), warehouse.getId());
            BigDecimal requested = requestedByStock.merge(stock, quantity, BigDecimal::add);
            inventoryBalanceService.assertSufficientStock(product.getId(), warehouse.getId(), requested);

            BigDecimal lineTotal = product.getPrice().multiply(quantity);
            lines.add(new ValidatedLine(product, warehouse, quantity, lineTotal));
        }
        return lines;
    }

    private Warehouse resolveWarehouse(
            QuoteRequest.Line item, Product product, Warehouse posWarehouse, UUID ecosystemId) {
        if (item.warehouseId() != null) {
            return warehouseRepository
                    .findByIdAndEcosystem_Id(item.warehouseId(), ecosystemId)
                    .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
        }
        return warehouseForProduct(product, posWarehouse);
    }

    private Warehouse warehouseForProduct(Product product, Warehouse posWarehouse) {
        if (posWarehouse != null) {
            return posWarehouse;
        }
        return product.getDefaultWarehouse();
    }

    private Warehouse resolvePosWarehouse(UUID ecosystemId) {
        if (posWarehouseId == null) {
            return null;
        }
        return warehouseRepository
                .findByIdAndEcosystem_Id(posWarehouseId, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("POS warehouse not found"));
    }

    private void assertAmountMatches(String field, BigDecimal actual, BigDecimal expected) {
        if (actual.setScale(expected.scale(), RoundingMode.HALF_UP).compareTo(expected) != 0) {
            throw new BusinessRuleException("Invalid " + field + ": expected " + expected + ", got " + actual,
                    "SALE_TOTAL_MISMATCH");
        }
    }

    private Transaction load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        return transactionRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Transaction not found"));
    }

    private static boolean visible(Transaction tx, WarehouseAccess.Scope scope) {
        return scope.workspaceWide() || (!tx.getItems().isEmpty()
                && tx.getItems().stream().allMatch(item -> scope.allows(item.warehouseId())));
    }

    private TransactionResponse toResponse(Transaction transaction) {
        List<TransactionLineItem> items = transaction.getItems();
        // Legacy receipts may have unknown currency or amounts. Preserve exactly what they recorded.
        boolean quoted = !items.isEmpty() && items.get(0).amounts() != null;
        int scale = quoted ? items.get(0).amounts().bookingPrecision() : 0;
        SalePayment payment = transaction.getPayment();
        return new TransactionResponse(
                transaction.getId(),
                items,
                quoted ? transaction.getSubtotal().setScale(scale) : transaction.getSubtotal(),
                quoted ? transaction.getTax().setScale(scale) : transaction.getTax(),
                quoted ? transaction.getTotal().setScale(scale) : transaction.getTotal(),
                transaction.getCurrency(),
                transaction.getCashier().getId(),
                transaction.getCashier().getName(),
                transaction.getStatus(),
                transaction.getCreatedAt(),
                payment == null ? List.of() : payment.tenders(),
                payment == null ? null : payment.change());
    }

    private record ValidatedLine(Product product, Warehouse warehouse, BigDecimal quantity, BigDecimal lineTotal) {}
    private record PreparedSale(List<ValidatedLine> lines, SaleQuote quote, SettingsResponse settings, Instant saleTime) {}
}
