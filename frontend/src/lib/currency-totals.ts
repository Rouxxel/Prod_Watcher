import { currency, historicalAmount } from "./format";
import type { Language } from "./i18n/catalog";

export function addCurrencyTotal(
  totals: Map<string | null, number>,
  code: string | null,
  value: number,
) {
  totals.set(code, (totals.get(code) ?? 0) + value);
}

export function formatCurrencyTotals(
  totals: Map<string | null, number>,
  language: Language,
  baseCurrency: string,
  minorUnits: Map<string, number>,
) {
  if (totals.size === 0) return currency(0, language, baseCurrency, minorUnits.get(baseCurrency));
  return [...totals.entries()]
    .sort(([left], [right]) => (left ?? "").localeCompare(right ?? ""))
    .map(([code, total]) =>
      historicalAmount(total, language, code, code ? minorUnits.get(code) : undefined),
    )
    .join(" · ");
}
