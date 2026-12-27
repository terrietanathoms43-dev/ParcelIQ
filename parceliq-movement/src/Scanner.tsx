import {useRef,useState,useEffect,useCallback} from "react";
import jsQR from "jsqr";
interface Props { onStart:()=>void; onResult:(value:string)=>void; onError:(message:string)=>void }
export function Scanner({onStart,onResult,onError}:Props){
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const frame=useRef<number>(0);
  const generation=useRef(0);
  const canvas=useRef<HTMLCanvasElement|null>(null);
  const [state,setState]=useState<"off"|"starting"|"active">("off");
  const upload=useRef<HTMLInputElement>(null);
  const stop=useCallback(()=>{
    generation.current++;cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;
    if(video.current)video.current.srcObject=null;
    setState("off");
  },[]);
  useEffect(()=>()=>{generation.current++;cancelAnimationFrame(frame.current); stream.current?.getTracks().forEach(t=>t.stop());},[]);
  const decode=(source:CanvasImageSource,w:number,h:number)=>{
    if(!w||!h)return null;
    const scale=Math.min(1,960/Math.max(w,h));
    const c=canvas.current??(canvas.current=document.createElement("canvas"));
    c.width=Math.round(w*scale);c.height=Math.round(h*scale);
    const ctx=c.getContext("2d",{willReadFrequently:true});if(!ctx)return null;
    ctx.drawImage(source,0,0,c.width,c.height);
    const pixels=ctx.getImageData(0,0,c.width,c.height);
    return jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:"attemptBoth"})?.data??null;
  }
  async function start(){
    stop();onStart();onError("");
    if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){onError("Camera access requires a secure HTTPS connection. Upload a QR image or enter the tracking number instead.");return}
    const attempt=generation.current;
    setState("starting");
    try{
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}},audio:false});
      if(generation.current!==attempt){media.getTracks().forEach(t=>t.stop());return}
      stream.current=media; const v=video.current;if(!v){stop();return}
      v.srcObject=media;await v.play();if(generation.current!==attempt)return;
      setState("active");
      let last=0;
      function scan(t:number){
        if(generation.current!==attempt)return;
        if(t-last>110&&v!.readyState>=2){last=t;try{const result=decode(v!,v!.videoWidth,v!.videoHeight); if(result){stop();onResult(result);return}}catch{stop();onError("Could not read the camera. Try again or enter the number.");return}}
        frame.current=requestAnimationFrame(scan)
      }
      frame.current=requestAnimationFrame(scan)
    }catch(err){if(generation.current!==attempt)return;stop();const name=(err as DOMException).name;onError(name==="NotAllowedError"?"Camera permission was denied. Allow camera access in your browser or use manual entry.":"Unable to open the camera. Try a QR image or manual entry.")}
  }
  async function openFile(file?:File){
    if(!file)return; stop();onStart();onError("");
    if(!file.type.startsWith("image/")||file.size>15_000_000){onError("Choose a QR image smaller than 15 MB.");return}
    const attempt=generation.current;const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();if(generation.current!==attempt)return;
      const data=decode(img,img.naturalWidth,img.naturalHeight);
      if(data)onResult(data);else onError("No readable QR code found. Try a clearer photo or enter the tracking number.")
    }catch{if(generation.current===attempt)onError("Unable to read this image. Choose another image.")}finally{URL.revokeObjectURL(url);if(upload.current)upload.current.value=""}
  }
  return <div>
    <div className="viewfinder"><video ref={video} playsInline muted aria-label="Live rear camera preview" className={state==="active"?"live":""}/><div className="scan-guide"><i/><i/><i/><i/></div>{state!=="active"&&<div className="camera-placeholder"><span className="camera-symbol">⌑</span><strong>{state==="starting"?"Opening camera…":"Scan a parcel label"}</strong><small>{state==="starting"?"Allow camera access when prompted":"Position the QR code inside the frame"}</small></div>}</div>
    <div className="buttons"><button type="button" className="primary" onClick={state==="off"?start:stop}>{state==="off"?"Open camera":"Stop camera"}</button><button type="button" className="secondary" onClick={()=>upload.current?.click()}>Upload QR image</button><input type="file" accept="image/*" ref={upload} hidden onChange={e=>void openFile(e.target.files?.[0])}/></div>
  </div>
}
