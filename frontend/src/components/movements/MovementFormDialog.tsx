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
import { useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
  products: Product[];
  warehouses: Warehouse[];
  workingWarehouseId: string | null;
  refreshWarehouses: () => Promise<Warehouse[]>;
  onSubmit: (input: StockMovementInput) => void;
  onDispatched?: (detail: ShipmentDetail) => void;
  pending?: boolean;
}

const TYPES: StockMovementType[] = ["IN", "OUT", "TRANSFER", "ADJUSTMENT"];

type AdjustmentDirection = "add" | "remove";

export function MovementFormDialog({
  open,
  onOpenChange,
  products,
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
  const [form, setForm] = useState<StockMovementInput>(() => ({
    type: "IN",
    productId: products[0]?.id ?? "",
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
  const [scanKey, setScanKey] = useState(0);
  const [scanned, setScanned] = useState<Product | null>(null);
  const options = scanned ? [scanned, ...products.filter((p) => p.id !== scanned.id)] : products;
  const units = options.find((p) => p.id === form.productId)?.units ?? pieceUnits;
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

  const set = <K extends keyof StockMovementInput>(key: K, value: StockMovementInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const validate = (): boolean => {
    if (!form.productId) {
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
    if (busy || scanPending || !validate() || quantity === null) return;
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
              productId: form.productId,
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
                  product: options.find((p) => p.id === form.productId)?.name ?? form.productId,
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
      <DialogContent className="sm:max-w-md">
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
            onPending={(pending) => {
              setScanPending(pending);
              if (pending) set("productId", "");
            }}
            onMatch={(p, kind) => {
              setScanned(p);
              set("productId", p.id);
              setPack(kind);
              setQuantityText("1");
            }}
          />
          <div className="space-y-1.5">
            <Label htmlFor="movement-product">{t("stock.product")}</Label>
            <select
              id="movement-product"
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={form.productId}
              onChange={(e) => {
                set("productId", e.target.value);
                setPack("BASE");
                setQuantityText("1");
                setScanPending(false);
                setScanKey((k) => k + 1);
              }}
            >
              <option value="" disabled>
                {t("stock.movements.productPlaceholder")}
              </option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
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
              disabled={busy || scanPending || !form.productId || quantity === null}
            >
              {t(shipped ? "shipments.review" : "stock.movements.record")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
