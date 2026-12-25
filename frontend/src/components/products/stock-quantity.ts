import type { ProductUnits } from "@/types";

export const pieceUnits: ProductUnits = { baseUnit: "PIECE", quantityPrecision: 0 };
export type Pack = "BASE" | "CASE";

export function formatQuantity(value: number, language: string) {
  return new Intl.NumberFormat(language, { useGrouping: false, maximumFractionDigits: 3 }).format(
    value,
  );
}

export function baseQuantity(
  raw: string,
  units: ProductUnits,
  pack: Pack,
  language: string,
  allowZero = false,
) {
  const decimal = language.startsWith("es") ? "," : ".";
  const parts = raw.trim().split(decimal);
  const fraction = parts[1] ?? "";
  const precision = pack === "CASE" ? 0 : units.quantityPrecision;
  if (
    parts.length > 2 ||
    !/^\d{1,10}$/.test(parts[0]) ||
    (parts.length === 2 && (!/^\d+$/.test(fraction) || fraction.length > precision))
  )
    return null;
  const thousandths = Number(parts[0]) * 1000 + Number(fraction.padEnd(3, "0"));
  const scaled =
    pack === "CASE" ? Number(parts[0]) * Math.round((units.unitsPerCase ?? 0) * 1000) : thousandths;
  return (allowZero ? scaled >= 0 : scaled > 0) && scaled < 10_000_000_000_000
    ? scaled / 1000
    : null;
}
