import englishInventory from "../../locales/en/inventory.json" with { type: "json" };
import spanishInventory from "../../locales/es/inventory.json" with { type: "json" };

type PluralMessage = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Catalog = Readonly<Record<string, string | PluralMessage>>;
export type MessageValues = Readonly<Record<string, string | number>>;

export const catalogs = {
  en: englishInventory,
  es: spanishInventory,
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
  return (key: MessageKey, values: MessageValues = {}): string => {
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
