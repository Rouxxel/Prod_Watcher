package com.prodwatch.api.service;

import static com.prodwatch.api.dto.product.ProductTax.PriceConvention.GROSS;
import static com.prodwatch.api.dto.product.ProductTax.PriceConvention.NET;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.product.ProductTax;
import com.prodwatch.api.dto.product.ProductUpdate;
import com.prodwatch.api.dto.product.TaxRate;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;

import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class ProductTaxServiceTest extends AbstractIntegrationTest {
    private static final Instant START = Instant.parse("2025-01-01T00:00:00Z");
    private final CurrentUser admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);

    @Autowired ProductTaxService taxes;
    @Autowired ProductService catalog;
    @Autowired ProductRepository products;
    @Autowired WarehouseRepository warehouses;
    @Autowired EcosystemRepository ecosystems;
    @Autowired ProfileRepository profiles;
    @Autowired UserRoleRepository roles;
    @Autowired EntityManager entities;
    @Autowired MockMvc mvc;
    private Warehouse warehouse;

    @BeforeEach
    void setUp() {
        TestFixtures.seedUser(profiles, roles, ecosystems, admin.getUserId(), AppRole.admin);
        warehouse = TestFixtures.saveWarehouse(warehouses, ecosystems, "Fixture", "Warehouse");
        entities.flush();
    }

    private Product create(String sku, ProductTax tax) {
        var result = catalog.create(new ProductCreate(sku, sku, "general", BigDecimal.TEN, "USD",
                warehouse.getId(), 0, List.of(), null, tax), admin);
        return products.findById(result.id()).orElseThrow();
    }

    @Test
    void selectsEachSkuAtTheSaleInstantAndNeverRevivesExpiredRates() {
        Instant change = START.plusSeconds(10);
        Instant end = change.plusSeconds(5);
        taxes.addRate(new TaxRate("A", START, null, new BigDecimal("0.135"), false), admin);
        taxes.addRate(new TaxRate("A", change, end, new BigDecimal("0.075"), false), admin);
        taxes.addRate(new TaxRate("B", START, null, BigDecimal.ZERO, true), admin);
        var gross = create("gross", new ProductTax("A", GROSS));
        var net = create("exempt", new ProductTax("B", NET));
        var legacy = create("legacy", null);
        var workspace = admin.getEcosystemId();
        assertThat(taxes.effectiveRate(workspace, legacy, START)).isEmpty();
        assertThat(taxes.effectiveRate(workspace, gross, change.minusNanos(1)).orElseThrow().rate())
                .isEqualByComparingTo("0.135");
        assertThat(taxes.effectiveRate(workspace, gross, change).orElseThrow().rate()).isEqualByComparingTo("0.075");
        assertThat(taxes.effectiveRate(workspace, net, change).orElseThrow().exempt()).isTrue();
        assertThatThrownBy(() -> taxes.effectiveRate(workspace, gross, end)).isInstanceOf(BusinessRuleException.class);
        assertThatThrownBy(() -> taxes.effectiveRate(workspace, gross, START.minusSeconds(1)))
                .isInstanceOf(BusinessRuleException.class);

        var updated = catalog.update(net.getId(), new ProductUpdate("Renamed", null, null, null,
                null, null, null, null), admin);
        assertThat(updated.tax()).isEqualTo(new ProductTax("B", NET));
        entities.clear();
        assertThat(catalog.get(gross.getId(), admin).tax()).isEqualTo(new ProductTax("A", GROSS));
    }

    @Test
    void ratesAndAssignmentsStayWithinTheWorkspace() {
        var other = TestFixtures.otherEcosystem(ecosystems);
        TestFixtures.seedUserInEcosystem(profiles, roles, other, TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        entities.flush();
        var otherAdmin = TestFixtures.currentUser(TestFixtures.OTHER_ADMIN_ID, other.getId(), AppRole.admin);
        taxes.addRate(new TaxRate("shared", START, null, new BigDecimal("0.04"), false), otherAdmin);
        taxes.addRate(new TaxRate("shared", START, null, BigDecimal.ZERO, true), admin);
        taxes.addRate(new TaxRate("foreign", START, null, BigDecimal.ONE, false), otherAdmin);
        var local = create("local", new ProductTax("shared", NET));
        assertThat(taxes.schedule(admin)).extracting(TaxRate::categoryCode).containsExactly("shared");
        assertThat(taxes.effectiveRate(admin.getEcosystemId(), local, START).orElseThrow().exempt()).isTrue();
        assertThatThrownBy(() -> taxes.effectiveRate(other.getId(), local, START)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> create("wrong", new ProductTax("foreign", GROSS))).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void validatesRatesAndAdminRoleAtTheApiBoundary() throws Exception {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        String route = "/api/v1/settings/tax-rates";
        String body = """
                {"categoryCode":"demo","rate":0.032,"exempt":false,"effectiveFrom":"2025-01-01T00:00:00Z"}
                """;
        mvc.perform(post(route).contentType(APPLICATION_JSON).content(body)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isForbidden());
        mvc.perform(post(route).contentType(APPLICATION_JSON).content(body.replace("false", "true"))
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID)))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post(route).contentType(APPLICATION_JSON).content(body)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID)))
                .andExpect(status().isCreated());
    }
}
