import {useEffect,useRef,useState,type FormEvent} from "react";
import QRCode from "qrcode";
import {branches,currentStatus,nextStatus,jamaicaTime,normalizeTracking,type Branch,type Parcel,type ParcelGateway,type Registration} from "./domain";
import {Scanner} from "./Scanner";
import {SignaturePad} from "./SignaturePad";

type Tab="register"|"scan"|"delivery";
const sampleNumber="PIQ-DEMO-001";
const empty:Registration={sender:"",recipient:"",recipientPhone:"",origin:"Kingston",destination:"Montego Bay",description:"",weight:""};
const errorMessage=(err:unknown)=>err instanceof Error?err.message:"An unexpected error occurred. Try again.";
function Status({parcel}:{parcel:Parcel}){return <span className={"status "+(currentStatus(parcel)==="Delivered"?"success":"")}>{currentStatus(parcel)}</span>}
function ParcelSummary({parcel}:{parcel:Parcel}){return <div className="parcel-summary"><div><span className="eyebrow">Tracking number</span><strong className="tracking">{parcel.trackingNumber}</strong><span>{parcel.recipient} · {parcel.description}</span></div><Status parcel={parcel}/><div className="route"><span>{parcel.origin}</span><span aria-hidden>→</span><span>{parcel.destination}</span></div></div>}
function History({parcel}:{parcel:Parcel}){return <section className="history"><h3>Movement history</h3><ol>{[...parcel.history].reverse().map((item,i)=><li key={item.recordedAt+item.status}><div className={"history-dot "+(i===0?"latest":"")}/><div><strong>{item.status}</strong><small>{item.location} · {jamaicaTime(item.recordedAt)}</small></div></li>)}</ol></section>}
function Label({parcel,onClose,onScan}:{parcel:Parcel;onClose:()=>void;onScan:()=>void}){
  const qrVersion=useRef(0);const [qr,setQr]=useState("");const [failure,setFailure]=useState("");
  useEffect(()=>{const version=++qrVersion.current;setQr("");setFailure("");QRCode.toDataURL(parcel.trackingNumber,{width:420,margin:4,errorCorrectionLevel:"M"}).then(v=>{if(qrVersion.current===version)setQr(v)}).catch(()=>{if(qrVersion.current===version)setFailure("Couldn't generate the QR label. Close and retry.")});return()=>{qrVersion.current++}},[parcel.trackingNumber]);
  return <section className="card label-card"><div className="card-heading"><div><h2>Parcel label</h2><p>Print and attach to the parcel, or download the QR image.</p></div><button className="link" onClick={onClose}>Close</button></div>
    <div className="print-label" id="print-label"><div className="label-brand">ParcelIQ <span>QR LABEL</span></div><div className="label-route"><span>{parcel.origin}</span><span>→</span><span>{parcel.destination}</span></div>{qr?<img src={qr} alt={"QR code for "+parcel.trackingNumber}/>:<p role="status">{failure||"Generating QR code…"}</p>}<strong>{parcel.trackingNumber}</strong><small>Scan to look up parcel</small></div>
    <div className="buttons"><button className="primary" onClick={()=>window.print()} disabled={!qr}>Print label</button>{qr&&<a className="secondary button" href={qr} download={parcel.trackingNumber+".png"}>Download QR</a>}<button className="secondary" onClick={onScan}>Scan / move parcel</button></div>
  </section>
}
export function App({gateway}:{gateway:ParcelGateway}){
  const [tab,setTab]=useState<Tab>("register");
  const [registration,setRegistration]=useState<Registration>(empty);
  const [parcel,setParcel]=useState<Parcel|null>(null);
  const [label,setLabel]=useState<Parcel|null>(null);
  const [query,setQuery]=useState("");
  const [branch,setBranch]=useState<Branch>("Kingston");
  const [receiver,setReceiver]=useState("");
  const [signature,setSignature]=useState<string|null>(null);
  const [error,setError]=useState("");const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const clearFeedback=()=>{setError("");setMessage("")};
  const selectParcel=(p:Parcel)=>{setParcel(p);setQuery(p.trackingNumber);setBranch(nextStatus(p)==="At destination branch"||nextStatus(p)==="Out for delivery"?p.destination:p.history.at(-1)!.location);setReceiver("");setSignature(null);};
  function chooseTab(t:Tab){if(lock.current)return;setTab(t);setLabel(null);clearFeedback()}
  function changeField<K extends keyof Registration>(key:K,value:Registration[K]){setRegistration(r=>({...r,[key]:value}))}
  async function process(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);clearFeedback();try{await fn()}catch(err){setError(errorMessage(err))}finally{lock.current=false;setBusy(false)}}
  async function register(e:FormEvent){e.preventDefault();await process(async()=>{const p=await gateway.register(registration);selectParcel(p);setLabel(p);setRegistration(empty);setMessage("Parcel registered. Your QR label is ready.")})}
  async function lookup(raw:string){await process(async()=>{setParcel(null);setReceiver("");setSignature(null);const number=normalizeTracking(raw);setQuery(number);const found=await gateway.find(number);if(!found)throw new Error("Parcel not found. Check the number or scan another label.");selectParcel(found);setMessage("Parcel found.")})}
  async function record(){if(!parcel)return;const status=nextStatus(parcel);if(!status||status==="Delivered")return;await process(async()=>{const updated=await gateway.recordMovement(parcel.trackingNumber,status,branch);selectParcel(updated);setMessage("Movement recorded.")})}
  async function deliver(e:FormEvent){e.preventDefault();if(!parcel||!signature)return;await process(async()=>{const p=await gateway.confirmDelivery(parcel.trackingNumber,receiver,signature);selectParcel(p);setMessage("Delivery confirmed. Signature captured.")})}
  async function showSample(){await process(async()=>{const p=await gateway.find(sampleNumber);if(!p)throw new Error("Sample parcel unavailable.");setLabel(p)})}
  function useLabel(){if(!label)return;const p=label;chooseTab("scan");void lookup(p.trackingNumber)}
  const lookupForm=<form className="lookup" onSubmit={e=>{e.preventDefault();void lookup(query)}}><label htmlFor="tracking-search">Tracking number</label><div className="input-row"><input id="tracking-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Enter tracking number" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={64} required/><button className="primary" disabled={busy}>Find parcel</button></div><div className="sample"><button type="button" className="link" onClick={()=>void lookup(sampleNumber)} disabled={busy}>Use sample parcel</button><button type="button" className="link" onClick={()=>void showSample()} disabled={busy}>Show sample QR</button></div></form>;
  return <div className="app">
    <header className="header"><div className="brand"><span className="brand-mark" aria-hidden>PI</span><span>ParcelIQ<small>Swift Flying Couriers</small></span></div><span className="header-caption">Parcel operations</span><span className="demo-indicator">Demo workspace</span></header>
    <main className="workspace">
      <div className="page-heading"><div><p className="eyebrow">Operations</p><h1>Parcel movement</h1><p>Register, scan and confirm parcel deliveries.</p></div></div>
      <nav className="tabs" aria-label="Parcel workstream">{([["register","Register parcel"],["scan","Scan & move"],["delivery","Proof of delivery"]] as const).map(([key,title])=><button key={key} type="button" className={tab===key?"selected":""} aria-current={tab===key?"page":undefined} onClick={()=>chooseTab(key)}>{title}</button>)}</nav>
      <div className="notice"><span aria-hidden>ⓘ</span><span>Training preview. Use sample details only; records and signatures are held in this session and reset when you reload.</span></div>
      {error&&<div role="alert" className="feedback error">{error}</div>}{message&&<div role="status" className="feedback good">{message}</div>}
      {label&&<Label parcel={label} onClose={()=>setLabel(null)} onScan={useLabel}/>}
      {tab==="register"&&<section className="card"><div className="card-heading"><div><h2>Register parcel</h2><p>Enter parcel details to create a tracking number and printable QR label.</p></div></div>
        <form onSubmit={register} className="form">
          <div className="form-section"><h3>Sender & recipient</h3><div className="form-grid">
            <label>Sender name <span>*</span><input required maxLength={100} value={registration.sender} onChange={e=>changeField("sender",e.target.value)} placeholder="Sender or business"/></label>
            <label>Recipient name <span>*</span><input required maxLength={100} value={registration.recipient} onChange={e=>changeField("recipient",e.target.value)} placeholder="Full name"/></label>
            <label>Recipient phone <span>*</span><input type="tel" required maxLength={25} value={registration.recipientPhone} onChange={e=>changeField("recipientPhone",e.target.value)} placeholder="876 555 0100"/></label>
          </div></div>
          <div className="form-section"><h3>Parcel details</h3><div className="form-grid">
            <label>Origin branch <span>*</span><select value={registration.origin} onChange={e=>changeField("origin",e.target.value as Branch)}>{branches.map(b=><option key={b}>{b}</option>)}</select></label>
            <label>Destination branch <span>*</span><select value={registration.destination} onChange={e=>changeField("destination",e.target.value as Branch)}>{branches.map(b=><option key={b}>{b}</option>)}</select></label>
            <label className="wide">Parcel description <span>*</span><textarea required maxLength={250} rows={2} value={registration.description} onChange={e=>changeField("description",e.target.value)} placeholder="e.g. Document envelope"/></label>
            <label>Weight (kg)<input type="number" min="0.01" max="1000" step="0.01" value={registration.weight} onChange={e=>changeField("weight",e.target.value)} placeholder="Optional"/></label>
          </div></div>
          <div className="submit-row"><span>Fields marked * are required.</span><button type="submit" className="primary" disabled={busy}>{busy?"Registering…":"Register & generate QR"}</button></div>
        </form></section>}
      {tab==="scan"&&<div className="two-columns"><section className="card"><div className="card-heading"><div><h2>Scan parcel</h2><p>Use the phone camera or enter the parcel number manually.</p></div></div><Scanner onStart={()=>{setParcel(null);setReceiver("");setSignature(null);clearFeedback()}} onResult={v=>void lookup(v)} onError={setError}/><div className="separator"/>{lookupForm}</section>
        <section className="card"><div className="card-heading"><div><h2>Record movement</h2><p>Confirm the next step before updating the parcel.</p></div></div>
          {parcel?<><ParcelSummary parcel={parcel}/>{nextStatus(parcel)==="Delivered"?<div className="action-box"><h3>Ready for delivery</h3><p>Capture the recipient’s signature before marking delivered.</p><button className="primary" onClick={()=>chooseTab("delivery")}>Capture signature</button></div>:nextStatus(parcel)?<div className="action-box"><h3>Next movement</h3><div className="next-movement">{nextStatus(parcel)}</div><label>Recording branch<select value={branch} onChange={e=>setBranch(e.target.value as Branch)}>{branches.map(b=><option key={b}>{b}</option>)}</select></label><button className="primary" disabled={busy} onClick={()=>void record()}>Confirm movement</button></div>:<div className="feedback good">Parcel has been delivered.</div>}<History parcel={parcel}/></>:<div className="empty-state"><strong>No parcel selected</strong><p>Scan a QR code or enter a tracking number to view and update it.</p></div>}
        </section></div>}
      {tab==="delivery"&&<div className="two-columns"><section className="card"><div className="card-heading"><div><h2>Locate parcel</h2><p>Find the parcel before recording proof of receipt.</p></div></div>{lookupForm}{parcel&&<ParcelSummary parcel={parcel}/>}</section>
        <section className="card"><div className="card-heading"><div><h2>Delivery signature</h2><p>Confirm the person receiving the parcel and capture their signature.</p></div></div>
        {!parcel?<div className="empty-state"><strong>No parcel selected</strong><p>Find a parcel that is out for delivery.</p></div>:parcel.proof?<div className="receipt"><div className="feedback good">Delivery confirmed</div><label>Received by<strong>{parcel.proof.receivedBy}</strong></label><label>Received at<strong>{jamaicaTime(parcel.proof.receivedAt)}</strong></label><img className="saved-signature" src={parcel.proof.signaturePng} alt="Captured delivery signature"/></div>:currentStatus(parcel)!=="Out for delivery"?<div className="empty-state"><strong>Not ready for delivery</strong><p>Record parcel movements until the status is Out for delivery.</p><button className="secondary" onClick={()=>chooseTab("scan")}>Go to Scan & move</button></div>:<form className="form" onSubmit={deliver}><label>Received by <span>*</span><input required maxLength={100} value={receiver} onChange={e=>setReceiver(e.target.value)} placeholder="Recipient's full name"/></label><label>Signature <span>*</span></label><SignaturePad key={parcel.trackingNumber} onChange={setSignature}/><button type="submit" className="primary" disabled={busy||!signature||!receiver.trim()}>{busy?"Confirming…":"Confirm delivery"}</button></form>}{parcel&&<History parcel={parcel}/>}
        </section></div>}
      <footer>ParcelIQ · Parcel movement & delivery workstream</footer>
    </main>
  </div>
}
