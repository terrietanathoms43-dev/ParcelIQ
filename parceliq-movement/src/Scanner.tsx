import {forwardRef, useRef, useState, useEffect, useCallback, useImperativeHandle} from "react";
import jsQR from "jsqr";

interface Props {
  disabled?: boolean;
  onStart: () => void;
  onResult: (value: string) => void;
  onManual: () => void;
}
export interface ScannerHandle { open: () => void; stop: () => void }
type ScannerState = "off" | "starting" | "active" | "reading";
type TorchCapabilities = MediaTrackCapabilities & {torch?: boolean};

export function ScanIcon({size = 24}: {size?: number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3"/>
    <path d="M7 7h3v3H7zm7 0h3v3h-3zM7 14h3v3H7zm7 0h2v2h-2zm3 3h1"/>
  </svg>;
}
function CameraIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9a2 2 0 0 1 2-2z"/><circle cx="12" cy="13" r="4"/></svg>;
}
function TorchIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 6h10l-3 5v8a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-8L7 6zm5-4v1m-5-1-1 1m12-1 1 1m-7 10h.01"/></svg>;
}
function GalleryIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9" r="1.5"/><path d="m3 17 4-4 4 4 5-6 5 5"/></svg>;
}
function CloseIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>;
}

export const Scanner = forwardRef<ScannerHandle, Props>(function Scanner({disabled, onStart, onResult, onManual}, ref) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const frame = useRef(0);
  const generation = useRef(0);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<ScannerState>("off");
  const [message, setMessage] = useState("");
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchBusy, setTorchBusy] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const halt = useCallback(() => {
    generation.current++;
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(t => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setTorchAvailable(false); setTorchOn(false); setTorchBusy(false);
    setState("off");
  }, []);
  const stop = useCallback(() => {
    halt(); setMessage("");
    if (dialog.current?.open) dialog.current.close();
  }, [halt]);
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden && dialog.current?.open) {
        halt(); setMessage("Camera paused. Tap Camera to resume or choose a QR image.");
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      generation.current++;
      cancelAnimationFrame(frame.current);
      stream.current?.getTracks().forEach(t => t.stop());
      stream.current = null;
    };
  }, [halt]);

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

  function fail(message: string) { halt(); setMessage(message); }

  async function start() {
    if (disabled || !dialog.current?.open) return;
    halt(); onStart(); setMessage("");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setMessage("Camera access requires HTTPS. Upload a QR image or enter the tracking number instead.");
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
      const track = media.getVideoTracks()[0];
      const capabilities = track?.getCapabilities?.() as TorchCapabilities | undefined;
      setTorchAvailable(capabilities?.torch === true);
      media.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
        if (generation.current === attempt) fail("Camera disconnected. Tap Camera to reopen it.");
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
            fail("Could not read the camera. Try again or enter the number."); return;
          }
        }
        frame.current = requestAnimationFrame(scan);
      }
      frame.current = requestAnimationFrame(scan);
    } catch (err) {
      if (generation.current !== attempt) return;
      const name = (err as DOMException).name;
      fail(name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in your browser or use manual entry."
        : name === "NotFoundError"
          ? "No camera was found. Upload a QR image or use manual entry."
          : "Unable to open the camera. Try again, upload a QR image, or use manual entry.");
    }
  }

  function open() {
    if (disabled || !dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    void start();
  }
  useImperativeHandle(ref, () => ({open, stop}));

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || !torchAvailable || torchBusy) return;
    const attempt = generation.current;
    const next = !torchOn;
    setTorchBusy(true);
    try {
      await track.applyConstraints({advanced: [{torch: next} as MediaTrackConstraintSet]});
      if (generation.current === attempt) setTorchOn(next);
    } catch {
      if (generation.current === attempt) {setTorchAvailable(false); setTorchOn(false); setMessage("Flashlight is unavailable on this camera.");}
    } finally {
      if (generation.current === attempt) setTorchBusy(false);
    }
  }

  async function openFile(file?: File) {
    if (!file || disabled || !dialog.current?.open) return;
    halt(); onStart(); setMessage("");
    if (!file.type.startsWith("image/") || file.size > 15_000_000) {
      setMessage("Choose a QR image smaller than 15 MB."); return;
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
      if (data) { stop(); onResult(data); }
      else fail("No readable QR code found. Try a clearer photo or enter the tracking number.");
    } catch {
      if (generation.current === attempt) fail("Unable to read this image. Choose another image.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return <dialog ref={dialog} className="scan-dialog" aria-labelledby="qr-scanner-title" onCancel={e => {e.preventDefault(); stop();}}>
    <div className={"scan-screen " + (state === "active" ? "camera-active" : "")}>
      <video ref={video} playsInline muted aria-label="Live rear camera preview" className="scan-video"/>
      <div className="scan-shade" aria-hidden="true"/>
      <header className="scanner-heading">
        <button type="button" className="scan-close" autoFocus onClick={stop} aria-label="Close QR scanner"><CloseIcon/></button>
        <div><h2 id="qr-scanner-title">Scan parcel QR</h2><p>Position the label within the guide.</p></div>
      </header>
      <div className="scanner-center">
        <div className="scan-target">
          <span className="target-corner top-left" aria-hidden="true"/><span className="target-corner top-right" aria-hidden="true"/><span className="target-corner bottom-left" aria-hidden="true"/><span className="target-corner bottom-right" aria-hidden="true"/>
          {state !== "active" && <div className="scan-placeholder"><ScanIcon size={48}/><strong>{state === "starting" ? "Opening camera…" : state === "reading" ? "Reading QR image…" : "Camera paused"}</strong><span>{state === "starting" ? "Allow camera access when asked." : state === "reading" ? "Looking for a tracking number." : "Tap Camera to try again."}</span></div>}
        </div>
        {state === "active" && <p className="scan-live" role="status"><i aria-hidden="true"/> Looking for a QR code</p>}
        {message && <p className="scan-message" role="alert">{message}</p>}
      </div>
      <div className="scanner-bottom">
        <div className="scanner-tools">
          <button type="button" className={"scan-tool "+(torchOn?"tool-active":"")} onClick={() => void toggleTorch()} disabled={!torchAvailable || torchBusy} aria-pressed={torchOn} title={torchAvailable ? "Toggle flashlight" : "Flashlight unavailable on this camera"}><span><TorchIcon/></span><small>Flashlight</small></button>
          {state === "off" && <button type="button" className="scan-tool" onClick={() => void start()}><span><CameraIcon/></span><small>Camera</small></button>}
          <button type="button" className="scan-tool" onClick={() => upload.current?.click()} disabled={state === "reading"}><span><GalleryIcon/></span><small>Gallery</small><span className="sr-only">Upload QR image</span></button>
          <input type="file" accept="image/*" ref={upload} hidden onChange={e => {const file = e.target.files?.[0];e.target.value = "";void openFile(file);}}/>
        </div>
        <button type="button" className="scan-manual" onClick={() => {stop();onManual();}}>Enter tracking number instead</button>
      </div>
    </div>
  </dialog>;
});
