import {useEffect, useRef, useState, useCallback, type PointerEvent} from "react";

type Point = {x: number; y: number};
type Stroke = Point[];
export interface SignatureDraft { strokes: Stroke[]; png: string | null }
export const emptySignature: SignatureDraft = {strokes: [], png: null};
type Props = {
  value: SignatureDraft;
  disabled?: boolean;
  onChange: (draft: SignatureDraft) => void;
  onDrawingChange: (drawing: boolean) => void;
};

function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number, lineWidth: number) {
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#173c62";
  ctx.fillStyle = "#173c62";
  for (const stroke of strokes) {
    if (!stroke.length) continue;
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(stroke[0].x * width, stroke[0].y * height, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.moveTo(stroke[0].x * width, stroke[0].y * height);
    for (const point of stroke.slice(1)) ctx.lineTo(point.x * width, point.y * height);
    ctx.stroke();
  }
}
function exportSignature(strokes: Stroke[]): SignatureDraft {
  const hasInk = strokes.some(s => s.length > 1 && s.some(p => Math.hypot(p.x - s[0].x, p.y - s[0].y) > .012));
  if (!hasInk) return {strokes, png: null};
  // Stable bounded PNG independent of phone screen size, rotation and device pixel ratio.
  const canvas = document.createElement("canvas");
  canvas.width = 900; canvas.height = 450;
  const ctx = canvas.getContext("2d");
  if (!ctx) return {strokes, png: null};
  paint(ctx, strokes, canvas.width, canvas.height, 5);
  return {strokes, png: canvas.toDataURL("image/png")};
}

export function SignaturePad({value, disabled, onChange, onDrawingChange}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>(value.strokes);
  const activeStroke = useRef<Stroke | null>(null);
  const pointer = useRef<number | null>(null);
  const [drawing, setDrawing] = useState(false);
  const redraw = useCallback(() => {
    const c = canvas.current; if (!c) return;
    const bounds = c.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const width = Math.round(bounds.width * dpr), height = Math.round(bounds.height * dpr);
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
    const ctx = c.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(ctx, activeStroke.current ? [...strokes.current, activeStroke.current] : strokes.current, bounds.width, bounds.height, 2.5);
  }, []);

  useEffect(() => {
    strokes.current = value.strokes;
    redraw();
  }, [value.strokes, redraw]);
  useEffect(() => {
    const ro = new ResizeObserver(redraw);
    if (canvas.current) ro.observe(canvas.current);
    return () => ro.disconnect();
  }, [redraw]);

  function point(e: PointerEvent<HTMLCanvasElement>): Point {
    const bounds = e.currentTarget.getBoundingClientRect();
    return {x: Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height))};
  }
  function finish(e: PointerEvent<HTMLCanvasElement>, commit: boolean) {
    if (pointer.current !== e.pointerId) return;
    const completed = activeStroke.current;
    pointer.current = null; activeStroke.current = null; setDrawing(false); onDrawingChange(false);
    if (commit && completed?.length) {
      const next = [...strokes.current, completed];
      strokes.current = next; onChange(exportSignature(next));
    }
    redraw();
  }
  function replace(next: Stroke[]) {
    pointer.current = null; activeStroke.current = null; strokes.current = next;
    setDrawing(false); onDrawingChange(false); onChange(exportSignature(next)); redraw();
  }

  return <div>
    <div className={"signature-surface " + (value.png ? "has-signature" : "")}>
      <canvas ref={canvas} aria-label="Recipient signature drawing area" aria-describedby="signature-instructions"
        onPointerDown={e => {
          if (disabled || pointer.current !== null || e.button !== 0) return;
          e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = e.pointerId; activeStroke.current = [point(e)];
          setDrawing(true); onDrawingChange(true); redraw();
        }}
        onPointerMove={e => {
          if (pointer.current !== e.pointerId || !activeStroke.current) return;
          activeStroke.current.push(point(e)); redraw();
        }}
        onPointerUp={e => finish(e, true)}
        onPointerCancel={e => finish(e, false)}
        onLostPointerCapture={e => finish(e, false)}
      />
      {!value.strokes.length && !drawing && <span className="signature-hint">Sign here</span>}
    </div>
    <div className="pad-actions">
      <span id="signature-instructions">{value.png ? "Signature captured" : "Draw with your finger or mouse"}</span>
      <button type="button" className="link" onClick={() => replace(strokes.current.slice(0,-1))} disabled={disabled || drawing || !value.strokes.length}>Undo</button>
      <button type="button" className="link" onClick={() => replace([])} disabled={disabled || drawing || !value.strokes.length}>Clear</button>
    </div>
  </div>;
}
