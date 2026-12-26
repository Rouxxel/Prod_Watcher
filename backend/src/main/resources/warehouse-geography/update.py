"""Build lookup.json and copy the license from the Unicode CLDR core.zip release."""

import argparse
import json
from pathlib import Path
from string import ascii_lowercase, ascii_uppercase, digits
from xml.etree import ElementTree
from zipfile import ZipFile


def read_xml(archive, path):
    return ElementTree.fromstring(archive.read(f"common/{path}"))


def regular_codes(archive, kind):
    validity = read_xml(archive, f"validity/{kind}.xml")
    definition = validity.find("./idValidity/id[@idStatus='regular']")
    for token in definition.text.split():
        start, _, end = token.partition("~")
        if not end:
            yield start
            continue
        alphabet = next(chars for chars in (digits, ascii_lowercase, ascii_uppercase) if end in chars)
        for suffix in alphabet[alphabet.index(start[-1]):alphabet.index(end) + 1]:
            yield start[:-1] + suffix


def labels(archive, folder, language, item):
    tree = read_xml(archive, f"{folder}/{language}.xml")
    return {
        element.attrib["type"]: element.text
        for element in tree.findall(f".//{item}")
        if "alt" not in element.attrib and element.text not in (None, "↑↑↑")
    }


def localized(code, english, spanish):
    en = english.get(code, spanish.get(code, code.upper()))
    return {"en": en, "es": spanish.get(code, en)}


def build_lookup(archive):
    country_names = [labels(archive, "main", lang, "territory") for lang in ("en", "es")]
    region_names = [labels(archive, "subdivisions", lang, "subdivision") for lang in ("en", "es")]
    containment = read_xml(archive, "supplemental/subdivisions.xml")
    immediate_regions = {
        group.attrib["type"]: group.attrib["contains"].split()
        for group in containment.findall("./subdivisionContainment/subgroup")
    }
    valid_regions = set(regular_codes(archive, "subdivision"))
    for country in sorted(regular_codes(archive, "region")):
        yield {
            "code": country,
            "labels": localized(country, *country_names),
            "regions": [
                {"code": f"{country}-{code[2:].upper()}", "labels": localized(code, *region_names)}
                for code in sorted(immediate_regions.get(country, ()))
                if code in valid_regions and code[:2].upper() == country
            ],
        }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Path to the downloaded CLDR core.zip")
    args = parser.parse_args()
    output = Path(__file__).resolve().parent
    with ZipFile(args.archive) as archive:
        rows = [json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in build_lookup(archive)]
        (output / "lookup.json").write_text("[\n" + ",\n".join(rows) + "\n]\n", encoding="utf-8", newline="\n")
        (output / "LICENSE-CLDR.txt").write_bytes(archive.read("LICENSE"))
