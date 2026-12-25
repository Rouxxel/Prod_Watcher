import { productsService } from "@/services/products.service";
import { isApiError } from "@/services/api";
import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/hooks/use-i18n";
import type { Product } from "@/types";
import type { Pack } from "./stock-quantity";

export function BarcodeEntry({
  warehouseId,
  onMatch,
  onPending,
}: {
  warehouseId?: string;
  onMatch: (p: Product, pack: Pack) => void;
  onPending?: (pending: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<"stock.units.resolve" | "stock.units.lookupFailed" | null>(
    null,
  );
  const [looking, setLooking] = useState(false);
  const requestId = useRef(0);
  useEffect(
    () => () => {
      requestId.current++;
    },
    [],
  );
  async function lookup() {
    if (!code || looking) return;
    const id = ++requestId.current;
    setLooking(true);
    setError(null);
    try {
      const match = await productsService.byBarcode(code, warehouseId);
      if (id !== requestId.current) return;
      setCode("");
      onPending?.(false);
      onMatch(match.product, match.kind);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(
        isApiError(err) && [404, 409, 422].includes(err.status)
          ? "stock.units.resolve"
          : "stock.units.lookupFailed",
      );
      onPending?.(true);
    } finally {
      if (id === requestId.current) setLooking(false);
    }
  }
  return (
    <div className="mb-3 space-y-1.5">
      <Label htmlFor={id}>{t("stock.units.scan")}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={code}
          autoComplete="off"
          onChange={(e) => {
            requestId.current++;
            setLooking(false);
            setCode(e.target.value);
            setError(null);
            onPending?.(!!e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              lookup();
            }
          }}
        />
        <Button type="button" variant="outline" disabled={!code || looking} onClick={lookup}>
          {t("stock.units.find")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
    </div>
  );
}
