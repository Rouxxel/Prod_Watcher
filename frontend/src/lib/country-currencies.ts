import type { BusinessCountry } from "@/types";

// Suggested defaults for the supported business countries, from country_codes_with_currency.json.
// Only currencies returned by the API may be selected.
export const countryCurrencies: Partial<Record<BusinessCountry, string>> = {
  DE: "EUR",
  VE: "VES",
};

// Search aliases adapted from the supplied country reference. The API defines which codes are selectable.
const regionsByCurrency: Readonly<Record<string, readonly string[]>> = {
  AED: ["AE"],
  AFN: ["AF"],
  ALL: ["AL"],
  AMD: ["AM"],
  AOA: ["AO"],
  ARS: ["AR"],
  AUD: ["AU", "CC", "CX", "HM", "KI", "NF", "NR", "TV"],
  AWG: ["AW"],
  AZN: ["AZ"],
  BAM: ["BA"],
  BBD: ["BB"],
  BDT: ["BD"],
  BHD: ["BH"],
  BIF: ["BI"],
  BMD: ["BM"],
  BND: ["BN"],
  BOB: ["BO"],
  BRL: ["BR"],
  BSD: ["BS"],
  BTN: ["BT"],
  BWP: ["BW"],
  BYN: ["BY"],
  BZD: ["BZ"],
  CAD: ["CA"],
  CDF: ["CD"],
  CHF: ["CH", "LI"],
  CLP: ["CL"],
  CNY: ["CN"],
  COP: ["CO"],
  CRC: ["CR"],
  CUP: ["CU"],
  CVE: ["CV"],
  CZK: ["CZ"],
  DJF: ["DJ"],
  DKK: ["DK", "FO", "GL"],
  DOP: ["DO"],
  DZD: ["DZ"],
  EGP: ["EG"],
  ERN: ["ER"],
  ETB: ["ET"],
  EUR: [
    "AD",
    "AT",
    "AX",
    "BE",
    "BG",
    "BL",
    "CY",
    "DE",
    "EE",
    "ES",
    "FI",
    "FR",
    "GF",
    "GP",
    "GR",
    "HR",
    "IE",
    "IT",
    "LT",
    "LU",
    "LV",
    "MC",
    "ME",
    "MF",
    "MQ",
    "MT",
    "NL",
    "PM",
    "PT",
    "RE",
    "SI",
    "SK",
    "SM",
    "TF",
    "VA",
    "XK",
    "YT",
  ],
  FJD: ["FJ"],
  FKP: ["FK"],
  GBP: ["GB", "GG", "IM", "JE"],
  GEL: ["GE"],
  GHS: ["GH"],
  GIP: ["GI"],
  GMD: ["GM"],
  GNF: ["GN"],
  GTQ: ["GT"],
  GYD: ["GY"],
  HKD: ["HK"],
  HNL: ["HN"],
  HTG: ["HT"],
  HUF: ["HU"],
  IDR: ["ID"],
  ILS: ["IL"],
  INR: ["IN"],
  IQD: ["IQ"],
  IRR: ["IR"],
  ISK: ["IS"],
  JMD: ["JM"],
  JOD: ["JO"],
  JPY: ["JP"],
  KES: ["KE"],
  KGS: ["KG"],
  KHR: ["KH"],
  KMF: ["KM"],
  KPW: ["KP"],
  KRW: ["KR"],
  KWD: ["KW"],
  KYD: ["KY"],
  KZT: ["KZ"],
  LAK: ["LA"],
  LBP: ["LB"],
  LKR: ["LK"],
  LRD: ["LR"],
  LSL: ["LS"],
  LYD: ["LY"],
  MAD: ["EH", "MA"],
  MDL: ["MD"],
  MGA: ["MG"],
  MKD: ["MK"],
  MMK: ["MM"],
  MNT: ["MN"],
  MOP: ["MO"],
  MRU: ["MR"],
  MUR: ["MU"],
  MVR: ["MV"],
  MWK: ["MW"],
  MXN: ["MX"],
  MYR: ["MY"],
  MZN: ["MZ"],
  NAD: ["NA"],
  NGN: ["NG"],
  NIO: ["NI"],
  NOK: ["BV", "NO", "SJ"],
  NPR: ["NP"],
  NZD: ["CK", "NU", "NZ", "PN", "TK"],
  OMR: ["OM"],
  PAB: ["PA"],
  PEN: ["PE"],
  PGK: ["PG"],
  PHP: ["PH"],
  PKR: ["PK"],
  PLN: ["PL"],
  PYG: ["PY"],
  QAR: ["QA"],
  RON: ["RO"],
  RSD: ["RS"],
  RUB: ["RU"],
  RWF: ["RW"],
  SAR: ["SA"],
  SBD: ["SB"],
  SCR: ["SC"],
  SDG: ["SD"],
  SEK: ["SE"],
  SGD: ["SG"],
  SHP: ["SH"],
  SLE: ["SL"],
  SOS: ["SO"],
  SRD: ["SR"],
  SSP: ["SS"],
  STN: ["ST"],
  SVC: ["SV"],
  SYP: ["SY"],
  SZL: ["SZ"],
  THB: ["TH"],
  TJS: ["TJ"],
  TMT: ["TM"],
  TND: ["TN"],
  TOP: ["TO"],
  TRY: ["TR"],
  TTD: ["TT"],
  TWD: ["TW"],
  TZS: ["TZ"],
  UAH: ["UA"],
  UGX: ["UG"],
  USD: [
    "AS",
    "BQ",
    "EC",
    "FM",
    "GU",
    "IO",
    "MH",
    "MP",
    "PR",
    "PW",
    "TC",
    "TL",
    "UM",
    "US",
    "VG",
    "VI",
  ],
  UYU: ["UY"],
  UZS: ["UZ"],
  VES: ["VE"],
  VND: ["VN"],
  VUV: ["VU"],
  WST: ["WS"],
  XAF: ["CF", "CG", "CM", "GA", "GQ", "TD"],
  XCD: ["AG", "AI", "DM", "GD", "KN", "LC", "MS", "VC"],
  XCG: ["CW", "SX"],
  XOF: ["BF", "BJ", "CI", "GW", "ML", "NE", "SN", "TG"],
  XPF: ["NC", "PF", "WF"],
  YER: ["YE"],
  ZAR: ["ZA"],
  ZMW: ["ZM"],
  ZWG: ["ZW"],
};

const alternateCountryNames: Readonly<Record<string, readonly string[]>> = {
  CZ: ["Czech Republic", "República Checa"],
  GB: ["UK", "Great Britain", "Gran Bretaña"],
  US: ["USA", "U.S.", "EE. UU."],
};

const alternateCurrencyNames: Readonly<Record<string, readonly string[]>> = {
  VES: ["Bolívar", "Bolívar venezolano"],
};

const displayNames = (["en", "es"] as const).map((language) => ({
  currencies: new Intl.DisplayNames(language, { type: "currency" }),
  countries: new Intl.DisplayNames(language, { type: "region", fallback: "none" }),
}));

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function matchesWithOneEdit(query: string, name: string) {
  const [short, long] = query.length <= name.length ? [query, name] : [name, query];
  const difference = long.length - short.length;
  if (difference > 1) return false;
  let index = 0;
  while (index < short.length && short[index] === long[index]) index++;
  if (difference === 1) return short.slice(index) === long.slice(index + 1);
  if (short.slice(index + 1) === long.slice(index + 1)) return true;
  return (
    short[index] === long[index + 1] &&
    short[index + 1] === long[index] &&
    short.slice(index + 2) === long.slice(index + 2)
  );
}

export function currencySearchFilter(codes: Iterable<string>) {
  const options = new Map(
    [...new Set(codes)].map((code) => {
      const countries = (regionsByCurrency[code] ?? []).flatMap((region) => [
        ...displayNames.map((names) => names.countries.of(region) ?? ""),
        ...(alternateCountryNames[region] ?? []),
      ]);
      const currencyNames = [
        ...displayNames.map((names) => names.currencies.of(code) ?? ""),
        ...(alternateCurrencyNames[code] ?? []),
      ];
      const aliases = new Set([...countries, ...currencyNames].map(normalize).filter(Boolean));
      const words = new Set([...aliases].flatMap((alias) => alias.split(" ")));
      return [code, { countries: countries.map(normalize), aliases, words }] as const;
    }),
  );

  return (code: string, input: string) => {
    const option = options.get(code);
    if (!option) return 0;
    const query = normalize(input);
    if (!input.trim() || code.toLowerCase() === query) return 1;
    if (!query) return 0;
    if (option.countries.includes(query)) return 0.9;
    if (option.aliases.has(query)) return 0.8;
    if (code.toLowerCase().startsWith(query)) return 0.7;
    for (const alias of option.aliases) {
      if (alias.startsWith(query) || alias.includes(` ${query}`)) return 0.6;
    }
    for (const alias of option.aliases) {
      if (alias.includes(query)) return 0.5;
    }
    if (query.length >= 4) {
      for (const name of [...option.words, ...option.aliases]) {
        if (matchesWithOneEdit(query, name)) return 0.4;
      }
    }
    return 0;
  };
}
