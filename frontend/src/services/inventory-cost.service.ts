import { apiGet, apiPatch } from "./api";

export type CostMethod = "WEIGHTED_AVERAGE" | "FIFO";
export type CostMethodStatus = { method: CostMethod; locked: boolean };
export type CostMoney = { currency: string; amount: string };

export type StockCost = {
  costing: CostMethodStatus;
  unknownRows: number;
  knownCost: CostMoney[];
  rows: {
    warehouseId: string;
    warehouseName: string;
    productId: string;
    productName: string;
    sku: string;
    baseUnit: string;
    quantity: string;
    unknownQuantity: string;
    knownCost: CostMoney[];
  }[];
  hasNext: boolean;
};

export type GrossMargin = {
  timeZone: string;
  undatedCorrections: number;
  rows: {
    currency: string | null;
    netRevenue: string;
    coveredNetRevenue: string;
    coveredCogs: string;
    coveredMargin: string;
    missingCostEvents: number;
    currencyMismatchEvents: number;
    unknownCurrencyEvents: number;
  }[];
  nativeCogs: CostMoney[];
};

const base = "/stock-movements/cost";

export const inventoryCostService = {
  stock: (warehouseId: string, page: number) =>
    apiGet<StockCost>(`${base}/stock?${new URLSearchParams({ warehouseId, page: String(page) })}`),
  margin: (warehouseId: string, businessMonth: string) =>
    apiGet<GrossMargin>(`${base}/margin?${new URLSearchParams({ warehouseId, businessMonth })}`),
  configure: (method: CostMethod) => apiPatch<CostMethodStatus>(`${base}/method`, { method }),
};

export function costDecimal(value: string, language: string): string {
  const format = new Intl.NumberFormat(language === "es" ? "es-VE" : "en-US");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const separator = format.formatToParts(1.1).find(({ type }) => type === "decimal")!.value;
  const decimals = fraction.replace(/0+$/, "");
  const unsigned = format.format(BigInt(whole));
  return `${negative ? "-" : ""}${unsigned}${decimals ? separator + decimals : ""}`;
}
