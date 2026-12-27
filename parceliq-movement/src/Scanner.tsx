import {forwardRef, useRef, useState, useEffect, useCallback, useImperativeHandle} from "react";
import jsQR from "jsqr";

interface Props {
  disabled?: boolean;
  onStart: () => void;
  onResult: (value: string) => void;
  onError: (message: string) => void;
}
export interface ScannerHandle { stop: () => void }
type ScannerState = "off" | "starting" | "active" | "reading";

export const Scanner = forwardRef<ScannerHandle, Props>(function Scanner({disabled, onStart, onResult, onError}, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const frame = useRef(0);
  const generation = useRef(0);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<ScannerState>("off");
  const upload = useRef<HTMLInputElement>(null);
  const stop = useCallback(() => {
    generation.current++;
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(t => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setState("off");
  }, []);
  useImperativeHandle(ref, () => ({stop}), [stop]);
  useEffect(() => {
    const onHidden = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      generation.current++;
      cancelAnimationFrame(frame.current);
      stream.current?.getTracks().forEach(t => t.stop());
      stream.current = null;
    };
  }, [stop]);

  function decode(source: CanvasImageSource, w: number, h: number) {
    if (!w || !h) return null;
    const scale = Math.min(1, 960 / Math.max(w, h));
    const c = canvas.current ?? (canvas.current = document.createElement("canvas"));
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
    const ctx = c.getContext("2d", {willReadFrequently: true});
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    return jsQR(pixels.data, width, height, {inversionAttempts: "attemptBoth"})?.data ?? null;
  }

  async function start() {
    if (disabled) return;
    stop(); onStart(); onError("");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      onError("Camera access requires HTTPS. Upload a QR image or enter the tracking number instead.");
      return;
    }
    const attempt = generation.current;
    setState("starting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: "environment"}, width: {ideal: 1280}, height: {ideal: 720}}, audio: false
      });
      if (generation.current !== attempt) { media.getTracks().forEach(t => t.stop()); return; }
      stream.current = media;
      const v = video.current;
      if (!v) { stop(); return; }
      media.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
        if (generation.current === attempt) {
          stop(); onError("Camera disconnected. Reopen it or use manual entry.");
        }
      }, {once: true}));
      v.srcObject = media;
      await v.play();
      if (generation.current !== attempt) return;
      setState("active");
      let last = 0;
      function scan(t: number) {
        if (generation.current !== attempt) return;
        if (t - last > 110 && v!.readyState >= 2) {
          last = t;
          try {
            const result = decode(v!, v!.videoWidth, v!.videoHeight);
            if (result) { stop(); onResult(result); return; }
          } catch {
            stop(); onError("Could not read the camera. Try again or enter the number."); return;
          }
        }
        frame.current = requestAnimationFrame(scan);
      }
      frame.current = requestAnimationFrame(scan);
    } catch (err) {
      if (generation.current !== attempt) return;
      stop();
      const name = (err as DOMException).name;
      onError(name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in your browser or use manual entry."
        : name === "NotFoundError"
          ? "No camera was found. Upload a QR image or use manual entry."
          : "Unable to open the camera. Try again, upload a QR image, or use manual entry.");
    }
  }

  async function openFile(file?: File) {
    if (!file || disabled) return;
    stop(); onStart(); onError("");
    if (!file.type.startsWith("image/") || file.size > 15_000_000) {
      onError("Choose a QR image smaller than 15 MB."); return;
    }
    const attempt = generation.current;
    const url = URL.createObjectURL(file);
    setState("reading");
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (generation.current !== attempt) return;
      const data = decode(img, img.naturalWidth, img.naturalHeight);
      stop();
      if (data) onResult(data);
      else onError("No readable QR code found. Try a clearer photo or enter the tracking number.");
    } catch {
      if (generation.current === attempt) {
        stop(); onError("Unable to read this image. Choose another image.");
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return <div className="scanner">
    <div className={"viewfinder " + (state === "active" ? "is-active" : "is-idle")}>
      <video ref={video} playsInline muted aria-label="Live rear camera preview" className={state === "active" ? "live" : ""}/>
      <div className="scan-guide" aria-hidden="true"><i/><i/><i/><i/></div>
      {state !== "active" && <div className="camera-placeholder">
        <div className="qr-glyph" aria-hidden="true"><i/><i/><i/><i/></div>
        <strong>{state === "starting" ? "Opening camera…" : state === "reading" ? "Reading QR image…" : "Scan a parcel label"}</strong>
        <small>{state === "starting" ? "Allow camera access when prompted." : state === "reading" ? "Looking for a tracking number." : "Use the camera or choose a QR image."}</small>
      </div>}
      {state === "active" && <span className="camera-live" aria-live="polite">Scanning · align QR in the frame</span>}
    </div>
    <div className="buttons scanner-buttons">
      <button type="button" className="primary" onClick={state === "off" ? start : stop} disabled={disabled && state === "off"}>
        {state === "off" ? "Open camera" : state === "reading" ? "Cancel reading" : "Stop camera"}
      </button>
      <button type="button" className="secondary" onClick={() => upload.current?.click()} disabled={disabled}>Upload QR image</button>
      <input type="file" accept="image/*" ref={upload} hidden onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ""; void openFile(file);
      }}/>
    </div>
  </div>;
});
