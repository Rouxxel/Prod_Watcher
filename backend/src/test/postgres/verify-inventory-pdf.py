"""Compare visible PDF table cells with the workbook from the same cutoff and scope.

Requires PyMuPDF. Set PRODWATCH_PDF_EVIDENCE_DIR to retain a Spanish sample and PNG previews.
"""
import os
import shutil
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as xml
from zipfile import ZipFile

import pymupdf


NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
SECTIONS = {1: "products", 2: "warehouses", 4: "stock-movements", 5: "inventory-audit"}


def compact(value):
    return "".join(value.split())


def workbook_tables(path):
    tables = {}
    with ZipFile(path) as zipfile:
        sheets = xml.fromstring(zipfile.read("xl/workbook.xml"))
        for index, sheet in enumerate(sheets.findall("m:sheets/m:sheet", NS), 1):
            table = xml.fromstring(zipfile.read(f"xl/worksheets/sheet{index}.xml"))
            rows = []
            for row in table.findall("m:sheetData/m:row", NS):
                cells = {}
                for cell in row.findall("m:c", NS):
                    column = cell.attrib["r"].rstrip("0123456789")
                    value = cell.findtext("m:v", namespaces=NS)
                    if value is None:
                        value = cell.findtext("m:is/m:t", default="", namespaces=NS)
                    cells[column] = compact(value)
                rows.append(cells)
            columns = list(rows[0])
            tables[sheet.get("name")] = [tuple(row.get(col, "") for col in columns) for row in rows]
    return tables


def visible_table(page):
    words = page.get_text("words")
    paths = page.get_drawings()
    assert len(paths) % 2 == 0
    for fill, grid in zip(paths[::2], paths[1::2]):
        assert fill["type"] == "f" and grid["type"] == "s"
        row = fill["rect"]
        breaks = [first.x for kind, first, last in grid["items"] if kind == "l" and first.x == last.x]
        assert all(left < right for left, right in zip(breaks, breaks[1:]))
        cells = [[] for _ in breaks[1:]]
        for x0, y0, x1, y1, word, *_ in words:
            if not row.y0 < (y0 + y1) / 2 < row.y1:
                continue
            for index, (left, right) in enumerate(zip(breaks, breaks[1:])):
                if left <= (x0 + x1) / 2 < right:
                    assert x0 >= left - 0.2 and x1 <= right + 0.2, (page.number, word, left, right)
                    cells[index].append(word)
                    break
            else:
                raise AssertionError(f"Table text outside the column grid on page {page.number + 1}")
        yield tuple(compact(" ".join(cell)) for cell in cells)


def pdf_tables(path, expected, cutoff, scope, language):
    for title in expected.keys() & {"Products", "Productos"}:
        columns = expected[title][0]
        image_header = "ImageURLs" if language == "en" else "URLdeimágenes"
        index = columns.index(image_header)
        expected = dict(expected)
        expected[title] = [row[:index] + row[index + 1:] for row in expected[title]]
    report = {}
    page_counts = Counter()
    document_text = []
    with pymupdf.open(path) as document:
        for page in document:
            lines = page.get_text().splitlines()
            title = lines[0].strip()
            assert title in expected, (path, title)
            assert ("Page " if language == "en" else "Página ") + str(page.number + 1) in lines
            assert cutoff in page.get_text() and scope in page.get_text()
            assert "Europe/Berlin" in lines[1]
            assert lines[3].startswith(("Catalog and prices captured at:", "Catálogo y precios al:"))
            rows = list(visible_table(page))
            assert rows.pop(0) == expected[title][0], (path, title, "header")
            if len(expected[title]) == 1:
                assert ("No rows in this section." if language == "en" else "No hay filas en esta sección.") in lines
            report.setdefault(title, []).extend(rows)
            page_counts[title] += 1
            document_text.extend(lines)

    assert list(report) == list(expected)
    for title, actual in report.items():
        # The XLSX has one spreadsheet-specific precision note. Each export labels
        # its own catalog/price capture time. All other displayed table cells match.
        ignored = {"Spreadsheetprecision", "Precisióndelahojadecálculo",
                   "Catalogandpricescapturedat", "Catálogoypreciosal"}
        wanted = [row for row in expected[title][1:] if row[0] not in ignored]
        actual = [row for row in actual if row[0] not in ignored]
        assert len(wanted) == len(actual), (path.name, title, len(wanted), len(actual))
        for number, (sheet_row, pdf_row) in enumerate(zip(wanted, actual), 1):
            assert sheet_row == pdf_row, (path.name, title, number, sheet_row, pdf_row)
        report[title] = actual
    return report, page_counts, "\n".join(document_text)


def verify(directory, admin_cutoff, worker_cutoff, north, south):
    for role, cutoff in [("admin", admin_cutoff), ("worker", worker_cutoff)]:
        for language in ("en", "es"):
            prefix = directory / f"{role}-{language}"
            book = workbook_tables(prefix.with_suffix(".xlsx"))
            scope = (("Workspace warehouses" if language == "en" else "Almacenes del espacio de trabajo")
                     if role == "admin" else south)
            report, pages, text = pdf_tables(prefix.with_name(prefix.name + "-full.pdf"), book, cutoff, scope, language)
            headings = list(book)
            visible = compact(text)
            assert "Cafédemontaña" in visible and "Mérida,Venezuela" in visible
            assert "6.90625" in visible
            assert "LATE-POSTING" not in visible and "LATE-AUDIT" not in visible
            if role == "admin":
                assert "USD" in visible and "EUR" in visible and "RESTRICTED-SHIPMENT-NOTE" in visible
                assert all(pages[headings[i]] > 1 for i in (1, 3, 4, 5))
            else:
                for denied in (north, "WB-PIECE", "RESTRICTED-SHIPMENT-NOTE", "CROSS-SITE-AUDIT", "UNSCOPED-AUDIT"):
                    assert denied not in visible, denied
            for index, section in SECTIONS.items():
                title = headings[index]
                individual = prefix.with_name(f"{prefix.name}-{section}.pdf")
                section_report, counts, _ = pdf_tables(individual, {title: book[title]}, cutoff, scope, language)
                assert section_report[title] == report[title] and counts[title] == pages[title]
            print(f"{role} {language}: {sum(pages.values())} pages in the combined PDF; "
                  + ", ".join(f"{title} ({len(rows)} rows, {pages[title]} pages)" for title, rows in report.items()))

    empty_book = workbook_tables(directory / "empty-es.xlsx")
    report, pages, _ = pdf_tables(directory / "empty-es-full.pdf", empty_book, worker_cutoff, "Almacenes asignados", "es")
    assert all(not rows for rows in list(report.values())[1:]) and sum(pages.values()) == 6
    print("Empty warehouse assignments: all five detail tables show their headers and empty states.")


def render_samples(directory, output):
    output.mkdir(parents=True, exist_ok=True)
    sample = directory / "admin-es-full.pdf"
    shutil.copyfile(sample, output / "inventory-es.pdf")
    for name, title, index, filename in (
        ("admin-es-full", "Resumen", 0, "summary-es"),
        ("admin-es-full", "Productos", 0, "products-es"),
        ("admin-es-full", "Movimientos de inventario", 1, "movements-es-continued"),
        ("admin-es-full", "Auditoría de inventario", 1, "audit-es-continued"),
        ("empty-es-full", "Auditoría de inventario", 0, "audit-es-empty"),
    ):
        with pymupdf.open(directory / f"{name}.pdf") as document:
            matching = [page for page in document if page.get_text().splitlines()[0].strip() == title]
            matching[index].get_pixmap(dpi=120).save(output / f"{filename}.png")


if __name__ == "__main__":
    fixture = Path(sys.argv[1])
    verify(fixture, *sys.argv[2:])
    if evidence := os.environ.get("PRODWATCH_PDF_EVIDENCE_DIR"):
        render_samples(fixture, Path(evidence))
