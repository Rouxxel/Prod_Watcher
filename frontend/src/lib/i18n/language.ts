import { createTranslator, type Language } from "./catalog.ts";
export const LANGUAGE_COOKIE = "prodwatch-language";
export function preferredLanguage(cookie = "", accepted = ""): Language {
  const stored = cookie
    .split(";")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(LANGUAGE_COOKIE + "="))
    ?.split("=")[1];
  if (stored === "en" || stored === "es") return stored;
  const preferences = accepted
    .split(",")
    .map((entry) => {
      const [tag, weight] = entry
        .trim()
        .toLowerCase()
        .split(/\s*;\s*q=/);
      return { language: tag.split("-")[0], weight: weight === undefined ? 1 : Number(weight) };
    })
    .filter(({ weight }) => weight > 0 && weight <= 1)
    .sort((a, b) => b.weight - a.weight);
  return preferences.find(({ language }) => language === "en" || language === "es")?.language ===
    "es"
    ? "es"
    : "en";
}
export function browserLanguage(): Language {
  return typeof document === "undefined"
    ? "en"
    : document.documentElement.lang === "es"
      ? "es"
      : "en";
}
// Event handlers outside React use the language currently displayed in this browser.
export function uiMessage(key: string, values?: Record<string, string | number>) {
  return createTranslator(browserLanguage())(key, values);
}
