package com.prodwatch.api.service;

import java.nio.file.Path;
import java.time.ZoneId;

import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.service.InventoryReportTables.Context;
import com.prodwatch.api.service.InventoryReportTables.Section;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class InventoryReportPdfTest {
    private static final Context CONTEXT = new Context("fixture-cutoff", "2023-03-26", ZoneId.of("Europe/Berlin"),
            "2023-03-26T23:59:59+02:00", "2026-10-14T12:30:00+02:00", null, null, false, true);
    private static final String[] AUDIT_COLUMNS = {"ID de auditoría", "Registrado", "Código de acción",
            "Código de entidad", "ID de entidad", "Nombre de entidad", "ID de responsable",
            "Responsable", "ID de almacenes", "Detalles"};

    @TempDir Path testDirectory;

    @Test
    void repeatsHeadersAndFinishesARecordThatSpansSeveralPages() throws Exception {
        Path file = testDirectory.resolve("audit.pdf");
        String details = "Inicio de revisión\n" + "áéíóú ñü ß € ".repeat(900) + "\nFin de revisión";
        try (var pdf = new InventoryReportPdf(file, CONTEXT, Section.AUDIT)) {
            try (var table = pdf.table(Section.AUDIT, "Auditoría de inventario", AUDIT_COLUMNS)) {
                table.row("auditoría-1", null, null, null, null, null, null, null, null, details);
            }
            pdf.finish();
        }

        try (var document = Loader.loadPDF(file.toFile())) {
            assertThat(document.getNumberOfPages()).isGreaterThan(2);
            var stripper = new PDFTextStripper();
            String all = stripper.getText(document);
            assertThat(all).contains("Inicio de revisión", "Fin de revisión", "áéíóú ñü ß €");
            assertThat(all.chars().filter(c -> c == '€').count()).isEqualTo(900);
            for (int index = 1; index <= document.getNumberOfPages(); index++) {
                stripper.setStartPage(index);
                stripper.setEndPage(index);
                assertThat(stripper.getText(document)).contains("Auditoría de inventario", "Detalles", "Página " + index,
                        "fixture-cutoff", "Almacenes asignados", "2026-10-14T12:30:00+02:00");
            }
        }
    }

    @Test
    void oversizedOrUnsupportedTextFailsBeforeSavingTheFile() throws Exception {
        Path file = testDirectory.resolve("audit.pdf");
        try (var pdf = new InventoryReportPdf(file, CONTEXT, Section.AUDIT);
             var table = pdf.table(Section.AUDIT, "Auditoría de inventario", AUDIT_COLUMNS)) {
            assertThatThrownBy(() -> table.row("a".repeat(32_768), null, null, null, null, null, null, null, null, null))
                    .isInstanceOfSatisfying(BusinessRuleException.class,
                            error -> assertThat(error.getCode()).isEqualTo("REPORT_PDF_LIMIT"));
            assertThatThrownBy(() -> table.row("🧪", null, null, null, null, null, null, null, null, null))
                    .isInstanceOfSatisfying(BusinessRuleException.class,
                            error -> assertThat(error.getCode()).isEqualTo("REPORT_PDF_UNSUPPORTED_TEXT"));
        }
        assertThat(file).doesNotExist();
    }
}
