import { createTranslator } from "./i18n/catalog.ts";
import { browserLanguage, uiMessage } from "./i18n/language.ts";
export const currency = (
  n: number,
  language = browserLanguage(),
  code = "USD",
  minorUnits?: number,
) =>
  new Intl.NumberFormat(language === "es" ? "es-VE" : "en-US", {
    style: "currency",
    currency: code,
    minimumFractionDigits: minorUnits,
    maximumFractionDigits: minorUnits,
  }).format(n);

export function historicalAmount(
  amount: number,
  language = browserLanguage(),
  code?: string | null,
  minorUnits?: number,
) {
  if (code) return currency(amount, language, code, minorUnits);
  return createTranslator(language)("money.unknownAmount", {
    amount: amount.toLocaleString(language === "es" ? "es-VE" : "en-US", {
      maximumFractionDigits: 4,
    }),
  });
}

export const dateTime = (iso: string, language = browserLanguage(), timeZone?: string | null) =>
  new Date(iso).toLocaleString(language === "es" ? "es-VE" : "en-US", {
    timeZone: timeZone ?? undefined,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const dayFormats = new Map<string | undefined, Intl.DateTimeFormat>();

export function businessDayKey(date: Date | string, timeZone?: string | null): string {
  const zone = timeZone ?? undefined;
  let formatter = dayFormats.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormats.set(zone, formatter);
  }
  return formatter.format(typeof date === "string" ? new Date(date) : date);
}

export const roleLabel = (role: string) =>
  role
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

export function shortId(id: string | null | undefined) {
  if (!id) return "—";
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

export function auditUserLabel(userName?: string | null, userId?: string | null) {
  if (userName?.trim()) return userName.trim();
  if (userId) return shortId(userId);
  return uiMessage("common.deletedUser");
}
