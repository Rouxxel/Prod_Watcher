import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/hooks/use-i18n";
import type { ProductUnits } from "@/types";
import { baseQuantity, formatQuantity, type Pack } from "./stock-quantity";

export function QuantityEntry({
  raw,
  onChange,
  units,
  pack,
  onPack,
}: {
  raw: string;
  onChange: (value: string) => void;
  units: ProductUnits;
  pack: Pack;
  onPack: (value: Pack) => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const qty = baseQuantity(raw, units, pack, language);
  const unit = t(`stock.units.${units.baseUnit}`);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("stock.quantity")}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          value={raw}
          required
          inputMode="decimal"
          onChange={(e) => onChange(e.target.value)}
        />
        {units.unitsPerCase ? (
          <select
            aria-label={t("stock.units.entryUnit")}
            className="h-9 rounded-md border border-input bg-background px-2"
            value={pack}
            onChange={(e) => onPack(e.target.value as Pack)}
          >
            <option value="BASE">{unit}</option>
            <option value="CASE">{t("stock.units.cases")}</option>
          </select>
        ) : (
          <span>{unit}</span>
        )}
      </div>
      {qty === null ? (
        <p className="text-sm text-destructive">{t("stock.units.invalid")}</p>
      ) : (
        pack === "CASE" && (
          <p role="status">
            {t("stock.units.converted", { qty: formatQuantity(qty, language), unit })}
          </p>
        )
      )}
    </div>
  );
}
