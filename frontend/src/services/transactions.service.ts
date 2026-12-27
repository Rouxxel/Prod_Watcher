import type { CartItem, ProductUnits, Transaction, WorkspaceSettings } from "@/types";
import { apiGet, apiGetBlob, apiPost, isApiError } from "./api";
import { postOnce } from "./posting";

type QuoteLine = Pick<CartItem, "productId" | "qty" | "warehouseId">;

type QuotedItem = CartItem & {
  amounts?: {
    categoryCode: string | null;
    bookingPrecision: number;
    net: number;
    tax: number;
    gross: number;
  };
};

export interface SaleQuote {
  items: QuotedItem[];
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  quoteToken: string;
}

interface ExchangeRate {
  fromCurrency: string;
  toCurrency: string;
  rate: string;
  source: string;
  asOf: string;
}

export interface CheckoutSettings extends WorkspaceSettings {
  tenderExchangePolicy?: { maxRateAgeSeconds: number; rates: ExchangeRate[] } | null;
}

export const tenderMethods = ["CASH", "CARD", "TRANSFER", "OTHER"] as const;
export type TenderMethod = (typeof tenderMethods)[number];
export type TenderDraft = { method: TenderMethod; currency: string; amount: string };
type TenderInput = TenderDraft & { exchangeRate?: ExchangeRate };
export type BookedAmount = { currency: string; amount: number; currencyMinorUnits: number };
export type BookedTransaction = Omit<Transaction, "items"> & {
  items: QuotedItem[];
  tenders?: (BookedAmount & { method: TenderMethod })[];
  change?: BookedAmount | null;
};

export type SaleInput = SaleQuote & { tenders?: TenderInput[]; changeCurrency?: string };

interface SettlementGroup {
  attribution: "SINGLE_SITE" | "MULTI_SITE" | "UNKNOWN_SITE";
  warehouseIds: string[];
  currency: string | null;
}

export interface SettlementRow extends SettlementGroup {
  method: TenderMethod | "UNCLASSIFIED";
  received: string;
  change: string;
  corrections: string;
  net: string;
}

export interface SalesSummaryRow extends SettlementGroup {
  sales: string;
  refunds: string;
  voids: string;
  net: string;
  taxCollected: string;
}

interface SettlementReport {
  businessDate: string;
  timeZone: string;
  startsAt: string;
  endsBefore: string;
  undatedCorrections: number;
  rows: SettlementRow[];
  sales: SalesSummaryRow[];
}

interface SalesSummary {
  timeZone: string;
  startsAt: string;
  endsBefore: string;
  undatedCorrections: number;
  rows: SalesSummaryRow[];
  days: { businessDate: string; rows: SalesSummaryRow[] }[];
}

interface SettlementClose {
  closedAt: string;
  closedBy: string;
  warehouseNames: Record<string, string>;
  report: SettlementReport;
}

export interface ProductRanking<T extends string> {
  denomination: T;
  rows: { productId: string; name: string | null; sku: string | null; total: string }[];
}

export interface BestSellersReport {
  timeZone: string;
  startsAt: string;
  endsBefore: string;
  undatedCorrections: number;
  unitsIncomplete: boolean;
  netSalesIncomplete: boolean;
  byUnits: ProductRanking<ProductUnits["baseUnit"]>[];
  byNetSales: ProductRanking<string>[];
}

export interface FiscalDocument {
  operationId: string;
  kind: "SALE" | "CORRECTION";
  status: "PENDING_RECONCILIATION" | "ISSUED";
  language: string;
  originalOperationId: string | null;
  providerReference: string | null;
}

function fiscalDocumentsPath(transactionId: string) {
  return `/transactions/${encodeURIComponent(transactionId)}/fiscal-documents`;
}

const fiscalFileExtensions = new Map([
  ["application/pdf", "pdf"],
  ["application/xml", "xml"],
  ["application/json", "json"],
  ["text/plain", "txt"],
]);

export const transactionsService = {
  fiscalDocuments(transactionId: string): Promise<FiscalDocument[]> {
    return apiGet<FiscalDocument[]>(fiscalDocumentsPath(transactionId));
  },

  async downloadFiscalDocument(transactionId: string, operationId: string): Promise<void> {
    const id = encodeURIComponent(operationId);
    const file = await apiGetBlob(`${fiscalDocumentsPath(transactionId)}/${id}/reprint`, "*/*");
    const extension = fiscalFileExtensions.get(file.type.split(";")[0]) ?? "bin";
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fiscal-document-${id}.${extension}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async list(): Promise<Transaction[]> {
    const rows = await apiGet<Transaction[]>("/transactions");
    return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  },

  settlement(businessDate: string, warehouseId: string): Promise<SettlementReport> {
    const params = new URLSearchParams({ businessDate });
    if (warehouseId) params.set("warehouseId", warehouseId);
    return apiGet<SettlementReport>(`/transactions/settlement?${params}`);
  },

  monthlySettlement(businessMonth: string, warehouseId: string): Promise<SalesSummary> {
    const params = new URLSearchParams({ businessMonth });
    if (warehouseId) params.set("warehouseId", warehouseId);
    return apiGet<SalesSummary>(`/transactions/settlement/monthly?${params}`);
  },

  bestSellers(from: string, to: string, warehouseId: string): Promise<BestSellersReport> {
    const params = new URLSearchParams({ from, to });
    if (warehouseId) params.set("warehouseId", warehouseId);
    return apiGet<BestSellersReport>(`/transactions/settlement/best-sellers?${params}`);
  },

  async savedClose(businessDate: string): Promise<SettlementClose | null> {
    const params = new URLSearchParams({ businessDate });
    try {
      return await apiGet<SettlementClose>(`/transactions/settlement/close?${params}`);
    } catch (error) {
      if (isApiError(error) && error.status === 404) return null;
      throw error;
    }
  },

  closeSettlement(businessDate: string): Promise<SettlementClose> {
    const params = new URLSearchParams({ businessDate });
    return apiPost<SettlementClose>(`/transactions/settlement/close?${params}`, {});
  },

  quote(items: QuoteLine[]): Promise<SaleQuote> {
    return apiPost<SaleQuote>("/transactions/quote", {
      items: items.map(({ productId, qty, warehouseId }) => ({ productId, qty, warehouseId })),
    });
  },

  checkoutSettings(): Promise<CheckoutSettings> {
    return apiGet<CheckoutSettings>("/settings");
  },

  create(
    input: SaleInput,
    operator: { id: string; ecosystemId?: string | null },
  ): Promise<BookedTransaction> {
    return postOnce<BookedTransaction>("/transactions", input, operator);
  },
};

function decimal(value: string) {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match) return null;
  const [, whole, fraction = "", exponent = "0"] = match;
  const scale = fraction.length - Number(exponent);
  if (Math.abs(scale) > 24) return null;
  const units = BigInt(whole + fraction);
  return scale < 0 ? { units: units * 10n ** BigInt(-scale), scale: 0 } : { units, scale };
}

export function tenderRate(currency: string, quoteCurrency: string, settings: CheckoutSettings) {
  const policy = settings.tenderExchangePolicy;
  const now = Date.now();
  return policy?.rates.find((rate) => {
    const observed = Date.parse(rate.asOf);
    return (
      observed <= now &&
      observed >= now - policy.maxRateAgeSeconds * 1000 &&
      ((rate.fromCurrency === currency && rate.toCurrency === quoteCurrency) ||
        (rate.toCurrency === currency && rate.fromCurrency === quoteCurrency))
    );
  });
}

function halfUp(numerator: bigint, denominator: bigint) {
  return (2n * numerator + denominator) / (2n * denominator);
}

function convert(
  units: bigint,
  fromScale: number,
  toScale: number,
  rate?: ExchangeRate,
  from?: string,
) {
  const factor = rate ? decimal(rate.rate) : null;
  const numerator = units * 10n ** BigInt(toScale);
  const denominator = 10n ** BigInt(fromScale);
  if (!rate || !factor) return halfUp(numerator, denominator);
  const scaling = 10n ** BigInt(factor.scale);
  return rate.fromCurrency === from
    ? halfUp(numerator * factor.units, denominator * scaling)
    : halfUp(numerator * scaling, denominator * factor.units);
}

interface PaymentPreview {
  input?: SaleInput;
  change?: { currency: string; amount: number };
  cash: string[];
  excess: boolean;
  remaining?: number;
}

export function previewPayment(
  quote: SaleQuote,
  drafts: TenderDraft[],
  currencies: ReadonlyMap<string, number>,
  settings: CheckoutSettings,
  changeCurrency: string,
): PaymentPreview | null {
  const scale = currencies.get(quote.currency);
  if (scale === undefined) return null;
  if (quote.total === 0 && drafts.length === 0) return { input: quote, cash: [], excess: false };
  const tenders: TenderInput[] = [];
  const balances = new Map<
    string,
    { total: bigint; cash: bigint; scale: number; rate?: ExchangeRate }
  >();
  for (const draft of drafts) {
    const units = currencies.get(draft.currency);
    const rate = tenderRate(draft.currency, quote.currency, settings);
    const amount = draft.amount.trim().replace(",", ".");
    const parsed = /^(?:\d+\.?\d*|\.\d+)$/.test(amount)
      ? decimal(amount.replace(/^\./, "0.").replace(/\.$/, ""))
      : null;
    if (units === undefined || !parsed || (!rate && draft.currency !== quote.currency)) return null;
    const scaled = parsed.units * 10n ** BigInt(units);
    const denominator = 10n ** BigInt(parsed.scale);
    const minorAmount = scaled / denominator;
    if (
      minorAmount <= 0n ||
      scaled % denominator !== 0n ||
      minorAmount >= 10n ** BigInt(10 + units)
    )
      return null;
    const balance = balances.get(draft.currency) ?? { total: 0n, cash: 0n, scale: units, rate };
    balance.total += minorAmount;
    if (draft.method === "CASH") balance.cash += minorAmount;
    balances.set(draft.currency, balance);
    tenders.push({
      ...draft,
      amount: (Number(minorAmount) / 10 ** units).toFixed(units),
      ...(rate ? { exchangeRate: rate } : {}),
    });
  }

  // The server rounds each currency's cumulative credit before adding unlike tenders.
  const due = decimal(quote.total.toFixed(scale))!.units;
  const paid = [...balances].reduce(
    (sum, [code, balance]) =>
      sum + convert(balance.total, balance.scale, scale, balance.rate, code),
    0n,
  );
  const excess = paid - due;
  const cash = [...balances].filter(([, balance]) => balance.cash > 0n).map(([code]) => code);
  if (excess < 0n) return { cash, excess: false, remaining: Number(-excess) / 10 ** scale };
  if (excess === 0n) return { input: { ...quote, tenders }, cash, excess: false };

  const balance = balances.get(changeCurrency);
  if (!balance || balance.cash === 0n) return { cash, excess: true };
  const credited = convert(balance.total, balance.scale, scale, balance.rate, changeCurrency);
  const netCredit = credited - excess;
  if (netCredit < 0n) return { cash, excess: true };
  const convertedNet = convert(netCredit, scale, balance.scale, balance.rate, quote.currency);
  const noncash = balance.total - balance.cash;
  const remaining = convertedNet > noncash ? convertedNet : noncash;
  const change = balance.total - remaining;
  if (
    change <= 0n ||
    convert(remaining, balance.scale, scale, balance.rate, changeCurrency) !== netCredit
  )
    return { cash, excess: true };
  return {
    input: { ...quote, tenders, changeCurrency },
    change: { currency: changeCurrency, amount: Number(change) / 10 ** balance.scale },
    cash,
    excess: true,
  };
}
