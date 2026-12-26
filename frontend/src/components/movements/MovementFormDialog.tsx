import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { shipmentService, type ShipmentDetail } from "@/services/movements.service";
import { BarcodeEntry } from "@/components/products/BarcodeEntry";
import { QuantityEntry } from "@/components/products/QuantityEntry";
import {
  baseQuantity,
  formatQuantity,
  pieceUnits,
  type Pack,
} from "@/components/products/stock-quantity";
import { useI18n } from "@/hooks/use-i18n";
import { useCatalog } from "@/hooks/queries";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SupplierPartMatches } from "@/components/products/SupplierPartMatches";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { notify } from "@/lib/notify";
import type { Product, StockMovementInput, StockMovementType, Warehouse } from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultProduct?: Product;
  warehouses: Warehouse[];
  workingWarehouseId: string | null;
  refreshWarehouses: () => Promise<Warehouse[]>;
  onSubmit: (input: StockMovementInput) => void;
  onDispatched?: (detail: ShipmentDetail) => void;
  pending?: boolean;
}

const TYPES: StockMovementType[] = ["IN", "OUT", "TRANSFER", "ADJUSTMENT"];
const PRODUCT_PAGE_SIZE = 20;

const productLabel = (product: Product) => `${product.name} (${product.sku})`;

type AdjustmentDirection = "add" | "remove";

export function MovementFormDialog({
  open,
  onOpenChange,
  defaultProduct,
  warehouses,
  workingWarehouseId,
  refreshWarehouses,
  onSubmit,
  onDispatched,
  pending,
}: Props) {
  const { t, language } = useI18n();
  const { user } = useCurrentUser();
  const qc = useQueryClient();
  const [shipped, setShipped] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [dispatchFailed, setDispatchFailed] = useState(false);
  const [form, setForm] = useState<Omit<StockMovementInput, "productId">>(() => ({
    type: "IN",
    qty: 1,
    fromWarehouseId: null,
    toWarehouseId: workingWarehouseId,
    provider: "",
    recipient: "",
    note: null,
  }));
  const [adjustmentDirection, setAdjustmentDirection] = useState<AdjustmentDirection>("add");
  const [adjustmentWarehouseId, setAdjustmentWarehouseId] = useState(workingWarehouseId);
  const [checking, setChecking] = useState(false);
  const [locationError, setLocationError] = useState<
    "stock.movements.locationUnavailable" | "stock.movements.locationCheckFailed" | null
  >(null);
  const [pack, setPack] = useState<Pack>("BASE");
  const [quantityText, setQuantityText] = useState("1");
  const [scanPending, setScanPending] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanKey, setScanKey] = useState(0);
  const [product, setProduct] = useState<Product | null>(defaultProduct ?? null);
  const [productOpen, setProductOpen] = useState(false);
  const [productText, setProductText] = useState("");
  const [catalogTerm, setCatalogTerm] = useState("");
  const [productPage, setProductPage] = useState(0);
  const [highlight, setHighlight] = useState(-1);
  const productInput = useRef<HTMLInputElement>(null);
  const searchTerm = productText.trim();
  const waitingForSearch = searchTerm !== catalogTerm;
  useEffect(() => {
    const timer = window.setTimeout(() => setCatalogTerm(searchTerm), 200);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);
  const catalog = useCatalog(
    { search: catalogTerm, page: productPage, size: PRODUCT_PAGE_SIZE },
    open && productOpen && !waitingForSearch,
  );
  const productResults = waitingForSearch || catalog.isError ? undefined : catalog.data;
  const suggestions = productResults?.content ?? [];
  const units = product?.units ?? pieceUnits;
  const quantity = baseQuantity(quantityText, units, pack, language);
  const busy = checking || pending;
  const destinations = useQuery({
    queryKey: [
      "shipmentDestinations",
      user?.ecosystemId,
      user?.id,
      user?.role,
      form.fromWarehouseId,
    ],
    queryFn: () => shipmentService.destinations(form.fromWarehouseId!),
    enabled: !!user && shipped && !!form.fromWarehouseId,
  });
  const destinationOptions = shipped ? (destinations.data ?? []) : warehouses;

  const visibleLocation = (id: string | null | undefined) =>
    warehouses.some((warehouse) => warehouse.id === id) ? (id ?? "") : "";

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  function closeProductSearch() {
    setProductOpen(false);
    setHighlight(-1);
  }

  function resetProductSearch() {
    closeProductSearch();
    setProductText("");
    setCatalogTerm("");
    setProductPage(0);
  }

  function selectProduct(next: Product, nextPack: Pack) {
    setProduct(next);
    setPack(nextPack);
    setQuantityText("1");
    resetProductSearch();
  }

  function cancelBarcodeEntry() {
    setScanPending(false);
    setCameraActive(false);
    setScanKey((key) => key + 1);
  }

  function editProductSearch(value: string) {
    if (scanPending || cameraActive) cancelBarcodeEntry();
    if (product) {
      setProduct(null);
      setPack("BASE");
      setQuantityText("1");
    }
    setProductText(value);
    setProductPage(0);
    setHighlight(-1);
    setProductOpen(true);
  }

  function chooseSuggestion(next: Product) {
    cancelBarcodeEntry();
    selectProduct(next, "BASE");
  }

  function changeProductPage(page: number) {
    productInput.current?.focus();
    setHighlight(-1);
    setProductPage(page);
  }

  function onProductKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (productOpen && suggestions[highlight]) chooseSuggestion(suggestions[highlight]);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setProductOpen(true);
    if (!suggestions.length) return;
    const next =
      event.key === "ArrowDown"
        ? Math.min(highlight + 1, suggestions.length - 1)
        : highlight <= 0
          ? suggestions.length - 1
          : highlight - 1;
    setHighlight(next);
    document
      .getElementById(`movement-product-option-${next}`)
      ?.scrollIntoView({ block: "nearest" });
  }

  const validate = (): boolean => {
    if (!product) {
      notify.error(t("stock.movements.selectProduct"));
      return false;
    }
    if (quantity === null) {
      notify.error(t("stock.movements.invalidQty"), t("stock.movements.positiveQty"));
      return false;
    }
    if (form.type === "IN" && !form.toWarehouseId) {
      notify.error(t("stock.movements.destinationRequired"));
      return false;
    }
    if (form.type === "IN" && !form.provider?.trim()) {
      notify.error(t("stock.movements.providerRequired"), t("stock.movements.providerHint"));
      return false;
    }
    if (form.type === "OUT" && !form.fromWarehouseId) {
      notify.error(t("stock.movements.sourceRequired"));
      return false;
    }
    if (form.type === "OUT" && !form.recipient?.trim()) {
      notify.error(t("stock.movements.recipientRequired"), t("stock.movements.recipientHint"));
      return false;
    }
    if (form.type === "TRANSFER") {
      if (!form.fromWarehouseId || !form.toWarehouseId) {
        notify.error(t("stock.movements.bothRequired"));
        return false;
      }
      if (form.fromWarehouseId === form.toWarehouseId) {
        notify.error(t("stock.movements.sameWarehouse"));
        return false;
      }
    }
    if (form.type === "ADJUSTMENT") {
      if (!adjustmentWarehouseId) {
        notify.error(t("stock.movements.adjustWarehouseRequired"));
        return false;
      }
    }
    return true;
  };

  const showFrom = form.type === "OUT" || form.type === "TRANSFER";
  const showTo = form.type === "IN" || form.type === "TRANSFER";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || cameraActive || scanPending || !validate() || !product || quantity === null) return;
    setChecking(true);
    setLocationError(null);
    const from =
      form.type === "ADJUSTMENT"
        ? adjustmentDirection === "remove"
          ? adjustmentWarehouseId
          : null
        : form.fromWarehouseId;
    const to =
      form.type === "ADJUSTMENT"
        ? adjustmentDirection === "add"
          ? adjustmentWarehouseId
          : null
        : form.toWarehouseId;
    try {
      const available = await refreshWarehouses();
      const remainsAvailable = (id: string | null | undefined) =>
        id == null || available.some((warehouse) => warehouse.id === id);
      const destinationAvailable = !shipped
        ? remainsAvailable(to)
        : !!from &&
          remainsAvailable(from) &&
          (await shipmentService.destinations(from)).some((w) => w.id === to);
      if (!remainsAvailable(from) || !destinationAvailable) {
        setConfirm(false);
        setForm((previous) => ({
          ...previous,
          fromWarehouseId: remainsAvailable(previous.fromWarehouseId)
            ? previous.fromWarehouseId
            : null,
          toWarehouseId: destinationAvailable ? previous.toWarehouseId : null,
        }));
        setAdjustmentWarehouseId((id) => (remainsAvailable(id) ? id : null));
        setLocationError("stock.movements.locationUnavailable");
        return;
      }
      if (shipped) {
        if (!from || !to || !user || !onDispatched) return;
        if (!confirm) {
          setConfirm(true);
          return;
        }
        setDispatchFailed(false);
        try {
          const detail = await shipmentService.dispatch(
            {
              productId: product.id,
              fromWarehouseId: from,
              toWarehouseId: to,
              qty: quantity,
              reason: form.note?.trim() || null,
            },
            user,
          );
          await Promise.all(
            ["shipments", "products", "movements", "audit"].map((key) =>
              qc.invalidateQueries({ queryKey: [key] }),
            ),
          );
          onDispatched(detail);
        } catch {
          setDispatchFailed(true);
        }
        return;
      }
    } catch {
      setConfirm(false);
      setLocationError("stock.movements.locationCheckFailed");
      return;
    } finally {
      setChecking(false);
    }

    onSubmit({
      ...form,
      productId: product.id,
      qty: quantity,
      fromWarehouseId: from,
      toWarehouseId: to,
      provider: form.type === "IN" ? form.provider?.trim() || null : null,
      recipient: form.type === "OUT" ? form.recipient?.trim() || null : null,
      note: form.note?.trim() || null,
    });
  }

  if (confirm)
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) onOpenChange(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("shipments.review")}</DialogTitle>
            <DialogDescription>{t("shipments.effect")}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submit} inert={busy}>
            <div className="space-y-2" role="status">
              <p>
                {t("shipments.confirmSummary", {
                  qty: quantity === null ? quantityText : formatQuantity(quantity, language),
                  unit: t(`stock.units.${units.baseUnit}`),
                  product: product?.name ?? "",
                  from: warehouses.find((w) => w.id === form.fromWarehouseId)?.name ?? "",
                  to: destinationOptions.find((w) => w.id === form.toWarehouseId)?.name ?? "",
                })}
              </p>
            </div>

            {dispatchFailed && <p role="alert">{t("shipments.dispatchFailed")}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirm(false)}>
                {t("shipments.edit")}
              </Button>
              <Button type="submit" disabled={busy || quantity === null}>
                {t("shipments.confirm")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        onEscapeKeyDown={(event) => {
          if (!productOpen) return;
          event.preventDefault();
          closeProductSearch();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("stock.movements.recordTitle")}</DialogTitle>
          <DialogDescription>{t("stock.movements.immutable")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit} inert={busy}>
          <div className="space-y-1.5">
            <Label>{t("stock.type")}</Label>
            <Select
              value={shipped ? "SHIPMENT" : form.type}
              onValueChange={(v) => {
                setShipped(v === "SHIPMENT");
                setDispatchFailed(false);
                const type = v === "SHIPMENT" ? "TRANSFER" : (v as StockMovementType);
                setForm((f) => {
                  const fromWarehouseId =
                    type === "OUT" || type === "TRANSFER"
                      ? (f.fromWarehouseId ?? workingWarehouseId)
                      : null;
                  const toWarehouseId =
                    type === "IN" ? (f.toWarehouseId ?? workingWarehouseId) : null;
                  return {
                    ...f,
                    type,
                    fromWarehouseId,
                    toWarehouseId:
                      v !== "SHIPMENT" &&
                      !shipped &&
                      type === "TRANSFER" &&
                      f.toWarehouseId !== fromWarehouseId
                        ? f.toWarehouseId
                        : toWarehouseId,
                    provider: type === "IN" ? (f.provider ?? "") : null,
                    recipient: type === "OUT" ? (f.recipient ?? "") : null,
                  };
                });
                if (type === "ADJUSTMENT") {
                  setAdjustmentDirection("add");
                  setAdjustmentWarehouseId(workingWarehouseId);
                }
              }}
            >
              <SelectTrigger aria-label={t("stock.type")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {type === "TRANSFER" && onDispatched
                      ? t("shipments.immediate")
                      : t(`stock.movement.${type}`)}
                  </SelectItem>
                ))}
                {onDispatched && <SelectItem value="SHIPMENT">{t("shipments.staged")}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <BarcodeEntry
            key={scanKey}
            onCameraActive={(active) => {
              setCameraActive(active);
              if (active) closeProductSearch();
            }}
            onPending={(pending) => {
              setScanPending(pending);
              if (pending) {
                setProduct(null);
                setPack("BASE");
                setQuantityText("1");
                resetProductSearch();
              }
            }}
            onMatch={selectProduct}
          />
          <div
            className="relative space-y-1.5"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) closeProductSearch();
            }}
          >
            <Label htmlFor="movement-product">{t("stock.product")}</Label>
            <div className="relative">
              <Input
                ref={productInput}
                id="movement-product"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={productOpen}
                aria-controls={productOpen ? "movement-product-results" : undefined}
                aria-activedescendant={
                  productOpen && suggestions[highlight]
                    ? `movement-product-option-${highlight}`
                    : undefined
                }
                autoComplete="off"
                placeholder={t("stock.movements.searchProduct")}
                className="pr-10"
                value={product ? productLabel(product) : productText}
                onFocus={(event) => {
                  if (product) event.currentTarget.select();
                  setProductOpen(true);
                }}
                onClick={(event) => {
                  if (product) event.currentTarget.select();
                  setProductOpen(true);
                }}
                onChange={(event) => editProductSearch(event.target.value)}
                onKeyDown={onProductKeyDown}
              />
              {(product || productText) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute inset-y-0 right-0"
                  aria-label={t("stock.movements.clearProduct")}
                  onClick={() => {
                    editProductSearch("");
                    productInput.current?.focus();
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </div>
            {productOpen && (
              <div className="absolute inset-x-0 top-full z-10 rounded-md border bg-popover text-popover-foreground shadow-md">
                <ul
                  id="movement-product-results"
                  role="listbox"
                  aria-label={t("stock.movements.productResults")}
                  aria-busy={waitingForSearch || catalog.isPending}
                  className="max-h-44 overflow-y-auto p-1 empty:p-0"
                >
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={suggestion.id}
                      id={`movement-product-option-${index}`}
                      role="option"
                      aria-selected={suggestion.id === product?.id}
                      className="cursor-pointer break-words rounded-sm px-2 py-2 text-sm hover:bg-accent aria-selected:font-semibold data-[highlighted=true]:bg-accent"
                      data-highlighted={index === highlight}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => chooseSuggestion(suggestion)}
                    >
                      {productLabel(suggestion)}
                      <SupplierPartMatches product={suggestion} />
                    </li>
                  ))}
                </ul>
                {(waitingForSearch ||
                  catalog.isPending ||
                  catalog.isError ||
                  !suggestions.length) && (
                  <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                    {t(
                      waitingForSearch || catalog.isPending
                        ? "stock.movements.productLoading"
                        : catalog.isError
                          ? "stock.movements.productSearchFailed"
                          : "stock.movements.noProducts",
                    )}
                  </p>
                )}
                {productResults && productResults.total > PRODUCT_PAGE_SIZE && (
                  <div className="flex justify-between border-t p-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={productPage === 0}
                      onClick={() => changeProductPage(productPage - 1)}
                    >
                      {t("common.previous")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={(productPage + 1) * PRODUCT_PAGE_SIZE >= productResults.total}
                      onClick={() => changeProductPage(productPage + 1)}
                    >
                      {t("common.next")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
          <QuantityEntry
            raw={quantityText}
            onChange={setQuantityText}
            units={units}
            pack={pack}
            onPack={setPack}
          />
          {form.type === "IN" && (
            <div className="space-y-1.5">
              <Label htmlFor="movement-provider">{t("stock.provider")}</Label>
              <Input
                id="movement-provider"
                value={form.provider ?? ""}
                onChange={(e) => set("provider", e.target.value)}
                placeholder={t("stock.movements.providerExample")}
                required
              />
            </div>
          )}
          {form.type === "OUT" && (
            <div className="space-y-1.5">
              <Label htmlFor="movement-recipient">{t("stock.recipient")}</Label>
              <Input
                id="movement-recipient"
                value={form.recipient ?? ""}
                onChange={(e) => set("recipient", e.target.value)}
                placeholder={t("stock.movements.recipientExample")}
                required
              />
            </div>
          )}
          {form.type === "ADJUSTMENT" && (
            <>
              <div className="space-y-1.5">
                <Label>{t("stock.direction")}</Label>
                <Select
                  value={adjustmentDirection}
                  onValueChange={(v) => setAdjustmentDirection(v as AdjustmentDirection)}
                >
                  <SelectTrigger aria-label={t("stock.direction")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="add">{t("stock.movements.addStock")}</SelectItem>
                    <SelectItem value="remove">{t("stock.movements.removeStock")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("stock.warehouse")}</Label>
                <Select
                  value={visibleLocation(adjustmentWarehouseId)}
                  onValueChange={(v) => setAdjustmentWarehouseId(v || null)}
                >
                  <SelectTrigger aria-label={t("stock.warehouse")}>
                    <SelectValue placeholder={t("stock.movements.warehousePlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {warehouses.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
          {showFrom && (
            <div className="space-y-1.5">
              <Label>{t("stock.movements.source")}</Label>
              <Select
                value={visibleLocation(form.fromWarehouseId)}
                onValueChange={(v) =>
                  setForm((f) => ({
                    ...f,
                    fromWarehouseId: v || null,
                    toWarehouseId: shipped ? null : f.toWarehouseId,
                  }))
                }
              >
                <SelectTrigger aria-label={t("stock.movements.source")}>
                  <SelectValue placeholder={t("stock.movements.warehousePlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {showTo && (
            <div className="space-y-1.5">
              <Label>{t("stock.movements.destination")}</Label>
              <Select
                value={
                  destinationOptions.some((w) => w.id === form.toWarehouseId)
                    ? (form.toWarehouseId ?? "")
                    : ""
                }
                onValueChange={(v) => set("toWarehouseId", v || null)}
              >
                <SelectTrigger
                  aria-label={t("stock.movements.destination")}
                  disabled={shipped && !destinationOptions.length}
                >
                  <SelectValue placeholder={t("stock.movements.warehousePlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {destinationOptions.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {shipped && destinations.isError && (
            <p role="alert">
              {t("shipments.destinationsFailed")}{" "}
              <Button type="button" variant="link" onClick={() => destinations.refetch()}>
                {t("shipments.retry")}
              </Button>
            </p>
          )}
          {shipped && destinations.isSuccess && !destinationOptions.length && (
            <p role="status">{t("shipments.noDestinations")}</p>
          )}
          <div className="space-y-1.5 pt-6">
            <Label htmlFor="movement-note">{t("stock.movements.optionalNote")}</Label>
            <Textarea
              id="movement-note"
              value={form.note ?? ""}
              onChange={(e) => set("note", e.target.value)}
              maxLength={shipped ? 240 : undefined}
              rows={2}
            />
          </div>
          {locationError && (
            <p role="alert" className="text-sm text-destructive">
              {t(locationError)}
            </p>
          )}
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("stock.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={busy || cameraActive || scanPending || !product || quantity === null}
            >
              {t(shipped ? "shipments.review" : "stock.movements.record")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
