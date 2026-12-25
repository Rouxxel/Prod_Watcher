import { BarcodeEntry } from "@/components/products/BarcodeEntry";
import { QuantityDialog, MeasuredCartQuantity } from "@/components/products/QuantityDialog";
import { formatQuantity, pieceUnits, type Pack } from "@/components/products/stock-quantity";
import type { Product } from "@/types";
import { useI18n } from "@/hooks/use-i18n";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Search, Plus, Minus, Trash2, ShoppingCart, ScanBarcode } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useProducts, useWarehouses } from "@/hooks/queries";
import { cartLineKey, useCart } from "@/hooks/use-cart";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canUsePosCheckout } from "@/lib/role-access";
import { currency, dateTime, historicalAmount } from "@/lib/format";
import { validation } from "@/lib/notify";
import { toast } from "sonner";
import type { Transaction } from "@/types";

export const Route = createFileRoute("/_app/cashier")({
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
  const readOnly = !settings || !salesEnabled || !user || !canUsePosCheckout(user.role);
  const registry = useCurrencies();
  const digits = (code?: string | null) =>
    registry.data?.find((entry) => entry.code === code)?.minorUnits;
  const warehouses = useWarehouses();
  const [warehouseId, setWarehouseId] = useState<string>("");
  const products = useProducts(warehouseId || undefined);
  const cart = useCart();
  const [entry, setEntry] = useState<{ product: Product; pack: Pack } | null>(null);
  const [query, setQuery] = useState("");
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [lastTransaction, setLastTransaction] = useState<Transaction | null>(null);

  useEffect(() => {
    if (!warehouseId && warehouses.data?.length) {
      setWarehouseId(warehouses.data[0].id);
    }
  }, [warehouseId, warehouses.data]);

  const selectedWarehouse = warehouses.data?.find((w) => w.id === warehouseId);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return (products.data ?? [])
      .filter((p) => p.stock > 0)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [products.data, query]);

  const handleAdd = (product: Product, quantity = 1) => {
    if (!selectedWarehouse) return false;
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

  const handleCheckout = async () => {
    if (cart.items.length === 0) return;
    const result = await cart.checkout();
    if (!result.ok) return;
    setLastTransaction(result.transaction);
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
          !readOnly ? (
            <Button asChild variant="outline">
              <Link to="/cart">
                <ShoppingCart className="mr-2 h-4 w-4" />{" "}
                {t("shop.viewCart", { count: cart.items.length })}
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className={`grid gap-4 ${readOnly ? "" : "lg:grid-cols-[1fr_360px]"}`}>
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
            <Select
              value={warehouseId}
              onValueChange={(id) => {
                setEntry(null);
                setWarehouseId(id);
              }}
            >
              <SelectTrigger aria-label={t("shop.warehouse")} className="w-[200px]">
                <SelectValue placeholder={t("shop.warehouse")} />
              </SelectTrigger>
              <SelectContent>
                {warehouses.data?.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
                    disabled={p.stock <= 0 || cart.isCheckingOut}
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

        {!readOnly && (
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
                      <div className="text-right text-sm tabular-nums">
                        {currency(i.qty * i.unitPrice, language, i.priceCurrency, cart.minorUnits)}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-1">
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
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-4 space-y-1 border-t border-border pt-3 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>{t("shop.subtotal")}</span>
                <span className="tabular-nums">
                  {cart.preview
                    ? currency(cart.preview.subtotal, language, cart.currencyCode, cart.minorUnits)
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>{cart.taxLineLabel}</span>
                <span className="tabular-nums">
                  {cart.preview
                    ? currency(cart.preview.tax, language, cart.currencyCode, cart.minorUnits)
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between pt-1 text-base font-semibold">
                <span>{t("shop.total")}</span>
                <span className="tabular-nums">
                  {cart.preview
                    ? currency(cart.preview.total, language, cart.currencyCode, cart.minorUnits)
                    : "—"}
                </span>
              </div>
            </div>

            {registry.isError && <p role="alert">{t("money.currencyUnavailable")}</p>}
            <Button className="mt-4 w-full" disabled={!cart.canCheckout} onClick={handleCheckout}>
              {cart.isCheckingOut ? t("shop.processing") : t("shop.checkout")}
            </Button>
          </Card>
        )}
      </div>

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
                        item.qty * item.unitPrice,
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
                      digits(lastTransaction.currency),
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{taxLabel}</span>
                  <span className="tabular-nums">
                    {historicalAmount(
                      lastTransaction.tax,
                      language,
                      lastTransaction.currency,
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
