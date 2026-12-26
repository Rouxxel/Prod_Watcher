package com.prodwatch.api.controller.pos;

import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.reports.BestSellers;
import com.prodwatch.api.dto.reports.SalesSummary;
import com.prodwatch.api.dto.reports.SettlementClose;
import com.prodwatch.api.dto.reports.SettlementReport;
import com.prodwatch.api.dto.transaction.QuoteRequest;
import com.prodwatch.api.dto.transaction.SaleQuote;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.transaction.TransactionResponse;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.TransactionStatus;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.service.PostingOperations;
import com.prodwatch.api.service.SettlementReportService;
import com.prodwatch.api.service.TransactionService;

import io.swagger.v3.oas.annotations.tags.Tag;

import jakarta.validation.Valid;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(
        "${config.endpoints.transactions_endpoint.endpoint_prefix}${config.endpoints.transactions_endpoint.endpoint_route}")
@Tag(name = "transactions")
public class TransactionsController {

    private final PostingOperations posting;
    private final TransactionService transactionService;
    private final SettlementReportService settlement;

    public TransactionsController(TransactionService transactionService, PostingOperations posting,
            SettlementReportService settlement) {
        this.posting = posting;
        this.transactionService = transactionService;
        this.settlement = settlement;
    }

    @RateLimit("transactions_endpoint")
    @GetMapping
    public List<TransactionResponse> list(
            @RequestParam(required = false) UUID cashierId,
            @RequestParam(required = false) TransactionStatus status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.cashier, AppRole.inspector);
        return transactionService.list(cashierId, status, from, to, user);
    }

    @RateLimit("transactions_endpoint")
    @GetMapping("/settlement")
    public SettlementReport settlement(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate businessDate,
            @RequestParam(required = false) UUID warehouseId,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.cashier, AppRole.inspector);
        return settlement.daily(businessDate, warehouseId, user);
    }

    @RateLimit("transactions_endpoint")
    @GetMapping("/settlement/monthly")
    public SalesSummary monthlySettlement(
            @RequestParam @DateTimeFormat(pattern = "uuuu-MM") YearMonth businessMonth,
            @RequestParam(required = false) UUID warehouseId,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.cashier, AppRole.inspector);
        return settlement.monthly(businessMonth, warehouseId, user);
    }

    @RateLimit("transactions_endpoint")
    @GetMapping("/settlement/best-sellers")
    public BestSellers bestSellers(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) UUID warehouseId,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.cashier, AppRole.inspector);
        return settlement.bestSellers(from, to, warehouseId, user);
    }

    @RateLimit("transactions_endpoint")
    @GetMapping("/settlement/close")
    public SettlementClose settlementClose(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate businessDate,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin);
        return settlement.closed(businessDate, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping("/settlement/close")
    public SettlementClose closeSettlement(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate businessDate,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin);
        return settlement.close(businessDate, user);
    }

    @RateLimit("transactions_endpoint")
    @GetMapping("/{id}")
    public TransactionResponse get(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.cashier, AppRole.inspector);
        return transactionService.get(id, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping("/quote")
    public SaleQuote quote(@Valid @RequestBody QuoteRequest body, @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.cashier);
        return transactionService.quote(body, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public TransactionResponse checkout(
            @Valid @RequestBody TransactionCreate body,
            @RequestHeader(value = "Idempotency-Key", required = false) UUID key,
            @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.cashier);
        return posting.checkout(key, body, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping("/{id}/refund")
    public TransactionResponse refund(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin);
        return transactionService.refund(id, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping("/{id}/void")
    public TransactionResponse voidTransaction(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin);
        return transactionService.voidTransaction(id, user);
    }
}
