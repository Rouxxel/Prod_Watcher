import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { canUsePosCheckout } from "@/lib/role-access";
import { isApiError } from "@/services/api";
import { cartTotals } from "./cart-totals";
import { useCurrencies, useSettingsContext } from "@/hooks/use-settings";
import { toastApiError } from "@/lib/api-error";
import { notify, validation } from "@/lib/notify";
import { useI18n } from "@/hooks/use-i18n";
import { transactionsService } from "@/services/transactions.service";
import { cartLineKey, type CartItem, type Product, type Transaction } from "@/types";

type CheckoutResult = { ok: true; transaction: Transaction } | { ok: false };

export interface CartAddContext {
  warehouseId: string;
  warehouseName: string;
  maxStock: number;
  quantity?: number;
}

type SaleCartItem = CartItem & { units?: Product["units"] };

interface CartCtx {
  items: SaleCartItem[];
  isCheckingOut: boolean;
  add: (p: Product, context: CartAddContext) => boolean;
  setQty: (productId: string, warehouseId: string, qty: number, maxStock?: number) => void;
  remove: (productId: string, warehouseId: string) => void;
  clear: () => void;
  checkout: () => Promise<CheckoutResult>;
  currencyCode: string;
  minorUnits: number | undefined;
  preview: ReturnType<typeof cartTotals> | null;
  canCheckout: boolean;
  taxLineLabel: string;
}

const Ctx = createContext<CartCtx | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  return (
    <SaleCart key={user?.id} canSell={!!user && canUsePosCheckout(user.role)}>
      {children}
    </SaleCart>
  );
}

function SaleCart({ children, canSell }: { children: ReactNode; canSell: boolean }) {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const { settings, taxRate, taxLabel, baseCurrency, salesEnabled } = useSettingsContext();
  const [items, setItems] = useState<SaleCartItem[]>([]);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const posting = useRef(false);
  const qc = useQueryClient();
  const currencyCode = items[0]?.priceCurrency ?? baseCurrency;
  const registry = useCurrencies(canSell && !!settings && salesEnabled);
  const minorUnits = registry.data?.find((entry) => entry.code === currencyCode)?.minorUnits;
  const preview = minorUnits === undefined ? null : cartTotals(items, minorUnits, taxRate);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(taxRate);
  const taxLineLabel = `${taxLabel} (${percent})`;
  const canSellHere = canSell && !!settings && salesEnabled;
  const canCheckout = canSellHere && !!preview && items.length > 0 && !isCheckingOut;

  function add(p: Product, context: CartAddContext) {
    if (!canSellHere || posting.current) return false;
    const priceCurrency = p.priceCurrency ?? "USD";
    const existing = items.find(
      (i) => i.productId === p.id && i.warehouseId === context.warehouseId,
    );
    if (
      existing &&
      (existing.priceCurrency !== priceCurrency ||
        existing.unitPrice !== p.price ||
        existing.sku !== p.sku)
    ) {
      notify.warning(t("money.priceChanged"));
      return false;
    }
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
            line === existing ? { ...line, qty: nextQty, maxStock: context.maxStock } : line,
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
    if (!canSellHere || posting.current) return;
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
    if (canSellHere && !posting.current) setItems([]);
  }

  async function checkout(): Promise<CheckoutResult> {
    if (!user || !canCheckout || !preview || posting.current) return { ok: false };
    posting.current = true;
    setIsCheckingOut(true);
    try {
      const transaction = await transactionsService.create(
        {
          items: items.map(
            ({ productId, name, sku, qty, unitPrice, priceCurrency, warehouseId }) => ({
              productId,
              name,
              sku,
              qty,
              unitPrice,
              priceCurrency,
              warehouseId,
            }),
          ),
          currency: currencyCode,
          ...preview,
        },
        user,
      );
      setItems([]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["products"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["movements"] }),
      ]);
      return { ok: true, transaction };
    } catch (err) {
      if (isApiError(err) && err.code === "CART_PRICE_CHANGED") {
        notify.warning(t("money.priceChanged"));
        await qc.invalidateQueries({ queryKey: ["products"] });
      } else if (isApiError(err) && err.code === "SALES_DISABLED") {
        notify.warning(t("money.salesDisabled"));
        await qc.invalidateQueries({ queryKey: ["settings"] });
      } else {
        toastApiError(err, t("common.checkout"));
      }
      return { ok: false };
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
        add,
        setQty,
        remove,
        clear,
        checkout,
        preview,
        canCheckout,
        currencyCode,
        minorUnits,
        taxLineLabel,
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
