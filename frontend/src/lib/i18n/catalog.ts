import enCommon from "../../locales/en/common.json" with { type: "json" };
import enStock from "../../locales/en/stock.json" with { type: "json" };
import enShop from "../../locales/en/shop.json" with { type: "json" };
import enManagement from "../../locales/en/management.json" with { type: "json" };
import esCommon from "../../locales/es/common.json" with { type: "json" };
import esStock from "../../locales/es/stock.json" with { type: "json" };
import esShop from "../../locales/es/shop.json" with { type: "json" };
import esManagement from "../../locales/es/management.json" with { type: "json" };
import englishInventory from "../../locales/en/inventory.json" with { type: "json" };
import spanishInventory from "../../locales/es/inventory.json" with { type: "json" };

import enRegional from "../../locales/en/regional.json" with { type: "json" };
import esRegional from "../../locales/es/regional.json" with { type: "json" };
import enMoney from "../../locales/en/money.json" with { type: "json" };
import esMoney from "../../locales/es/money.json" with { type: "json" };
import enSuppliers from "../../locales/en/suppliers.json" with { type: "json" };
import esSuppliers from "../../locales/es/suppliers.json" with { type: "json" };
import enPurchaseOrders from "../../locales/en/purchase-orders.json" with { type: "json" };
import esPurchaseOrders from "../../locales/es/purchase-orders.json" with { type: "json" };
import enErrors from "../../locales/en/errors.json" with { type: "json" };
import esErrors from "../../locales/es/errors.json" with { type: "json" };

type PluralMessage = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Catalog = Readonly<Record<string, string | PluralMessage>>;
export type MessageValues = Readonly<Record<string, string | number>>;

export const catalogs = {
  en: {
    ...englishInventory,
    ...enCommon,
    ...enStock,
    ...enShop,
    ...enManagement,
    ...enRegional,
    ...enMoney,
    ...enSuppliers,
    ...enPurchaseOrders,
    ...enErrors,
  },
  es: {
    ...spanishInventory,
    ...esCommon,
    ...esStock,
    ...esShop,
    ...esManagement,
    ...esRegional,
    ...esMoney,
    ...esSuppliers,
    ...esPurchaseOrders,
    ...esErrors,
  },
} satisfies Record<string, Catalog>;

export type Language = keyof typeof catalogs;
export type MessageKey = keyof typeof catalogs.en;

// Resolve browser or account locale tags independently of workspace formatting settings.
export function resolveLanguage(tag?: string | null): Language {
  if (!tag) return "en";
  try {
    const locale = new Intl.Locale(tag);
    for (const candidate of [locale.baseName, locale.language]) {
      if (Object.hasOwn(catalogs, candidate)) return candidate as Language;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return "en";
}

function selectTemplate(catalog: Catalog, language: Language, key: string, values: MessageValues) {
  if (!Object.hasOwn(catalog, key)) return undefined;
  const message = catalog[key];
  if (typeof message === "string") return message;
  const count = values.count;
  if (typeof count !== "number" || !Number.isFinite(count)) {
    throw new TypeError(`Expected a finite numeric count for ${key}`);
  }
  if (count === 0 && message.zero !== undefined) return message.zero;
  return message[new Intl.PluralRules(language).select(count)] ?? message.other;
}

export function createTranslator(language: Language, catalog: Catalog = catalogs[language]) {
  return (key: string, values: MessageValues = {}): string => {
    const template =
      selectTemplate(catalog, language, key, values) ??
      selectTemplate(catalogs.en, "en", key, values);
    if (template === undefined) throw new Error(`Unknown message: ${key}`);
    return template.replace(/\{(\w+)\}/g, (_, name: string) => {
      if (!Object.hasOwn(values, name)) throw new Error(`Missing {${name}} in ${key}`);
      return String(values[name]);
    });
  };
}
