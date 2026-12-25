import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/hooks/use-i18n";
import { QuantityEntry } from "./QuantityEntry";
import { baseQuantity, formatQuantity, type Pack } from "./stock-quantity";
import type { ProductUnits } from "@/types";

export function QuantityDialog({
  name,
  units,
  initial,
  initialPack,
  maxStock,
  onClose,
  onApply,
}: {
  name: string;
  units: ProductUnits;
  initial: number;
  initialPack: Pack;
  maxStock: number;
  onClose: () => void;
  onApply: (qty: number) => boolean;
}) {
  const { t, language } = useI18n();
  const [pack, setPack] = useState(initialPack);
  const [raw, setRaw] = useState(() => formatQuantity(initial, language));
  const qty = baseQuantity(raw, units, pack, language);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (qty !== null && qty <= maxStock && onApply(qty)) onClose();
          }}
        >
          <QuantityEntry units={units} raw={raw} onChange={setRaw} pack={pack} onPack={setPack} />
          {qty !== null && qty > maxStock && (
            <p role="alert">
              {t("stock.units.available", { qty: formatQuantity(maxStock, language) })}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("stock.cancel")}
            </Button>
            <Button type="submit" disabled={qty === null || qty > maxStock}>
              {t("stock.units.apply")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MeasuredCartQuantity({
  qty,
  name,
  units,
  maxStock,
  onChange,
}: {
  qty: number;
  name: string;
  units: ProductUnits;
  maxStock: number;
  onChange: (value: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { t, language } = useI18n();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={t("stock.units.editQuantity", { name })}
        onClick={() => setEditing(true)}
      >
        {formatQuantity(qty, language)} {t(`stock.units.${units.baseUnit}`)}
      </Button>
      {editing && (
        <QuantityDialog
          name={name}
          units={units}
          initial={qty}
          initialPack="BASE"
          maxStock={maxStock}
          onClose={() => setEditing(false)}
          onApply={(value) => {
            onChange(value);
            return true;
          }}
        />
      )}
    </>
  );
}
