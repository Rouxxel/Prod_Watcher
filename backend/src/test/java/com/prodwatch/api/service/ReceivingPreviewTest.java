package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.http.MediaType.APPLICATION_PDF;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;

import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.product.SupplierPartInput;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class ReceivingPreviewTest extends AbstractIntegrationTest {
    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ProductService products;
    @Autowired private EcosystemRepository ecosystems;
    @Autowired private ProfileRepository profiles;
    @Autowired private UserRoleRepository roles;
    @Autowired private WarehouseRepository warehouses;

    @Test
    void previewsTextAndMatchesLiteralSupplierCodesWithoutPosting() throws Exception {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        TestFixtures.seedUserInEcosystem(profiles, roles, TestFixtures.otherEcosystem(ecosystems),
                TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        var workspace = TestFixtures.demoEcosystem(ecosystems);
        var actor = TestFixtures.currentUser(TestFixtures.ADMIN_ID, workspace.getId(), AppRole.admin);
        var warehouse = TestFixtures.saveWarehouse(warehouses, workspace, "Receiving site", "Fixture");
        var first = products.create(new ProductCreate("Synthetic part", "EMPI-TEST", "general", BigDecimal.TEN,
                "USD", warehouse.getId(), 0, List.of(), null, null,
                List.of(new SupplierPartInput("EMPI", "0012-AB"))), actor);
        var second = products.create(new ProductCreate("Other part", "OTHER-TEST", "general", BigDecimal.ONE,
                "USD", warehouse.getId(), 0, List.of(), null, null,
                List.of(new SupplierPartInput("Northstar Components", "0012-AB"))), actor);
        String firstPath = previewPath(first.supplierReferences().get(0).supplierId());
        String secondPath = previewPath(second.supplierReferences().get(0).supplierId());
        String parts = """
                {"partNumbers":["0012-AB","0012-ab","012-AB","0012-AB ","0012-AB"]}
                """;
        String admin = TestFixtures.bearerHeader(TestFixtures.ADMIN_ID);
        long movements = movementCount();

        mvc.perform(post(firstPath + "/pdf").header("Authorization", admin)
                        .contentType(APPLICATION_PDF).content(pdf(true, 1)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.text").value(containsString("0012-AB\t2.50\tpcs\t3.90")));
        mvc.perform(post(firstPath + "/matches").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(parts))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$['0012-AB']").value(first.id().toString()));
        mvc.perform(post(secondPath + "/matches").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(parts))
                .andExpect(status().isOk()).andExpect(jsonPath("$['0012-AB']").value(second.id().toString()));
        mvc.perform(post(firstPath + "/matches").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content("{\"partNumbers\":[12]}"))
                .andExpect(status().isBadRequest());

        mvc.perform(post(firstPath + "/pdf").header("Authorization", admin)
                        .contentType(APPLICATION_PDF).content(pdf(false, 1)))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("RECEIVING_DOCUMENT_UNREADABLE"));
        mvc.perform(post(firstPath + "/pdf").header("Authorization", admin)
                        .contentType(APPLICATION_PDF).content(new byte[1024 * 1024 + 1]))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("RECEIVING_DOCUMENT_LIMIT"));
        mvc.perform(post(firstPath + "/pdf").header("Authorization", admin)
                        .contentType(APPLICATION_PDF).content(pdf(false, 11)))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("RECEIVING_DOCUMENT_LIMIT"));
        mvc.perform(post(firstPath + "/matches").header("Authorization", TestFixtures.bearerHeader(TestFixtures.OTHER_ADMIN_ID))
                        .contentType(APPLICATION_JSON).content(parts))
                .andExpect(status().isNotFound());
        mvc.perform(post(firstPath + "/pdf").header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_PDF).content(pdf(true, 1)))
                .andExpect(status().isForbidden());
        assertThat(movementCount()).isEqualTo(movements);
        assertThat(products.get(first.id(), actor).stock()).isZero();
        assertThat(products.get(second.id(), actor).stock()).isZero();
    }

    private static String previewPath(Object supplierId) {
        return "/api/v1/suppliers/" + supplierId + "/receiving-preview";
    }

    private long movementCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM stock_movements", Long.class);
    }

    private static byte[] pdf(boolean includeText, int pageCount) throws Exception {
        try (var document = new PDDocument(); var output = new ByteArrayOutputStream()) {
            for (int i = 0; i < pageCount; i++) document.addPage(new PDPage());
            if (includeText) {
                try (var content = new PDPageContentStream(document, document.getPage(0))) {
                    content.beginText();
                    content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 11);
                    content.newLineAtOffset(20, 700);
                    content.showText("Code   Qty   Unit   Price");
                    content.newLineAtOffset(0, -20);
                    content.showText("0012-AB   2.50   pcs   3.90");
                    content.endText();
                }
            }
            document.save(output);
            return output.toByteArray();
        }
    }
}
