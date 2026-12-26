"""Check both downloaded workbooks as XLSX packages, including exact numeric cells."""
import sys
import xml.etree.ElementTree as xml
from decimal import Decimal
from zipfile import ZipFile

NAMESPACE = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def read(path):
    report = {}
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        names = xml.fromstring(archive.read("xl/workbook.xml")).findall("m:sheets/m:sheet", NAMESPACE)
        for index, name in enumerate(names, 1):
            sheet = xml.fromstring(archive.read(f"xl/worksheets/sheet{index}.xml"))
            assert sheet.find("m:autoFilter", NAMESPACE) is not None
            assert sheet.find(".//m:f", NAMESPACE) is None
            rows = []
            for row in sheet.findall("m:sheetData/m:row", NAMESPACE):
                cells = {}
                for cell in row:
                    column = cell.attrib["r"].rstrip("0123456789")
                    number = cell.findtext("m:v", namespaces=NAMESPACE)
                    cells[column] = (Decimal(number) if number is not None
                                     else cell.findtext("m:is/m:t", namespaces=NAMESPACE))
                rows.append(cells)
            report[name.attrib["name"]] = rows
    return report


def find(rows, **fields):
    return next(row for row in rows if all(row.get(col) == value for col, value in fields.items()))


admin, worker = map(read, sys.argv[1:3])
north, south = sys.argv[3:]
assert list(admin) == ["Summary", "Products", "Warehouses", "Stock by Warehouse", "Stock Movements", "Inventory Audit"]
assert list(worker) == ["Resumen", "Productos", "Almacenes", "Existencias por almacén",
                        "Movimientos de inventario", "Auditoría de inventario"]

admin_rows = [row for row in admin["Stock by Warehouse"] if str(row.get("D", "")).startswith("WB-")]
assert len(admin_rows) == 115
assert len([row for row in admin["Stock Movements"] if str(row.get("G", "")).startswith("WB-")]) == 117
find(admin["Summary"], A="Business time zone", D="Europe/Berlin")
find(admin["Products"], B="WB-PIECE", C="=Fixture & Item", H="000125", O=Decimal("50"), T=Decimal("1000"))
find(admin["Products"], B="WB-KG", O=Decimal("2.125"), T=Decimal("6.90625"),
     U=Decimal("0"), V=Decimal("0.375"), W=Decimal("-0.375"))
find(admin["Products"], B="WB-FREE", O=Decimal("0.125"), S="Unpriced")
find(admin["Summary"], A="Value by currency", C="EUR", K=Decimal("6.90625"))
find(admin["Summary"], A="Value by currency", C="USD", D=north, K=Decimal("1000"))
find(admin["Summary"], A="Value by currency", C="USD", K=Decimal("1000"))
find(admin["Inventory Audit"], J="VISIBLE-AUDIT")
find(admin["Inventory Audit"], J="CROSS-SITE-AUDIT")
find(admin["Inventory Audit"], J="UNSCOPED-AUDIT")
assert "LATE-AUDIT" not in str(admin)
assert "LATE-POSTING" not in str(admin)

assert len(worker["Almacenes"]) == 2
find(worker["Almacenes"], A=south)
assert north not in str(worker)
assert "WB-PIECE" not in str(worker)
assert "RESTRICTED-SHIPMENT-NOTE" not in str(worker)
find(worker["Productos"], B="WB-TRANSIT", O=Decimal("0"), P=Decimal("2"))
assert "CROSS-SITE-AUDIT" not in str(worker)
assert "UNSCOPED-AUDIT" not in str(worker)
find(worker["Auditoría de inventario"], J="VISIBLE-AUDIT")
find(worker["Productos"], B="WB-FREE", S="Sin precio")
find(worker["Resumen"], A="Valor por moneda", C="EUR", K=Decimal("6.90625"))
assert not any(row.get("C") == "USD" for row in worker["Resumen"])
print("Inventory XLSX values, all rows, stable cutoff, localization and warehouse/audit scope passed.")
