import { productsService } from "@/services/products.service";
import { isApiError } from "@/services/api";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/hooks/use-i18n";
import type { Product } from "@/types";
import type { Pack } from "./stock-quantity";
import { useBarcodeCamera } from "./use-barcode-camera";

export function BarcodeEntry({
  warehouseId,
  onMatch,
  onPending,
  onCameraActive,
}: {
  warehouseId?: string;
  onMatch: (p: Product, pack: Pack) => void;
  onPending?: (pending: boolean) => void;
  onCameraActive?: (active: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<"stock.units.resolve" | "stock.units.lookupFailed" | null>(
    null,
  );
  const [looking, setLooking] = useState(false);
  const {
    preview,
    scanning,
    requestingCamera,
    cameraError,
    setCameraError,
    startCamera,
    stopCamera,
  } = useBarcodeCamera(onCameraActive);
  const requestId = useRef(0);
  useLayoutEffect(
    () => () => {
      requestId.current++;
    },
    [],
  );

  async function lookup(barcode: string) {
    if (!barcode || looking) return;
    if (scanning) stopCamera();
    const id = ++requestId.current;
    setLooking(true);
    setError(null);
    setCameraError(null);
    try {
      const match = await productsService.byBarcode(barcode, warehouseId);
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

  function lookupScan(barcode: string) {
    setCode(barcode);
    onPending?.(true);
    void lookup(barcode);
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
            if (scanning) stopCamera();
            requestId.current++;
            setLooking(false);
            setCode(e.target.value);
            setError(null);
            setCameraError(null);
            onPending?.(!!e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void lookup(code);
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!code || looking}
          onClick={() => void lookup(code)}
        >
          {t("stock.units.find")}
        </Button>
      </div>
      {onCameraActive && (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={!scanning && (looking || requestingCamera)}
            onClick={scanning ? stopCamera : () => void startCamera(lookupScan)}
          >
            <Camera aria-hidden="true" />
            {t(scanning ? "stock.units.cameraCancel" : "stock.units.cameraStart")}
          </Button>
          {scanning && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("stock.units.cameraHint")}
            </p>
          )}
          <video
            ref={preview}
            hidden={!scanning}
            muted
            playsInline
            className="max-h-40 w-full rounded-md bg-muted object-contain"
          />
        </>
      )}
      {cameraError && (
        <p role="alert" className="text-sm text-destructive">
          {t(cameraError)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
    </div>
  );
}
