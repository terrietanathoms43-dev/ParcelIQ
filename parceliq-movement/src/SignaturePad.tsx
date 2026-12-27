import {useEffect,useRef,useState,useCallback,type PointerEvent} from "react";
type Point={x:number;y:number};
type Props={onChange:(signature:string|null)=>void};
export function SignaturePad({onChange}:Props){
  const canvas=useRef<HTMLCanvasElement>(null);
  const strokes=useRef<Point[][]>([]);
  const drawing=useRef<number|null>(null);
  const [count,setCount]=useState(0);
  const redraw=useCallback(()=>{
    const c=canvas.current;if(!c)return;const ctx=c.getContext("2d");if(!ctx)return;
    const bounds=c.getBoundingClientRect(),dpr=Math.max(1,window.devicePixelRatio||1);
    c.width=Math.max(1,Math.round(bounds.width*dpr));c.height=Math.max(1,Math.round(bounds.height*dpr));
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.lineWidth=2.5;ctx.lineJoin="round";ctx.lineCap="round";ctx.strokeStyle="#173c62";ctx.fillStyle="#173c62";
    for(const stroke of strokes.current){
      if(!stroke.length)continue;ctx.beginPath();
      if(stroke.length===1){ctx.arc(stroke[0].x*bounds.width,stroke[0].y*bounds.height,1.25,0,Math.PI*2);ctx.fill();continue;}
      ctx.moveTo(stroke[0].x*bounds.width,stroke[0].y*bounds.height);for(const p of stroke.slice(1))ctx.lineTo(p.x*bounds.width,p.y*bounds.height);ctx.stroke();
    }
  },[]);
  useEffect(()=>{redraw();const ro=new ResizeObserver(redraw);if(canvas.current)ro.observe(canvas.current);return()=>ro.disconnect()},[redraw]);
  const point=(e:PointerEvent<HTMLCanvasElement>):Point=>{const b=e.currentTarget.getBoundingClientRect();return{x:Math.min(1,Math.max(0,(e.clientX-b.left)/b.width)),y:Math.min(1,Math.max(0,(e.clientY-b.top)/b.height))}};
  function emit(){
    setCount(strokes.current.length);
    const hasInk=strokes.current.some(s=>s.length>1&&s.some(p=>Math.hypot(p.x-s[0].x,p.y-s[0].y)>.012));
    onChange(hasInk&&canvas.current?canvas.current.toDataURL("image/png"):null)
  }
  function end(e:PointerEvent<HTMLCanvasElement>){if(drawing.current!==e.pointerId)return;drawing.current=null;emit()}
  function clear(){drawing.current=null;strokes.current=[];redraw();emit()}
  function undo(){drawing.current=null;strokes.current.pop();redraw();emit()}
  return <div><div className="signature-surface"><canvas ref={canvas} aria-label="Recipient signature drawing area" onPointerDown={e=>{if(drawing.current!==null||e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drawing.current=e.pointerId;strokes.current.push([point(e)]);onChange(null);redraw()}} onPointerMove={e=>{if(drawing.current!==e.pointerId)return;strokes.current.at(-1)?.push(point(e));redraw()}} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}/>{count===0&&<span className="signature-hint">Sign here</span>}</div><div className="pad-actions"><span>Draw with your finger or mouse</span><button type="button" className="link" onClick={undo} disabled={!count}>Undo</button><button type="button" className="link" onClick={clear} disabled={!count}>Clear</button></div></div>
}
