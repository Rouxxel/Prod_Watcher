import type { BusinessCountry } from "@/types";

// Suggested defaults for the supported business countries, from country_codes_with_currency.json.
// Only currencies returned by the API may be selected.
export const countryCurrencies: Partial<Record<BusinessCountry, string>> = {
  DE: "EUR",
  VE: "VES",
};
