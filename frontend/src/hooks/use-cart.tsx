import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canUsePosCheckout } from "@/lib/role-access";
import { isApiError } from "@/services/api";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { toastApiError } from "@/lib/api-error";
import { notify, validation } from "@/lib/notify";
import { useI18n } from "@/hooks/use-i18n";
import {
  transactionsService,
  type BookedTransaction,
  type CheckoutSettings,
  type SaleInput,
  type SaleQuote,
} from "@/services/transactions.service";
import { cartLineKey, type CartItem, type Product } from "@/types";

export interface CartAddContext {
  warehouseId: string;
  warehouseName: string;
  maxStock: number;
  quantity?: number;
}

type SaleCartItem = CartItem & { units?: Product["units"] };
type Attempt = { input: SaleInput; items: SaleCartItem[] };
type CheckoutReview = { quote: SaleQuote; settings: CheckoutSettings };

interface CartCtx {
  items: SaleCartItem[];
  isCheckingOut: boolean;
  locked: boolean;
  add: (p: Product, context: CartAddContext) => boolean;
  setQty: (productId: string, warehouseId: string, qty: number, maxStock?: number) => void;
  remove: (productId: string, warehouseId: string) => void;
  clear: () => void;
  requestReview: () => Promise<void>;
  review: CheckoutReview | null;
  closeReview: () => void;
  attempt: Attempt | null;
  notice: string | null;
  checkout: (input?: SaleInput) => Promise<BookedTransaction | null>;
  minorUnits: number | undefined;
  canCheckout: boolean;
}

const Ctx = createContext<CartCtx | null>(null);

function savedAttempt(slot: string | undefined): Attempt | null {
  if (!slot) return null;
  try {
    const raw = sessionStorage.getItem(slot);
    return raw ? (JSON.parse(raw) as Attempt) : null;
  } catch {
    return null;
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  return (
    <SaleCart
      key={user ? [user.ecosystemId, user.id].join(":") : ""}
      canSell={!!user && canUsePosCheckout(user.role)}
    >
      {children}
    </SaleCart>
  );
}

function SaleCart({ children, canSell }: { children: ReactNode; canSell: boolean }) {
  const { t } = useI18n();
  const { user } = useCurrentUser();
  const { settings, baseCurrency, salesEnabled } = useSettingsContext();
  const slot = user ? ["prodwatch:checkout", user.ecosystemId ?? "", user.id].join(":") : undefined;
  const [attempt, setAttempt] = useState(() => savedAttempt(slot));
  const [items, setItems] = useState<SaleCartItem[]>(() => attempt?.items ?? []);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [review, setReview] = useState<CheckoutReview | null>(null);
  const [notice, setNotice] = useState<string | null>(attempt ? "shop.payment.pending" : null);
  const posting = useRef(false);
  const qc = useQueryClient();
  const currencyCode = items[0]?.priceCurrency ?? baseCurrency;
  const registry = useCurrencies(canSell && !!settings && salesEnabled);
  const minorUnits = registry.data?.find((entry) => entry.code === currencyCode)?.minorUnits;
  const canSellHere = canSell && !!settings && salesEnabled;
  const locked = isCheckingOut || !!attempt;
  const canCheckout =
    (canSell && !!attempt) || (canSellHere && minorUnits !== undefined && items.length > 0);

  function rememberAttempt(next: Attempt | null) {
    setAttempt(next);
    if (!slot) return;
    try {
      if (next) sessionStorage.setItem(slot, JSON.stringify(next));
      else sessionStorage.removeItem(slot);
    } catch {
      // A browser with storage disabled can still retry in the current tab.
    }
  }

  function add(p: Product, context: CartAddContext) {
    if (!canSellHere || attempt || posting.current) return false;
    const priceCurrency = p.priceCurrency ?? "USD";
    const existing = items.find(
      (i) => i.productId === p.id && i.warehouseId === context.warehouseId,
    );
    if (items.length && priceCurrency !== currencyCode) {
      notify.warning(t("money.mixedCart", { code: currencyCode }));
      return false;
    }
    const quantity = context.quantity ?? 1;
    const nextQty = (Math.round((existing?.qty ?? 0) * 1000) + Math.round(quantity * 1000)) / 1000;
    if (nextQty > context.maxStock) {
      validation.quantityExceedsStock(context.maxStock);
      return false;
    }
    setItems(
      existing
        ? items.map((line) =>
            line === existing
              ? {
                  ...line,
                  name: p.name,
                  sku: p.sku,
                  unitPrice: p.price,
                  qty: nextQty,
                  maxStock: context.maxStock,
                }
              : line,
          )
        : [
            ...items,
            {
              productId: p.id,
              name: p.name,
              sku: p.sku,
              qty: quantity,
              units: p.units,
              unitPrice: p.price,
              priceCurrency,
              warehouseId: context.warehouseId,
              warehouseName: context.warehouseName,
              maxStock: context.maxStock,
            },
          ],
    );
    return true;
  }

  function setQty(productId: string, warehouseId: string, qty: number, maxStock?: number) {
    if (!canSellHere || attempt || posting.current) return;
    const nextQty = Math.max(0, Math.min(qty, maxStock ?? qty));
    setItems((prev) =>
      prev
        .map((line) =>
          line.productId === productId && line.warehouseId === warehouseId
            ? { ...line, qty: nextQty, maxStock: maxStock ?? line.maxStock }
            : line,
        )
        .filter((line) => line.qty > 0),
    );
  }

  function remove(productId: string, warehouseId: string) {
    setQty(productId, warehouseId, 0);
  }

  function clear() {
    if (canSellHere && !attempt && !posting.current) setItems([]);
  }

  async function loadReview() {
    const [quote, currentSettings] = await Promise.all([
      transactionsService.quote(items),
      transactionsService.checkoutSettings(),
    ]);
    setItems((current) =>
      current.map((line) => {
        const quoted = quote.items.find(
          (item) => item.productId === line.productId && item.warehouseId === line.warehouseId,
        );
        return quoted
          ? {
              ...line,
              name: quoted.name,
              sku: quoted.sku,
              unitPrice: quoted.unitPrice,
              priceCurrency: quote.currency,
            }
          : line;
      }),
    );
    setReview({ quote, settings: currentSettings });
  }

  async function requestReview() {
    if (!canCheckout || attempt || posting.current) return;
    posting.current = true;
    setIsCheckingOut(true);
    setNotice(null);
    try {
      await loadReview();
    } catch (err) {
      toastApiError(err, t("shop.payment.reviewError"));
    } finally {
      posting.current = false;
      setIsCheckingOut(false);
    }
  }

  function closeReview() {
    if (posting.current) return;
    setReview(null);
    if (!attempt) setNotice(null);
  }

  async function checkout(confirmation?: SaleInput): Promise<BookedTransaction | null> {
    if (!user || !canCheckout || posting.current) return null;
    const input = attempt?.input ?? confirmation;
    if (!input || (!attempt && input.quoteToken !== review?.quote.quoteToken)) return null;
    posting.current = true;
    setIsCheckingOut(true);
    rememberAttempt({ input, items });
    setNotice(null);
    try {
      const transaction = await transactionsService.create(input, user);
      rememberAttempt(null);
      setReview(null);
      setItems([]);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["products"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["movements"] }),
      ]);
      return transaction;
    } catch (err) {
      const code = isApiError(err) ? err.code : undefined;
      if (
        code === "CART_PRICE_CHANGED" ||
        code === "TENDER_RATE_CHANGED" ||
        code === "TENDER_RATE_STALE" ||
        code === "TENDER_RATE_UNAVAILABLE" ||
        code === "TENDER_CURRENCY_NOT_ACCEPTED"
      ) {
        rememberAttempt(null);
        setReview(null);
        setNotice("shop.payment.updated");
        try {
          await loadReview();
        } catch (refreshError) {
          toastApiError(refreshError, t("shop.payment.reviewError"));
        }
        void qc.invalidateQueries({ queryKey: ["products"] });
      } else if (
        isApiError(err) &&
        (err.status === 400 || err.status === 422 || code === "INSUFFICIENT_STOCK")
      ) {
        rememberAttempt(null);
        if (code === "INVALID_TENDER") setNotice("shop.payment.invalid");
        else if (code === "INSUFFICIENT_TENDER") setNotice("shop.payment.short");
        else if (code === "TENDER_CHANGE_UNAVAILABLE") setNotice("shop.payment.changeUnavailable");
        else toastApiError(err, t("common.checkout"));
        if (code === "SALES_DISABLED") void qc.invalidateQueries({ queryKey: ["settings"] });
      } else {
        setNotice(
          code === "OPERATION_KEY_CONFLICT" ? "common.conflictHelp" : "shop.payment.pending",
        );
      }
      return null;
    } finally {
      posting.current = false;
      setIsCheckingOut(false);
    }
  }

  return (
    <Ctx.Provider
      value={{
        items,
        isCheckingOut,
        locked,
        add,
        setQty,
        remove,
        clear,
        requestReview,
        closeReview,
        checkout,
        review,
        attempt,
        notice,
        canCheckout,
        minorUnits,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useCart() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCart must be used inside CartProvider");
  return ctx;
}

export { cartLineKey };
