# Warehouse geography

`lookup.json` is generated from [Unicode CLDR 48.1](https://cldr.unicode.org/downloads/cldr-48) and distributed under the [Unicode License v3](LICENSE-CLDR.txt). It contains regular country and territory codes, their regular first-level subdivisions from CLDR containment, and display names from the English and Spanish locale data. A missing Spanish subdivision translation uses the source name. Territory and region choices share this snapshot with API validation.

To update it, download `core.zip` from the chosen [CLDR release](https://cldr.unicode.org/index/downloads), verify its source, and run `python update.py path/to/core.zip` from this directory. Review code removals and replacements before adopting a new release so existing warehouse addresses keep their identifiers. The 48.1 archive is `https://www.unicode.org/Public/cldr/48.1/core.zip`. Its SHA-256 is `c691e94f217486fed259871429ae71cc4855e8a7f22b1586eb6eb52262c9c307`.
