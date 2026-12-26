package com.prodwatch.api.service;

import com.prodwatch.api.error.BusinessRuleException;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Writes the small subset of SpreadsheetML needed for inventory tables, one row at a time. */
final class InventoryWorkbook implements InventoryReportTables.Output {
    static final String CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String XML = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
    private static final String MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static final String DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String PKG = "http://schemas.openxmlformats.org/package/2006/";
    private static final Pattern ESCAPED_CHARACTER = Pattern.compile("_(?=x[0-9A-Fa-f]{4}_)");
    private static final long MAX_UNCOMPRESSED_CHARACTERS = 128L * 1024 * 1024;
    private final ZipOutputStream zip;
    private final BufferedWriter writer;
    private final List<String> names = new ArrayList<>();
    private long characters;

    InventoryWorkbook(OutputStream output) {
        zip = new ZipOutputStream(output);
        writer = new BufferedWriter(new OutputStreamWriter(zip, StandardCharsets.UTF_8));
    }

    Sheet sheet(String name, String... headers) throws IOException {
        names.add(name);
        begin("xl/worksheets/sheet" + names.size() + ".xml");
        write("<worksheet xmlns=\"" + MAIN + "\"><sheetViews><sheetView workbookViewId=\"0\">"
                + "<pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/>"
                + "</sheetView></sheetViews><cols>");
        for (int i = 0; i < headers.length; i++) {
            write("<col min=\"" + (i + 1) + "\" max=\"" + (i + 1) + "\" width=\""
                    + Math.max(24, headers[i].length() + 4) + "\" customWidth=\"1\"/>");
        }
        write("</cols><sheetData>");
        Sheet sheet = new Sheet(headers.length);
        sheet.row((Object[]) headers);
        return sheet;
    }

    @Override
    public Sheet table(InventoryReportTables.Section section, String title, String... headers) throws IOException {
        return sheet(title, headers);
    }

    @Override
    public boolean spreadsheet() {
        return true;
    }

    final class Sheet implements InventoryReportTables.Table {
        private final int columns;
        private int count;

        private Sheet(int columns) {
            this.columns = columns;
        }

        @Override
        public void row(Object... cells) throws IOException {
            if (++count > 1_048_576 || cells.length != columns) throw tooLarge();
            write("<row r=\"" + count + "\">");
            for (int index = 0; index < cells.length; index++) {
                Object value = cells[index];
                if (value == null) continue;
                String address = column(index) + count;
                // Excel preserves only 15 significant digits in numeric cells.
                if (value instanceof Number number && (!(number instanceof BigDecimal decimal)
                        || decimal.stripTrailingZeros().precision() <= 15)) {
                    String numeric = number instanceof BigDecimal decimal ? decimal.toPlainString() : number.toString();
                    write("<c r=\"" + address + "\"><v>" + numeric + "</v></c>");
                } else {
                    String data = value instanceof BigDecimal decimal ? decimal.toPlainString() : value.toString();
                    if (data.length() > 32_767) throw tooLarge();
                    write("<c r=\"" + address + "\" t=\"inlineStr\"><is><t xml:space=\"preserve\">"
                            + escape(data) + "</t></is></c>");
                }
            }
            write("</row>");
        }

        @Override
        public void close() throws IOException {
            write("</sheetData><autoFilter ref=\"A1:" + column(columns - 1) + count + "\"/></worksheet>");
            end();
        }
    }

    @Override
    public void finish() throws IOException {
        begin("[Content_Types].xml");
        write("<Types xmlns=\"" + PKG + "content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>");
        for (int i = 1; i <= names.size(); i++) {
            write("<Override PartName=\"/xl/worksheets/sheet" + i + ".xml\" "
                    + "ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
        }
        write("</Types>");
        end();

        begin("_rels/.rels");
        write("<Relationships xmlns=\"" + PKG + "relationships\"><Relationship Id=\"rId1\" Type=\""
                + DOC_REL + "/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
        end();

        begin("xl/_rels/workbook.xml.rels");
        write("<Relationships xmlns=\"" + PKG + "relationships\">");
        for (int i = 1; i <= names.size(); i++) {
            write("<Relationship Id=\"rId" + i + "\" Type=\"" + DOC_REL
                    + "/worksheet\" Target=\"worksheets/sheet" + i + ".xml\"/>");
        }
        write("</Relationships>");
        end();

        begin("xl/workbook.xml");
        write("<workbook xmlns=\"" + MAIN + "\" xmlns:r=\"" + DOC_REL + "\"><sheets>");
        for (int i = 1; i <= names.size(); i++) {
            write("<sheet name=\"" + escape(names.get(i - 1)) + "\" sheetId=\"" + i + "\" r:id=\"rId" + i + "\"/>");
        }
        write("</sheets></workbook>");
        end();
    }

    private void begin(String path) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        write(XML);
    }

    private void end() throws IOException {
        writer.flush();
        zip.closeEntry();
    }

    private void write(String value) throws IOException {
        characters += value.length();
        if (characters > MAX_UNCOMPRESSED_CHARACTERS) throw tooLarge();
        writer.write(value);
    }

    private static String column(int index) {
        return index < 26 ? String.valueOf((char) ('A' + index))
                : column(index / 26 - 1) + column(index % 26);
    }

    private static String escape(String value) {
        String text = ESCAPED_CHARACTER.matcher(value).replaceAll("_x005F_");
        StringBuilder escaped = new StringBuilder(text.length());
        text.codePoints().forEach(character -> {
            switch (character) {
                case '&' -> escaped.append("&amp;");
                case '<' -> escaped.append("&lt;");
                case '>' -> escaped.append("&gt;");
                case '"' -> escaped.append("&quot;");
                case '\t', '\n', '\r' -> escaped.append("&#").append(character).append(';');
                default -> {
                    if (character < 32 || character == 0xfffe || character == 0xffff
                            || character >= 0xd800 && character <= 0xdfff) {
                        escaped.append(String.format("_x%04X_", character));
                    } else {
                        escaped.appendCodePoint(character);
                    }
                }
            }
        });
        return escaped.toString();
    }

    private static BusinessRuleException tooLarge() {
        return new BusinessRuleException("Workbook exceeds the export limit", "REPORT_WORKBOOK_LIMIT");
    }

    @Override
    public void close() throws IOException {
        zip.close();
    }
}
