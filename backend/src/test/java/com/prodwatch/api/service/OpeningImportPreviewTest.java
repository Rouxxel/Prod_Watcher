package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.UUID;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.imports.OpeningImportRequest;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest;
import com.prodwatch.api.error.OpeningImportConflictException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest.Columns;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class OpeningImportPreviewTest extends AbstractIntegrationTest {
    @Autowired OpeningImportPreview previews;
    @Autowired OpeningImportService imports;
    @Autowired ProductRepository products;
    @Autowired WarehouseRepository warehouses;
    @Autowired ProfileRepository profiles;
    @Autowired UserRoleRepository roles;
    @Autowired EcosystemRepository ecosystems;
    @Autowired StockMovementRepository movements;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private final CurrentUser worker = TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker);
    private Warehouse warehouse;
    private Product product;

    @BeforeEach
    void catalog() {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        warehouse = TestFixtures.saveWarehouse(warehouses, ecosystems, "Shop", "Berlin");
        assignWarehouse(warehouse.getId(), TestFixtures.WORKER_ID);
        product = Product.create("Coffee", "00123", "food", BigDecimal.ONE, warehouse, 0, new String[0]);
        product.setUnits(ProductUnit.KG, 3, new BigDecimal("2.250"), "0007", "0008");
        products.saveAndFlush(product);
    }

    @Test
    void mapsTextColumnsConvertsCasesAndNeverCreatesMovements() throws Exception {
        var request = new OpeningPreviewRequest("\uFEFFLocal\tCodigo\tUnidad\tCantidad\tArticulo\r\n" +
                warehouse.getId() + "\t0008\tCASE\t2\t00123\r\n", new Columns("Articulo", "Codigo", "Local", "Unidad", "Cantidad"));
        long initialCount = movements.count();
        mvc.perform(post("/api/v1/opening-imports/preview")
                .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(request)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.valid").value(true))
                .andExpect(jsonPath("$.rows[0].rowNumber").value(2))
                .andExpect(jsonPath("$.rows[0].resolvedSku").value("00123"))
                .andExpect(jsonPath("$.rows[0].barcode").value("0008"))
                .andExpect(jsonPath("$.rows[0].warehouseName").value("Shop"))
                .andExpect(jsonPath("$.rows[0].baseQuantity").value(4.5));
        String first = previews.preview(request, worker).previewId();
        assertThat(previews.preview(request, worker).previewId()).isEqualTo(first);
        product.setUnits(ProductUnit.KG, 3, BigDecimal.ONE, "0007", "0008");
        products.saveAndFlush(product);
        assertThat(previews.preview(request, worker).previewId()).isNotEqualTo(first);
        assertThat(movements.count()).isEqualTo(initialCount);
    }

    @Test
    void reportsOriginalRowNumbersAndRejectsWrongUnitPrecisionBarcodeAndWidth() {
        var result = previews.preview(request("00123\t0007\t%s\tKG\t0.750\n\n00123\t\t%s\tL\t1\n" +
                "00123\t0008\t%s\tKG\t1\n00123\t\t%s\tKG\t0.0001\n123\t\t%s\tKG\t1\textra"), worker);
        assertThat(result.valid()).isFalse();
        assertThat(result.rows().get(0).baseQuantity()).isEqualByComparingTo("0.750");
        assertThat(result.rows().get(1).rowNumber()).isEqualTo(4);
        assertThat(result.rows().get(1).errors()).containsExactly("INVALID_UNIT");
        assertThat(result.rows().get(2).errors()).containsExactly("BARCODE_UNIT_MISMATCH");
        assertThat(result.rows().get(3).errors()).containsExactly("INVALID_QUANTITY");
        assertThat(result.rows().get(4).errors()).containsExactly("COLUMN_COUNT", "UNKNOWN_SKU");
    }

    @Test
    void isolatesTenantProductsLocationsAndPreviewIdentity() {
        var other = TestFixtures.otherEcosystem(ecosystems);
        var otherUser = TestFixtures.currentUser(UUID.randomUUID(), other.getId(), AppRole.admin);
        var request = request("00123\t0007\t%s\tKG\t1");
        var result = previews.preview(request, otherUser);
        assertThat(result.previewId()).isNotEqualTo(previews.preview(request, worker).previewId());
        assertThat(result.rows().get(0).errors()).containsExactly("UNKNOWN_SKU", "UNKNOWN_BARCODE", "UNKNOWN_WAREHOUSE");
        assertThat(result.rows().get(0).productId()).isNull();
    }

    @Test
    void rejectsDuplicateHeadersAndUnauthorizedRoles() throws Exception {
        var malformed = new OpeningPreviewRequest("sku\tsku\n1\t2", null);
        assertThatThrownBy(() -> previews.preview(malformed, worker)).isInstanceOf(BusinessRuleException.class);
        var misspelled = new OpeningPreviewRequest(request("00123\t0007\t%s\tKG\t1").sheet(),
                new Columns("wrong", "barcode", "warehouseId", "unit", "quantity"));
        assertThatThrownBy(() -> previews.preview(misspelled, worker)).isInstanceOf(BusinessRuleException.class);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.CASHIER_ID, AppRole.cashier);
        mvc.perform(post("/api/v1/opening-imports/preview")
                .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID))
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(malformed)))
                .andExpect(status().isForbidden());
    }

    @Test
    void replaysConfirmedImportAndIsolatesReceipts() {
        var source = request("00123\t0007\t%s\tKG\t0.750");
        UUID key = UUID.randomUUID();
        var body = new OpeningImportRequest(key, previews.preview(source, worker).previewId(), source);
        long before = movements.count();
        var first = imports.apply(body, worker);
        assertThat(first.postedRows()).isEqualTo(1);
        assertThat(imports.apply(body, worker)).isEqualTo(first);
        assertThat(imports.get(key, worker)).isEqualTo(first);
        assertThat(movements.count()).isEqualTo(before + 1);
        var other = TestFixtures.otherEcosystem(ecosystems);
        var outsider = TestFixtures.currentUser(UUID.randomUUID(), other.getId(), AppRole.admin);
        assertThatThrownBy(() -> imports.get(key, outsider)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void rejectsPreviewThatNoLongerMatchesCaseConversion() {
        var source = request("00123\t0008\t%s\tCASE\t2");
        var body = new OpeningImportRequest(UUID.randomUUID(), previews.preview(source, worker).previewId(), source);
        product.setUnits(ProductUnit.KG, 3, BigDecimal.ONE, "0007", "0008");
        products.saveAndFlush(product);
        long before = movements.count();
        assertThatThrownBy(() -> imports.apply(body, worker))
                .isInstanceOf(OpeningImportConflictException.class);
        assertThat(movements.count()).isEqualTo(before);
    }

    private OpeningPreviewRequest request(String body) {
        return new OpeningPreviewRequest("sku\tbarcode\twarehouseId\tunit\tquantity\n" +
                body.replace("%s", warehouse.getId().toString()), null);
    }
}
