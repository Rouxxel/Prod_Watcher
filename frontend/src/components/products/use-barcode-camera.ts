import { useLayoutEffect, useRef, useState } from "react";

type CameraError =
  "stock.units.cameraUnsupported" | "stock.units.cameraDenied" | "stock.units.cameraUnavailable";

type BarcodeDetectorConstructor = {
  new (): { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> };
  getSupportedFormats(): Promise<string[]>;
};

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

export function useBarcodeCamera(onCameraActive?: (active: boolean) => void) {
  const [scanning, setScanning] = useState(false);
  const [requestingCamera, setRequestingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<CameraError | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const camera = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => camera.current?.abort(), []);

  function stopCamera() {
    camera.current?.abort();
    camera.current = null;
    setScanning(false);
    onCameraActive?.(false);
  }

  async function startCamera(onDetected: (code: string) => void) {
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
    if (camera.current || requestingCamera) return;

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
          onDetected(match.rawValue);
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

  return {
    preview,
    scanning,
    requestingCamera,
    cameraError,
    setCameraError,
    startCamera,
    stopCamera,
  };
}
