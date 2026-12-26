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

type CameraError =
  "stock.units.cameraUnsupported" | "stock.units.cameraDenied" | "stock.units.cameraUnavailable";

type BarcodeDetectorConstructor = {
  new (): { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> };
  getSupportedFormats(): Promise<string[]>;
};

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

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
  const [scanning, setScanning] = useState(false);
  const [requestingCamera, setRequestingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<CameraError | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const camera = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  useLayoutEffect(
    () => () => {
      requestId.current++;
      camera.current?.abort();
    },
    [],
  );

  function stopCamera() {
    camera.current?.abort();
    camera.current = null;
    setScanning(false);
    onCameraActive?.(false);
  }

  async function lookup(barcode: string) {
    if (!barcode || looking) return;
    if (camera.current) stopCamera();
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

  async function startCamera() {
    const video = preview.current;
    const Detector = (window as Window & { BarcodeDetector?: BarcodeDetectorConstructor })
      .BarcodeDetector;
    setCameraError(null);
    if (!video || !window.isSecureContext || typeof Detector?.getSupportedFormats !== "function") {
      setCameraError("stock.units.cameraUnsupported");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("stock.units.cameraUnavailable");
      return;
    }
    if (camera.current || requestingCamera || looking) return;

    const session = new AbortController();
    const { signal } = session;
    camera.current = session;
    window.addEventListener("pagehide", stopCamera, { signal });
    setScanning(true);
    onCameraActive?.(true);

    function fail(message: CameraError) {
      if (signal.aborted) return;
      stopCamera();
      setCameraError(message);
    }

    let detector: InstanceType<BarcodeDetectorConstructor>;
    try {
      if (!(await Detector.getSupportedFormats()).length) {
        fail("stock.units.cameraUnsupported");
        return;
      }
      detector = new Detector();
    } catch {
      fail("stock.units.cameraUnsupported");
      return;
    }
    if (signal.aborted) return;

    let stream: MediaStream;
    setRequestingCamera(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
    } catch (error) {
      fail(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "stock.units.cameraDenied"
          : "stock.units.cameraUnavailable",
      );
      return;
    } finally {
      setRequestingCamera(false);
    }
    if (signal.aborted) {
      stopTracks(stream);
      return;
    }

    let nextScan: number | undefined;
    const tracks = stream.getVideoTracks();
    const onCameraEnded = () => fail("stock.units.cameraUnavailable");
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(nextScan);
        tracks.forEach((track) => track.removeEventListener("ended", onCameraEnded));
        stopTracks(stream);
        video.srcObject = null;
      },
      { once: true },
    );
    tracks.forEach((track) => track.addEventListener("ended", onCameraEnded));

    async function scan(frame: HTMLVideoElement) {
      if (signal.aborted) return;
      try {
        const results = await detector.detect(frame);
        if (signal.aborted) return;
        const match = results.find(({ rawValue }) => rawValue);
        if (match) {
          stopCamera();
          setCode(match.rawValue);
          onPending?.(true);
          await lookup(match.rawValue);
          return;
        }
        nextScan = window.setTimeout(() => void scan(frame), 100);
      } catch {
        fail("stock.units.cameraUnsupported");
      }
    }

    try {
      video.srcObject = stream;
      await video.play();
    } catch {
      fail("stock.units.cameraUnavailable");
      return;
    }
    await scan(video);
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
            if (camera.current) stopCamera();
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
            onClick={scanning ? stopCamera : () => void startCamera()}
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
