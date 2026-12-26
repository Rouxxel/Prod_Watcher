package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.prodwatch.api.error.BusinessRuleException;
import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;

class InventoryWorkbookTest {

    @Test
    void writesFilterableTablesWithExactNumbersAndLiteralText() throws Exception {
        var output = new ByteArrayOutputStream();
        try (var book = new InventoryWorkbook(output)) {
            try (var rows = book.sheet("Auditoría", "Barcode", "Name", "Value", "Exact amount")) {
                rows.row("000123", "=Café & <stock>\n_x0041_", new BigDecimal("1000.0000"),
                        new BigDecimal("999999999.9991234"));
            }
            book.finish();
        }

        Map<String, String> parts = new HashMap<>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(output.toByteArray()))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                parts.put(entry.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        assertThat(parts).containsKeys("[Content_Types].xml", "_rels/.rels",
                "xl/_rels/workbook.xml.rels", "xl/workbook.xml", "xl/worksheets/sheet1.xml");
        assertThat(parts.get("xl/workbook.xml")).contains("name=\"Auditoría\"");
        assertThat(parts.get("xl/worksheets/sheet1.xml"))
                .contains("<autoFilter ref=\"A1:D2\"/>", "state=\"frozen\"",
                        "<c r=\"A2\" t=\"inlineStr\">", ">000123</t>",
                        "=Café &amp; &lt;stock&gt;&#10;_x005F_x0041_",
                        "<c r=\"C2\"><v>1000.0000</v></c>",
                        "<c r=\"D2\" t=\"inlineStr\">", ">999999999.9991234</t>")
                .doesNotContain("<f>");
    }

    @Test
    void rejectsAValueExcelCannotStoreWithoutTruncation() throws Exception {
        try (var book = new InventoryWorkbook(new ByteArrayOutputStream());
             var rows = book.sheet("Inventory Audit", "Details")) {
            assertThatThrownBy(() -> rows.row("x".repeat(32_768)))
                    .isInstanceOfSatisfying(BusinessRuleException.class,
                            error -> assertThat(error.getCode()).isEqualTo("REPORT_WORKBOOK_LIMIT"));
        }
    }
}
