import { BarcodeEntry } from "@/components/products/BarcodeEntry";
import { QuantityDialog, MeasuredCartQuantity } from "@/components/products/QuantityDialog";
import { formatQuantity, pieceUnits, type Pack } from "@/components/products/stock-quantity";
import type { Product } from "@/types";
import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Plus, Minus, Trash2, ShoppingCart, ScanBarcode } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useProducts } from "@/hooks/queries";
import { useWorkingLocation } from "@/hooks/use-working-location";
import { cartLineKey, useCart } from "@/hooks/use-cart";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canUsePosCheckout } from "@/lib/role-access";
import { currency, dateTime, historicalAmount } from "@/lib/format";
import { validation } from "@/lib/notify";
import { toast } from "sonner";
import {
  previewPayment,
  tenderMethods,
  tenderRate,
  type BookedTransaction,
  type CheckoutSettings,
  type SaleInput,
  type SaleQuote,
  type TenderDraft,
  type TenderMethod,
} from "@/services/transactions.service";

export const Route = createFileRoute("/_app/cashier")({
  validateSearch: (search: Record<string, unknown>): { checkout?: boolean } => ({
    checkout: search.checkout === true || undefined,
  }),
  component: CashierPage,
});

function CashierPage() {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const {
    settings,
    businessName,
    receiptLogoUrl,
    receiptFooter,
    taxLabel,
    salesEnabled,
    businessTimeZone,
  } = useSettingsContext();
  const { current: selectedWarehouse, warehouses } = useWorkingLocation();
  const readOnly =
    !selectedWarehouse || !settings || !salesEnabled || !user || !canUsePosCheckout(user.role);
  const registry = useCurrencies();
  const digits = (code?: string | null) =>
    registry.data?.find((entry) => entry.code === code)?.minorUnits;
  const warehouseId = selectedWarehouse?.id ?? "";
  const products = useProducts(warehouseId || undefined);
  const cart = useCart();
  const { canCheckout, requestReview } = cart;
  const [entry, setEntry] = useState<{ product: Product; pack: Pack } | null>(null);
  const [query, setQuery] = useState("");
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [lastTransaction, setLastTransaction] = useState<BookedTransaction | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(!!cart.attempt);
  const { checkout: openFromCart } = Route.useSearch();
  const openedFromCart = useRef(false);

  async function openPayment() {
    setPaymentOpen(true);
    await cart.requestReview();
  }

  useEffect(() => {
    if (openFromCart && canCheckout && !openedFromCart.current) {
      openedFromCart.current = true;
      setPaymentOpen(true);
      void requestReview();
    }
  }, [openFromCart, canCheckout, requestReview]);

  useEffect(() => {
    setEntry(null);
  }, [warehouseId]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return (products.data ?? [])
      .filter((p) => p.stock > 0)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [products.data, query]);

  const handleAdd = (product: Product, quantity = 1) => {
    if (!selectedWarehouse || cart.locked) return false;
    if (product.stock <= 0) {
      validation.quantityExceedsStock(product.stock);
      return false;
    }
    const added = cart.add(product, {
      warehouseId: selectedWarehouse.id,
      warehouseName: selectedWarehouse.name,
      maxStock: product.stock,
      quantity,
    });
    if (added) {
      toast.success(t("shop.added", { product: product.name, warehouse: selectedWarehouse.name }));
    }
    return added;
  };

  const selectProduct = (product: Product, pack: Pack) => {
    if (product.units && (product.units.baseUnit !== "PIECE" || product.units.unitsPerCase))
      setEntry({ product, pack });
    else handleAdd(product);
  };

  const handleCheckout = async (input?: SaleInput) => {
    const transaction = await cart.checkout(input);
    if (!transaction) return;
    setPaymentOpen(false);
    setLastTransaction(transaction);
    setReceiptOpen(true);
    toast.success(t("shop.saleComplete"));
  };

  return (
    <div>
      <PageHeader
        title={t("shop.cashier")}
        description={
          !salesEnabled
            ? t("money.salesDisabled")
            : readOnly
              ? t("shop.readOnlyDescription")
              : t("shop.cashierDescription")
        }
        actions={
          !readOnly || cart.attempt ? (
            <Button asChild variant="outline">
              <Link to="/cart">
                <ShoppingCart className="mr-2 h-4 w-4" />{" "}
                {t("shop.viewCart", { count: cart.items.length })}
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className={`grid gap-4 ${readOnly && !cart.attempt ? "" : "lg:grid-cols-[1fr_360px]"}`}>
        <Card className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                aria-label={t("shop.search")}
                placeholder={t("shop.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>

          {!readOnly && selectedWarehouse && (
            <BarcodeEntry key={warehouseId} warehouseId={warehouseId} onMatch={selectProduct} />
          )}
          {entry && (
            <QuantityDialog
              name={entry.product.name}
              units={entry.product.units ?? pieceUnits}
              initial={1}
              initialPack={entry.pack}
              maxStock={
                (Math.round(entry.product.stock * 1000) -
                  Math.round(
                    1000 *
                      (cart.items.find(
                        (i) => i.productId === entry.product.id && i.warehouseId === warehouseId,
                      )?.qty ?? 0),
                  )) /
                1000
              }
              onApply={(qty) => handleAdd(entry.product, qty)}
              onClose={() => setEntry(null)}
            />
          )}
          {selectedWarehouse && (
            <p className="mb-3 text-xs text-muted-foreground">
              {t(readOnly ? "shop.viewStock" : "shop.addFromWarehouse", {
                warehouse: selectedWarehouse.name,
              })}
            </p>
          )}

          {products.isLoading || warehouses.isLoading ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="grid place-items-center py-16 text-sm text-muted-foreground">
              <ScanBarcode className="mb-2 h-8 w-8" />
              {t("shop.noStock")}
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((p) =>
                readOnly ? (
                  <div
                    key={p.id}
                    className="flex flex-col gap-1 rounded-md border border-border bg-card p-3 text-left"
                  >
                    <div className="text-sm font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.sku} · {p.category}
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-sm font-semibold tabular-nums">
                        {currency(
                          p.price,
                          language,
                          p.priceCurrency ?? "USD",
                          digits(p.priceCurrency ?? "USD"),
                        )}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {t("shop.inStock", { count: formatQuantity(p.stock, language) })}
                      </Badge>
                    </div>
                  </div>
                ) : (
                  <button
                    key={p.id}
                    type="button"
                    disabled={p.stock <= 0 || cart.locked}
                    onClick={() => selectProduct(p, "BASE")}
                    className="group flex flex-col gap-1 rounded-md border border-border bg-card p-3 text-left transition hover:border-primary/50 hover:shadow-[var(--shadow-soft)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <div className="text-sm font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.sku} · {p.category}
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-sm font-semibold tabular-nums">
                        {currency(
                          p.price,
                          language,
                          p.priceCurrency ?? "USD",
                          digits(p.priceCurrency ?? "USD"),
                        )}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {t("shop.inStock", { count: formatQuantity(p.stock, language) })}
                      </Badge>
                    </div>
                  </button>
                ),
              )}
            </div>
          )}
        </Card>

        {(!readOnly || cart.attempt) && (
          <Card className="flex flex-col p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t("shop.cart")}
            </h2>
            {cart.items.length === 0 ? (
              <div className="grid flex-1 place-items-center py-10 text-center text-sm text-muted-foreground">
                <div>
                  <ShoppingCart className="mx-auto mb-2 h-8 w-8" />
                  {t("shop.emptyCart")}
                </div>
              </div>
            ) : (
              <ul className="flex-1 divide-y divide-border">
                {cart.items.map((i) => (
                  <li key={cartLineKey(i.productId, i.warehouseId)} className="py-3">
                    <div className="flex justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{i.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {i.sku} ·{" "}
                          {currency(i.unitPrice, language, i.priceCurrency, cart.minorUnits)}
                        </div>
                        {i.warehouseName && (
                          <div className="text-xs text-muted-foreground">{i.warehouseName}</div>
                        )}
                      </div>
                    </div>
                    <fieldset className="mt-2 flex items-center gap-1" disabled={cart.locked}>
                      {i.units && (i.units.baseUnit !== "PIECE" || i.units.unitsPerCase) ? (
                        <MeasuredCartQuantity
                          qty={i.qty}
                          name={i.name}
                          units={i.units}
                          maxStock={i.maxStock ?? i.qty}
                          onChange={(qty) =>
                            cart.setQty(i.productId, i.warehouseId, qty, i.maxStock)
                          }
                        />
                      ) : (
                        <>
                          <Button
                            aria-label={t("shop.decrease", { name: i.name })}
                            size="icon"
                            variant="outline"
                            className="h-7 w-7"
                            onClick={() =>
                              cart.setQty(i.productId, i.warehouseId, i.qty - 1, i.maxStock)
                            }
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="w-8 text-center text-sm tabular-nums">{i.qty}</span>
                          <Button
                            aria-label={t("shop.increase", { name: i.name })}
                            size="icon"
                            variant="outline"
                            className="h-7 w-7"
                            disabled={i.qty >= (i.maxStock ?? i.qty)}
                            onClick={() => {
                              const maxStock = i.maxStock ?? i.qty;
                              if (i.qty >= maxStock) {
                                validation.quantityExceedsStock(maxStock);
                                return;
                              }
                              cart.setQty(i.productId, i.warehouseId, i.qty + 1, maxStock);
                            }}
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </>
                      )}
                      <Button
                        aria-label={t("shop.remove", { name: i.name })}
                        size="icon"
                        variant="ghost"
                        className="ml-auto h-7 w-7"
                        onClick={() => cart.remove(i.productId, i.warehouseId)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </fieldset>
                  </li>
                ))}
              </ul>
            )}

            {registry.isError && <p role="alert">{t("money.currencyUnavailable")}</p>}
            <Button
              className="mt-4 w-full"
              disabled={!cart.canCheckout || cart.isCheckingOut}
              onClick={() => void openPayment()}
            >
              {cart.isCheckingOut
                ? t("shop.processing")
                : t(cart.attempt ? "shop.payment.resume" : "shop.checkout")}
            </Button>
          </Card>
        )}
      </div>

      <Dialog
        open={
          paymentOpen && (!!cart.review || !!cart.attempt || cart.isCheckingOut || !!cart.notice)
        }
        onOpenChange={(open) => {
          if (!open && !cart.isCheckingOut) {
            cart.closeReview();
            setPaymentOpen(false);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("shop.payment.review")}</DialogTitle>
            <DialogDescription>{t("shop.payment.description")}</DialogDescription>
          </DialogHeader>
          {cart.notice && (
            <p role="status" className="text-sm">
              {t(cart.notice)}
            </p>
          )}
          {cart.attempt && !(cart.review && cart.isCheckingOut) ? (
            <>
              <QuoteSummary
                quote={cart.attempt.input}
                digits={digits(cart.attempt.input.currency)}
              />
              <dl className="space-y-1 text-sm">
                {cart.attempt.input.tenders?.map((tender, index) => (
                  <div key={index} className="flex justify-between gap-3">
                    <dt>
                      {tender.currency} · {t(`shop.payment.method.${tender.method}`)}
                    </dt>
                    <dd className="tabular-nums">
                      {currency(
                        Number(tender.amount),
                        language,
                        tender.currency,
                        digits(tender.currency),
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <DialogFooter>
                <Button disabled={cart.isCheckingOut} onClick={() => void handleCheckout()}>
                  {t(cart.isCheckingOut ? "shop.processing" : "shop.payment.retry")}
                </Button>
              </DialogFooter>
            </>
          ) : cart.review ? (
            <PaymentFields
              quote={cart.review.quote}
              settings={cart.review.settings}
              currencies={new Map(registry.data?.map(({ code, minorUnits }) => [code, minorUnits]))}
              locked={cart.isCheckingOut}
              confirm={(input) => void handleCheckout(input)}
            />
          ) : (
            <DialogFooter>
              <Button disabled={cart.isCheckingOut} onClick={() => void cart.requestReview()}>
                {t(cart.isCheckingOut ? "shop.processing" : "shop.retry")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent data-sale-receipt="" className="sm:max-w-sm">
          <style media="print">{`
            body > :not([data-sale-receipt]) { display: none !important; }
            [data-sale-receipt] {
              position: static !important;
              transform: none !important;
              width: 100% !important;
              max-width: none !important;
              color: black !important;
              background: white !important;
              box-shadow: none !important;
              border: 0 !important;
            }
            [data-sale-receipt] * { color: black !important; }
            [data-sale-receipt] button { display: none !important; }
          `}</style>
          <DialogHeader>
            <DialogTitle>{t("shop.receipt")}</DialogTitle>
          </DialogHeader>
          {lastTransaction && (
            <div className="space-y-3 text-sm">
              {(businessName || receiptLogoUrl) && (
                <div className="space-y-2 text-center">
                  {receiptLogoUrl && (
                    <img
                      src={receiptLogoUrl}
                      alt=""
                      className="mx-auto h-10 max-w-full object-contain"
                    />
                  )}
                  {businessName && <div className="font-semibold">{businessName}</div>}
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {dateTime(lastTransaction.timestamp, language, businessTimeZone)} · #
                {lastTransaction.id.slice(0, 8).toUpperCase()}
              </div>
              <ul className="divide-y divide-border rounded-md border border-border">
                {lastTransaction.items.map((item) => (
                  <li
                    key={cartLineKey(item.productId, item.warehouseId ?? item.productId)}
                    className="flex justify-between gap-2 px-3 py-2"
                  >
                    <span className="min-w-0 truncate">
                      {item.name} × {formatQuantity(item.qty, language)}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {historicalAmount(
                        item.amounts?.gross ?? item.qty * item.unitPrice,
                        language,
                        lastTransaction.currency,
                        digits(lastTransaction.currency),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 text-xs text-muted-foreground">
                <div className="flex justify-between">
                  <span>{t("shop.subtotal")}</span>
                  <span className="tabular-nums">
                    {historicalAmount(
                      lastTransaction.subtotal,
                      language,
                      lastTransaction.currency,
                      lastTransaction.items[0]?.amounts?.bookingPrecision ??
                        digits(lastTransaction.currency),
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{lastTransaction.items[0]?.amounts ? t("common.tax") : taxLabel}</span>
                  <span className="tabular-nums">
                    {historicalAmount(
                      lastTransaction.tax,
                      language,
                      lastTransaction.currency,
                      lastTransaction.items[0]?.amounts?.bookingPrecision ??
                        digits(lastTransaction.currency),
                    )}
                  </span>
                </div>
              </div>
              <div className="rounded-md border border-border bg-muted/30 p-3 text-center">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">
                  {t("shop.charged")}
                </div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">
                  {historicalAmount(
                    lastTransaction.total,
                    language,
                    lastTransaction.currency,
                    digits(lastTransaction.currency),
                  )}
                </div>
              </div>
              {!!lastTransaction.tenders?.length && (
                <dl className="space-y-1 border-t border-border pt-2">
                  {lastTransaction.tenders.map((tender, index) => (
                    <div key={index} className="flex justify-between gap-3">
                      <dt>
                        {tender.currency} · {t(`shop.payment.method.${tender.method}`)}
                      </dt>
                      <dd className="tabular-nums">
                        {currency(
                          tender.amount,
                          language,
                          tender.currency,
                          tender.currencyMinorUnits,
                        )}
                      </dd>
                    </div>
                  ))}
                  {lastTransaction.change && (
                    <div className="flex justify-between gap-3">
                      <dt>{t("shop.payment.change")}</dt>
                      <dd className="tabular-nums">
                        {currency(
                          lastTransaction.change.amount,
                          language,
                          lastTransaction.change.currency,
                          lastTransaction.change.currencyMinorUnits,
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {receiptFooter && (
                <p className="text-center text-xs text-muted-foreground">{receiptFooter}</p>
              )}
              <Badge variant="outline" className="uppercase">
                {t(`shop.status.${lastTransaction.status}`)}
              </Badge>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => window.print()}>
              {t("shop.print")}
            </Button>
            <Button onClick={() => setReceiptOpen(false)}>{t("shop.done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QuoteSummary({ quote, digits }: { quote: SaleQuote; digits?: number }) {
  const { t, language } = useI18n();
  const { items } = useCart();
  const amount = (value: number) =>
    currency(value, language, quote.currency, quote.items[0]?.amounts?.bookingPrecision ?? digits);
  return (
    <div className="space-y-3 text-sm">
      <ul className="divide-y divide-border rounded-md border border-border">
        {quote.items.map((line) => {
          const location = items.find(
            (item) => item.productId === line.productId && item.warehouseId === line.warehouseId,
          )?.warehouseName;
          return (
            <li
              key={cartLineKey(line.productId, line.warehouseId)}
              className="flex justify-between gap-3 px-3 py-2"
            >
              <div className="min-w-0 break-words">
                <p>
                  {line.name} × {formatQuantity(line.qty, language)}
                </p>
                {location && <p className="text-xs text-muted-foreground">{location}</p>}
              </div>
              <span className="shrink-0 tabular-nums">
                {amount(line.amounts?.gross ?? line.qty * line.unitPrice)}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="space-y-1">
        <div className="flex justify-between gap-3">
          <dt>{t("shop.subtotal")}</dt>
          <dd className="tabular-nums">{amount(quote.subtotal)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>{t("common.tax")}</dt>
          <dd className="tabular-nums">{amount(quote.tax)}</dd>
        </div>
        <div className="flex justify-between gap-3 text-base font-semibold">
          <dt>
            {t("shop.total")} ({quote.currency})
          </dt>
          <dd className="tabular-nums">{amount(quote.total)}</dd>
        </div>
      </dl>
    </div>
  );
}

function PaymentFields({
  quote,
  settings,
  currencies,
  locked,
  confirm,
}: {
  quote: SaleQuote;
  settings: CheckoutSettings;
  currencies: ReadonlyMap<string, number>;
  locked: boolean;
  confirm: (input: SaleInput) => void;
}) {
  const { t, language } = useI18n();
  const [drafts, setDrafts] = useState<TenderDraft[]>(() =>
    quote.total === 0
      ? []
      : [{ method: "CASH", currency: quote.currency, amount: String(quote.total) }],
  );
  const [changeCurrency, setChangeCurrency] = useState("");
  const quoteDigits = quote.items[0]?.amounts?.bookingPrecision ?? currencies.get(quote.currency);
  const accepted = [
    ...new Set([
      quote.currency,
      settings.baseCurrency ?? "USD",
      ...(settings.acceptedTenderCurrencies ?? []),
    ]),
  ];
  const options = accepted.filter(
    (code) =>
      currencies.has(code) &&
      (code === quote.currency || tenderRate(code, quote.currency, settings)),
  );
  const payment = previewPayment(quote, drafts, currencies, settings, changeCurrency);
  const selectClass =
    "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

  function update(index: number, changes: Partial<TenderDraft>) {
    setDrafts((current) =>
      current.map((draft, row) => (row === index ? { ...draft, ...changes } : draft)),
    );
  }

  return (
    <>
      <QuoteSummary quote={quote} digits={quoteDigits} />
      {quote.total > 0 && (
        <fieldset disabled={locked} className="min-w-0 space-y-3 border-t border-border pt-3">
          <legend className="pr-2 text-sm font-medium">{t("shop.payment.heading")}</legend>
          {drafts.map((draft, index) => {
            const rate = tenderRate(draft.currency, quote.currency, settings);
            return (
              <div key={index} className="space-y-1 rounded-md border border-border p-2">
                <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_6rem_1fr_auto]">
                  <label className="space-y-1 text-xs">
                    <span>{t("shop.payment.method")}</span>
                    <select
                      className={selectClass}
                      value={draft.method}
                      onChange={(event) =>
                        update(index, { method: event.target.value as TenderMethod })
                      }
                    >
                      {tenderMethods.map((method) => (
                        <option key={method} value={method}>
                          {t(`shop.payment.method.${method}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span>{t("shop.payment.currency")}</span>
                    <select
                      className={selectClass}
                      value={draft.currency}
                      onChange={(event) =>
                        update(index, { currency: event.target.value, amount: "" })
                      }
                    >
                      {options.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span>{t("shop.payment.amount")}</span>
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={24}
                      value={draft.amount}
                      onChange={(event) => update(index, { amount: event.target.value })}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("shop.payment.remove")}
                    disabled={drafts.length === 1}
                    onClick={() =>
                      setDrafts((current) => current.filter((_, row) => row !== index))
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {rate && (
                  <p className="break-words text-xs text-muted-foreground">
                    {t("shop.payment.rate", {
                      from: rate.fromCurrency,
                      to: rate.toCurrency,
                      rate: rate.rate,
                      source: rate.source,
                      observed: dateTime(rate.asOf, language, settings.businessTimeZone),
                    })}
                  </p>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={drafts.length >= 32}
            onClick={() =>
              setDrafts((current) => [
                ...current,
                { method: "CASH", currency: quote.currency, amount: "" },
              ])
            }
          >
            <Plus className="h-4 w-4" /> {t("shop.payment.add")}
          </Button>
          {payment?.excess && payment.cash.length > 0 && (
            <label className="block space-y-1 text-sm">
              <span>{t("shop.payment.changeCurrency")}</span>
              <select
                className={selectClass}
                value={payment.cash.includes(changeCurrency) ? changeCurrency : ""}
                onChange={(event) => setChangeCurrency(event.target.value)}
              >
                <option value="">{t("shop.payment.chooseCurrency")}</option>
                {payment.cash.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div aria-live="polite" className="text-sm">
            {!payment ? (
              <p>{t("shop.payment.invalid")}</p>
            ) : payment.remaining !== undefined ? (
              <p>
                {t("shop.payment.remaining", {
                  amount: currency(payment.remaining, language, quote.currency, quoteDigits),
                })}
              </p>
            ) : payment.change ? (
              <p className="font-medium">
                {t("shop.payment.change")} ·{" "}
                {currency(
                  payment.change.amount,
                  language,
                  payment.change.currency,
                  currencies.get(payment.change.currency),
                )}
              </p>
            ) : payment.excess &&
              (!payment.cash.length || payment.cash.includes(changeCurrency)) ? (
              <p>{t("shop.payment.changeUnavailable")}</p>
            ) : null}
          </div>
        </fieldset>
      )}
      <DialogFooter>
        <Button
          disabled={locked || !payment?.input}
          onClick={() => payment?.input && confirm(payment.input)}
        >
          {t(locked ? "shop.processing" : "shop.payment.confirm")}
        </Button>
      </DialogFooter>
    </>
  );
}
