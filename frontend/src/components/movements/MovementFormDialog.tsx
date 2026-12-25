import { useI18n } from "@/hooks/use-i18n";
import { useEffect, useState } from "react";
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
  onSubmit: (input: StockMovementInput) => void;
  pending?: boolean;
}

const TYPES: StockMovementType[] = ["IN", "OUT", "TRANSFER", "ADJUSTMENT"];

type AdjustmentDirection = "add" | "remove";

const empty = (): StockMovementInput => ({
  type: "IN",
  productId: "",
  qty: 1,
  fromWarehouseId: null,
  toWarehouseId: null,
  provider: "",
  recipient: "",
  note: null,
});

export function MovementFormDialog({
  open,
  onOpenChange,
  products,
  warehouses,
  onSubmit,
  pending,
}: Props) {
  const { t } = useI18n();
  const [form, setForm] = useState<StockMovementInput>(empty());
  const [adjustmentDirection, setAdjustmentDirection] = useState<AdjustmentDirection>("add");
  const [adjustmentWarehouseId, setAdjustmentWarehouseId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const defaultWarehouseId = warehouses[0]?.id ?? null;
      setForm({
        ...empty(),
        productId: products[0]?.id ?? "",
        toWarehouseId: defaultWarehouseId,
      });
      setAdjustmentDirection("add");
      setAdjustmentWarehouseId(defaultWarehouseId);
    }
  }, [open, products, warehouses]);

  const set = <K extends keyof StockMovementInput>(key: K, value: StockMovementInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const validate = (): boolean => {
    if (!form.productId) {
      notify.error(t("stock.movements.selectProduct"));
      return false;
    }
    if (form.qty <= 0) {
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("stock.movements.recordTitle")}</DialogTitle>
          <DialogDescription>{t("stock.movements.immutable")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!validate()) return;
            onSubmit({
              ...form,
              fromWarehouseId:
                form.type === "ADJUSTMENT"
                  ? adjustmentDirection === "remove"
                    ? adjustmentWarehouseId
                    : null
                  : form.fromWarehouseId,
              toWarehouseId:
                form.type === "ADJUSTMENT"
                  ? adjustmentDirection === "add"
                    ? adjustmentWarehouseId
                    : null
                  : form.toWarehouseId,
              provider: form.type === "IN" ? form.provider?.trim() || null : null,
              recipient: form.type === "OUT" ? form.recipient?.trim() || null : null,
              note: form.note?.trim() || null,
            });
          }}
        >
          <div className="space-y-1.5">
            <Label>{t("stock.type")}</Label>
            <Select
              value={form.type}
              onValueChange={(v) => {
                const type = v as StockMovementType;
                const defaultWarehouseId = warehouses[0]?.id ?? null;
                setForm((f) => ({
                  ...f,
                  type,
                  fromWarehouseId:
                    type === "IN" || type === "ADJUSTMENT"
                      ? null
                      : (f.fromWarehouseId ?? defaultWarehouseId),
                  toWarehouseId:
                    type === "OUT" || type === "ADJUSTMENT"
                      ? null
                      : (f.toWarehouseId ?? defaultWarehouseId),
                  provider: type === "IN" ? (f.provider ?? "") : null,
                  recipient: type === "OUT" ? (f.recipient ?? "") : null,
                }));
                if (type === "ADJUSTMENT") {
                  setAdjustmentDirection("add");
                  setAdjustmentWarehouseId(defaultWarehouseId);
                }
              }}
            >
              <SelectTrigger aria-label={t("stock.type")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`stock.movement.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{t("stock.product")}</Label>
            <Select value={form.productId} onValueChange={(v) => set("productId", v)}>
              <SelectTrigger aria-label={t("stock.product")}>
                <SelectValue placeholder={t("stock.movements.productPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="movement-qty">{t("stock.quantity")}</Label>
            <Input
              id="movement-qty"
              type="number"
              min={1}
              value={form.qty}
              onChange={(e) => set("qty", Number(e.target.value))}
              required
            />
          </div>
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
                  value={adjustmentWarehouseId ?? ""}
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
                value={form.fromWarehouseId ?? ""}
                onValueChange={(v) => set("fromWarehouseId", v || null)}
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
                value={form.toWarehouseId ?? ""}
                onValueChange={(v) => set("toWarehouseId", v || null)}
              >
                <SelectTrigger aria-label={t("stock.movements.destination")}>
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
          <div className="space-y-1.5 pt-6">
            <Label htmlFor="movement-note">{t("stock.movements.optionalNote")}</Label>
            <Textarea
              id="movement-note"
              value={form.note ?? ""}
              onChange={(e) => set("note", e.target.value)}
              rows={2}
            />
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("stock.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("stock.movements.record")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
