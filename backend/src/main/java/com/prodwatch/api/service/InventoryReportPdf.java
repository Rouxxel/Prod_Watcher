package com.prodwatch.api.service;

import java.awt.Color;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.service.InventoryReportTables.Context;
import com.prodwatch.api.service.InventoryReportTables.Section;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType0Font;

/** Writes each report table in row order, using a disk-backed PDF stream cache. */
final class InventoryReportPdf implements InventoryReportTables.Output {
    private static final String FONT = "/org/apache/pdfbox/resources/ttf/LiberationSans-Regular.ttf";
    private static final int MAX_PAGES = 2_000;
    private static final int MAX_CELL_LENGTH = 32_767;
    private static final float MARGIN = 28;
    private static final float BOTTOM = 42;
    private static final float PAD = 4;
    private static final float TEXT = 9;
    private static final float MIN_NUMBER_TEXT = 8;
    private static final float LINE = 12;
    private static final Color INK = new Color(35, 29, 35);
    private static final Color BURGUNDY = new Color(103, 28, 53);
    private static final Color ALTERNATE = new Color(247, 243, 245);
    private static final Color RULE = new Color(214, 201, 207);

    private final PDDocument document = new PDDocument(IOUtils.createTempFileOnlyStreamCache());
    private final Map<Integer, Float> characterWidths = new HashMap<>();
    private final Path path;
    private final Context context;
    private PDType0Font font;
    private PDPageContentStream page;

    InventoryReportPdf(Path path, Context context, Section only) {
        this.path = path;
        this.context = context;
        document.getDocumentInformation().setTitle(context.label(only == null ? "Inventory report|Informe de inventario" : only.title));
        document.getDocumentCatalog().setLanguage(context.spanish() ? "es" : "en");
    }

    @Override
    public PdfTable table(Section section, String name, String... columns) throws IOException {
        if (font == null) {
            try (var fontData = PDDocument.class.getResourceAsStream(FONT)) {
                if (fontData == null) throw new IOException("Missing inventory PDF font");
                font = PDType0Font.load(document, fontData);
            }
        }
        return new PdfTable(section, name, columns);
    }

    @Override
    public void finish() throws IOException {
        document.save(path.toFile());
    }

    @Override
    public void close() throws IOException {
        try {
            closePage();
        } finally {
            document.close();
        }
    }

    private void closePage() throws IOException {
        if (page == null) return;
        try {
            page.close();
        } finally {
            page = null;
        }
    }

    private record Cell(List<String> lines, boolean numeric, float fontSize) {}

    final class PdfTable implements InventoryReportTables.Table {
        private final String name;
        private final float[] widths;
        private final float pageWidth;
        private final float pageHeight;
        private final List<Cell> headers;
        private final int headerLines;
        private int rows;
        private float y;
        private float bodyTop;

        private PdfTable(Section section, String name, String[] columns) throws IOException {
            this.name = name;
            PDRectangle paper = columns.length > 11 ? PDRectangle.A3 : PDRectangle.A4;
            this.pageWidth = paper.getHeight();
            this.pageHeight = paper.getWidth();
            this.widths = columnWidths(section, pageWidth - 2 * MARGIN);
            this.headers = layout(columns);
            this.headerLines = lineCount(headers);
            nextPage();
        }

        @Override
        public void row(Object... values) throws IOException {
            if (values.length != widths.length) throw new IOException("Inventory PDF column count mismatch");
            List<Cell> cells = layout(values);
            int lines = lineCount(cells);
            if (lines > availableLines() && y < bodyTop) nextPage();
            for (int offset = 0; offset < lines;) {
                int count = Math.min(lines - offset, availableLines());
                draw(cells, offset, count, rows % 2 == 0 ? Color.WHITE : ALTERNATE, INK);
                offset += count;
                if (offset < lines) nextPage();
            }
            rows++;
        }

        private int availableLines() {
            return (int) ((y - BOTTOM - 2 * PAD) / LINE);
        }

        @Override
        public void close() throws IOException {
            if (rows == 0 && page != null) {
                page.setNonStrokingColor(INK);
                text(context.label("No rows in this section.|No hay filas en esta sección."), MARGIN + PAD, y - 17, TEXT);
            }
            closePage();
        }

        private void nextPage() throws IOException {
            closePage();
            if (document.getNumberOfPages() >= MAX_PAGES) throw tooLarge();
            var sheet = new PDPage(new PDRectangle(pageWidth, pageHeight));
            document.addPage(sheet);
            page = new PDPageContentStream(document, sheet);
            page.setNonStrokingColor(BURGUNDY);
            float top = pageHeight - MARGIN;
            text(name, MARGIN, top - 16, 19);
            page.setNonStrokingColor(INK);
            text(context.label("Business day|Fecha comercial") + ": " + context.day() + "  •  "
                    + context.label("Business time zone|Zona horaria comercial") + ": " + context.zone(), MARGIN, top - 33, TEXT);
            text(context.label("Ledger cutoff|Corte de inventario") + ": " + context.ledgerCutoff() + "  •  "
                    + context.label("Report cutoff ID|ID de corte") + ": " + context.cutoff(), MARGIN, top - 46, TEXT);
            text(context.label("Catalog and prices captured at|Catálogo y precios al") + ": " + context.capturedAt(),
                    MARGIN, top - 59, TEXT);
            String scope = context.label("Warehouse scope|Alcance por almacén") + ": " + context.scope();
            if (context.warehouseId() != null) scope += " (" + context.warehouseId() + ")";
            if (context.productId() != null) scope += "  •  " + context.label("Product ID|ID de producto") + ": " + context.productId();
            text(scope, MARGIN, top - 72, TEXT);
            String pageNumber = context.label("Page|Página") + " " + document.getNumberOfPages();
            text(pageNumber, pageWidth - MARGIN - width(pageNumber, TEXT), 23, TEXT);

            y = top - 84;
            draw(headers, 0, headerLines, BURGUNDY, Color.WHITE);
            bodyTop = y;
        }

        private List<Cell> layout(Object[] values) throws IOException {
            List<Cell> cells = new ArrayList<>(values.length);
            for (int i = 0; i < values.length; i++) {
                Object value = values[i];
                String text = value == null ? "" : value instanceof BigDecimal decimal ? decimal.toPlainString() : value.toString();
                float maxWidth = widths[i] - 2 * PAD;
                boolean numeric = value instanceof Number;
                float size = numeric ? numberFontSize(text, maxWidth) : TEXT;
                cells.add(new Cell(wrap(text, maxWidth, size), numeric, size));
            }
            return cells;
        }

        private void draw(List<Cell> cells, int offset, int count, Color background, Color foreground) throws IOException {
            float height = 2 * PAD + count * LINE;
            float bottom = y - height;
            page.setNonStrokingColor(background);
            page.addRect(MARGIN, bottom, pageWidth - 2 * MARGIN, height);
            page.fill();
            page.setStrokingColor(RULE);
            page.setLineWidth(0.35f);
            page.moveTo(MARGIN, bottom);
            page.lineTo(pageWidth - MARGIN, bottom);
            float x = MARGIN;
            for (float width : widths) {
                page.moveTo(x, y);
                page.lineTo(x, bottom);
                x += width;
            }
            page.moveTo(x, y);
            page.lineTo(x, bottom);
            page.stroke();

            x = MARGIN;
            page.setNonStrokingColor(foreground);
            for (int i = 0; i < cells.size(); i++) {
                Cell cell = cells.get(i);
                for (int line = offset; line < Math.min(offset + count, cell.lines().size()); line++) {
                    String value = cell.lines().get(line);
                    if (value.isEmpty()) continue;
                    float left = cell.numeric() ? x + widths[i] - PAD - width(value, cell.fontSize()) : x + PAD;
                    text(value, left, y - PAD - TEXT - (line - offset) * LINE, cell.fontSize());
                }
                x += widths[i];
            }
            y = bottom;
        }
    }

    private void text(String value, float x, float y, float size) throws IOException {
        page.beginText();
        page.setFont(font, size);
        page.newLineAtOffset(x, y);
        page.showText(value);
        page.endText();
    }

    private float numberFontSize(String value, float maxWidth) throws IOException {
        float regularWidth = width(value, TEXT);
        if (regularWidth <= maxWidth) return TEXT;
        float fitted = TEXT * maxWidth / regularWidth - 0.01f;
        return fitted >= MIN_NUMBER_TEXT ? fitted : TEXT;
    }

    private List<String> wrap(String value, float maxWidth, float fontSize) throws IOException {
        if (value.length() > MAX_CELL_LENGTH) throw tooLarge();
        List<String> lines = new ArrayList<>();
        for (String paragraph : value.replace("\t", "    ").split("\\R", -1)) {
            int start = 0, next = 0, breakAt = 0;
            float used = 0;
            while (next < paragraph.length()) {
                int codePoint = paragraph.codePointAt(next);
                float glyph = characterWidth(codePoint) * fontSize;
                if (used + glyph > maxWidth && next > start) {
                    int end = breakAt > start ? breakAt : next;
                    lines.add(paragraph.substring(start, end));
                    start = next = end;
                    used = 0;
                } else {
                    next += Character.charCount(codePoint);
                    used += glyph;
                    if (codePoint == ' ' || (codePoint == '-' && next > start + 1)) breakAt = next;
                }
            }
            lines.add(paragraph.substring(start));
        }
        return lines;
    }

    private float characterWidth(int codePoint) throws IOException {
        Float cached = characterWidths.get(codePoint);
        if (cached != null) return cached;
        try {
            float width = font.getStringWidth(Character.toString(codePoint)) / 1_000;
            characterWidths.put(codePoint, width);
            return width;
        } catch (IllegalArgumentException ex) {
            throw new BusinessRuleException("A report field contains text that the PDF font cannot render",
                    "REPORT_PDF_UNSUPPORTED_TEXT");
        }
    }

    private float width(String text, float size) throws IOException {
        return font.getStringWidth(text) * size / 1_000;
    }

    private static int lineCount(List<Cell> cells) {
        return cells.stream().mapToInt(cell -> cell.lines().size()).max().orElse(1);
    }

    private static float[] columnWidths(Section section, float width) {
        float[] weights = switch (section) {
            case SUMMARY -> new float[]{1.6f, 1, 0.7f, 2.1f, 0.65f, 0.62f, 0.79f, 0.62f, 0.62f, 0.72f, 0.9f};
            case PRODUCTS -> new float[]{1.2f, 0.9f, 1.2f, 0.9f, 0.64f, 0.78f, 0.76f, 0.84f, 0.84f, 1,
                    0.82f, 1.3f, 1.28f, 1.28f, 0.78f, 0.78f, 0.86f, 0.65f, 0.78f, 0.92f, 0.84f, 0.84f, 0.84f, 1.12f};
            case WAREHOUSES -> new float[]{1.2f, 1.2f, 1.7f, 0.9f, 1.1f, 1.1f};
            case STOCK -> new float[]{1, 1, 1, 0.9f, 1.2f, 0.75f, 0.8f, 0.9f, 0.8f, 0.8f, 0.8f, 0.65f, 0.9f, 1.1f};
            case MOVEMENTS -> new float[]{1.1f, 1.15f, 0.9f, 1.1f, 1, 1.1f, 0.9f, 1.2f, 0.65f, 0.88f, 0.88f, 0.9f,
                    0.9f, 1, 1, 0.9f, 0.9f, 1.3f, 1.15f, 1, 1};
            case AUDIT -> new float[]{1.05f, 1.1f, 0.9f, 0.7f, 1.05f, 1, 1.05f, 0.85f, 1.1f, 2.5f};
        };
        float total = 0;
        for (float weight : weights) total += weight;
        for (int i = 0; i < weights.length; i++) weights[i] *= width / total;
        return weights;
    }

    private static BusinessRuleException tooLarge() {
        return new BusinessRuleException("PDF exceeds the export limit", "REPORT_PDF_LIMIT");
    }
}
