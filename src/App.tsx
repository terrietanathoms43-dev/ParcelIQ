import {useEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import QRCode from "qrcode";
import {
  branches, currentStatus, nextStatus, jamaicaTime, normalizeTracking, registrationErrors,
  type Branch, type Parcel, type ParcelGateway, type Registration, type RegistrationErrors
} from "./domain";
import {Scanner, ScanIcon, type ScannerHandle} from "./Scanner";
import {SignaturePad, emptySignature, type SignatureDraft} from "./SignaturePad";

type Tab = "register" | "scan" | "delivery";
type Area = "register" | "lookup" | "movement" | "delivery" | "label";
type FeedbackValue = {area: Area; type: "error" | "good"; text: string} | null;
const empty: Registration = {sender: "", recipient: "", recipientPhone: "", origin: "Kingston", destination: "Montego Bay", description: "", weight: ""};
const errorMessage = (err: unknown) => err instanceof Error ? err.message : "An unexpected error occurred. Try again.";

function UiIcon({name, size = 22}: {name: "register" | "scan" | "delivery" | "arrow" | "back" | "copy" | "print" | "download" | "check" | "package" | "history" | "close" | "chevron"; size?: number}) {
  if (name === "scan") return <ScanIcon size={size}/>;
  const path = {
    register: <><path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3zM3.5 7.5 12 12l8.5-4.5M12 12v9"/><path d="M7.8 5.3l8.5 4.4"/></>,
    package: <><path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3zM3.5 7.5 12 12l8.5-4.5M12 12v9"/><path d="M7.8 5.3l8.5 4.4"/></>,
    delivery: <><path d="M7 4h10a2 2 0 0 1 2 2v14H5V6a2 2 0 0 1 2-2z"/><path d="M9 4V3h6v1M8.5 13l2.5 2.5L15.5 11"/></>,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
    back: <path d="M20 12H5m6-6-6 6 6 6"/>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    print: <><path d="M7 8V3h10v5M7 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-3M7 14h10v7H7z"/><path d="M18 12h.01"/></>,
    download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>,
    check: <path d="m5 12 4 4 10-10"/>,
    history: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    chevron: <path d="m9 6 6 6-6 6"/>
  }[name];
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
}

function Feedback({value, area}: {value: FeedbackValue; area: Area}) {
  return value?.area === area
    ? <div role={value.type === "error" ? "alert" : "status"} className={"feedback " + value.type}>{value.text}</div>
    : null;
}
function Status({parcel}: {parcel: Parcel}) {
  const status = currentStatus(parcel);
  return <span className={"status " + (status === "Delivered" ? "success" : status === "Out for delivery" ? "ready" : "")}>
    <i aria-hidden="true"/>{status}
  </span>;
}
function ParcelSummary({parcel, onLabel, showHistory = false}: {parcel: Parcel; onLabel: () => void; showHistory?: boolean}) {
  const historyDialog = useRef<HTMLDialogElement>(null);
  return <div className="parcel-summary">
    <div className="summary-top">
      <div>
        <span className="eyebrow">Tracking number</span>
        <strong className="tracking">{parcel.trackingNumber}</strong>
      </div>
      <Status parcel={parcel}/>
    </div>
    <dl className="summary-details">
      <div><dt>Recipient</dt><dd>{parcel.recipient}</dd></div>
      <div><dt>Contents</dt><dd>{parcel.description}</dd></div>
    </dl>
    <div className="summary-footer">
      <div className="route"><span>{parcel.origin}</span><UiIcon name="arrow" size={15}/><span>{parcel.destination}</span></div>
      <div className="summary-tools">
        <button type="button" className="link label-link" onClick={onLabel} aria-label="View QR label"><ScanIcon size={17}/> QR label</button>
      </div>
    </div>
    {showHistory && <button type="button" className="history-open" onClick={() => historyDialog.current?.showModal()} aria-label="View movement history" aria-haspopup="dialog">
      <UiIcon name="history" size={20}/><span>Movement history</span><small>{parcel.history.length} {parcel.history.length === 1 ? "update" : "updates"}</small><UiIcon name="chevron" size={18}/>
    </button>}
    {showHistory && <dialog ref={historyDialog} className="movement-history-dialog" aria-labelledby="movement-history-title">
      <div className="history-panel">
        <header className="history-header">
          <div><h2 id="movement-history-title">Movement history</h2><p className="history-tracking">{parcel.trackingNumber}</p></div>
          <button type="button" className="history-close" aria-label="Close movement history" onClick={() => historyDialog.current?.close()}><UiIcon name="close" size={23}/></button>
        </header>
        <div className="history-scroll">
          <ol className="movement-timeline" aria-label="Movement updates, most recent first">
            {[...parcel.history].reverse().map((item, i) => <li key={item.recordedAt + item.status + i} className={i === 0 ? "current-event" : ""}>
              <span className="timeline-marker" aria-hidden="true">{i === 0 ? <UiIcon name="check" size={16}/> : <span/>}</span>
              <div className="timeline-event">
                <div className="timeline-heading"><strong>{item.status}</strong>{i === 0 && <span className="timeline-current">Latest</span>}</div>
                <span className="timeline-location">{item.location}</span>
                <time dateTime={item.recordedAt}>{jamaicaTime(item.recordedAt)}</time>
              </div>
            </li>)}
          </ol>
        </div>
      </div>
    </dialog>}
  </div>;
}
function DeliveryParcelSummary({parcel}: {parcel: Parcel}) {
  return <div className="parcel-summary delivery-parcel-summary">
    <div className="summary-top">
      <div><span className="eyebrow">Tracking number</span><strong className="tracking">{parcel.trackingNumber}</strong></div>
      <Status parcel={parcel}/>
    </div>
    <dl className="summary-details">
      <div><dt>Recipient</dt><dd>{parcel.recipient}</dd></div>
      <div><dt>Destination branch</dt><dd>{parcel.destination}</dd></div>
    </dl>
  </div>;
}
function labelImage(qr: string, parcel: Parcel) {
  return new Promise<string>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = 600; c.height = 710;
        const ctx = c.getContext("2d"); if (!ctx) throw new Error("Unable to create label.");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        ctx.strokeStyle = "#172c40"; ctx.lineWidth = 3; ctx.strokeRect(15, 15, 570, 680);
        ctx.fillStyle = "#172c40"; ctx.textAlign = "center";
        ctx.font = "bold 40px sans-serif"; ctx.fillText("ParcelIQ", 300, 78);
        ctx.font = "bold 24px sans-serif"; ctx.fillText(parcel.origin + "  →  " + parcel.destination, 300, 126, 530);
        ctx.drawImage(image, 90, 145, 420, 420);
        ctx.font = "bold 26px monospace"; ctx.fillText(parcel.trackingNumber, 300, 606, 540);
        ctx.font = "20px sans-serif"; ctx.fillText("Scan to look up parcel", 300, 655);
        resolve(c.toDataURL("image/png"));
      } catch (err) { reject(err); }
    };
    image.onerror = () => reject(new Error("Unable to render label."));
    image.src = qr;
  });
}
function Label({parcel, onClose, onScan, feedback}: {parcel: Parcel; onClose: () => void; onScan: () => void; feedback: FeedbackValue}) {
  const [qr, setQr] = useState("");
  const [download, setDownload] = useState("");
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    let active = true;
    setQr(""); setDownload(""); setFailure(""); setCopyStatus("");
    QRCode.toDataURL(parcel.trackingNumber, {width: 420, margin: 4, errorCorrectionLevel: "M"})
      .then(async value => {
        if (!active) return;
        setQr(value);
        const label = await labelImage(value, parcel);
        if (active) setDownload(label);
      }).catch(() => { if (active) setFailure("Could not generate the full label. Please retry."); });
    return () => {active = false;};
  }, [parcel, attempt]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(parcel.trackingNumber);
      setCopyStatus("Tracking number copied.");
    } catch {
      setCopyStatus("Copy unavailable. Select the tracking number on the label to copy it.");
    }
  }
  return <section className="card label-card" aria-labelledby="label-heading">
    <div className="card-heading">
      <div><h1 id="label-heading" tabIndex={-1}>Parcel label</h1><p>Attach the label to your parcel.</p></div>
      <button type="button" className="link" onClick={onClose}>Close</button>
    </div>
    <Feedback value={feedback} area="label"/>
    <div className="label-layout">
      <div className="print-label" id="print-label">
        <div className="label-brand">ParcelIQ <span>PARCEL LABEL</span></div>
        <div className="label-route"><span>{parcel.origin}</span><span>→</span><span>{parcel.destination}</span></div>
        {qr ? <img src={qr} alt={"QR code for " + parcel.trackingNumber}/> : <p aria-live="polite">Generating QR code…</p>}
        <strong className="label-number">{parcel.trackingNumber}</strong><small>Scan to look up parcel</small>
      </div>
      <div className="label-actions">
        {failure && <div role="alert" className="feedback error">{failure}<button className="link" type="button" onClick={() => setAttempt(v => v + 1)}>Retry QR label</button></div>}
        <div className="label-action-pair">
          <button className="secondary" type="button" onClick={() => window.print()} disabled={!qr} aria-label="Print label"><UiIcon name="print" size={18}/> Print</button>
          {download
            ? <a className="secondary button" href={download} download={parcel.trackingNumber + "-label.png"} aria-label="Download label PNG"><UiIcon name="download" size={18}/> Download</a>
            : <button type="button" className="secondary" disabled aria-label="Download label PNG"><UiIcon name="download" size={18}/> Download</button>}
        </div>
        <button type="button" className="copy-btn link" onClick={() => void copy()}><UiIcon name="copy" size={16}/> Copy tracking number</button>
        {copyStatus && <span className="copy-status" aria-live="polite">{copyStatus}</span>}
        <button type="button" className="primary" onClick={onScan}>Scan / move parcel <UiIcon name="arrow" size={18}/></button>
      </div>
    </div>
  </section>;
}

function Field({name, title, required, error, wide, children}: {
  name: keyof Registration; title: string; required?: boolean; error?: string; wide?: boolean; children: ReactNode
}) {
  return <div className={"field " + (wide ? "wide" : "")}>
    <label htmlFor={"registration-"+name}>{title}{required && <span aria-hidden="true"> *</span>}</label>
    {children}
    {error && <span className="field-error" id={"error-"+name}>{error}</span>}
  </div>;
}

export function App({gateway,onSignOut,accountRole}: {gateway: ParcelGateway;onSignOut?:()=>void;accountRole?:string}) {
  const [tab, setTab] = useState<Tab>("register");
  const [registration, setRegistration] = useState<Registration>(empty);
  const [registrationStep, setRegistrationStep] = useState<1|2>(1);
  const [fieldErrors, setFieldErrors] = useState<RegistrationErrors>({});
  const [parcel, setParcel] = useState<Parcel | null>(null);
  const [lastRegistered, setLastRegistered] = useState<Parcel | null>(null);
  const [label, setLabel] = useState<Parcel | null>(null);
  const [query, setQuery] = useState("");
  const [branch, setBranch] = useState<Branch>("Kingston");
  const [receiver, setReceiver] = useState("");
  const [draft, setDraft] = useState<SignatureDraft>(emptySignature);
  const [drawing, setDrawing] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackValue>(null);
  const [busy, setBusy] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{id: string} | null>(null);
  const scanner = useRef<ScannerHandle>(null);
  const lock = useRef(false);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const afterDiscard = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(focusRequest.id);
      if (el) {
        el.focus({preventScroll: true});
        el.scrollIntoView({block: ["register-heading","scan-heading","delivery-page-heading","label-heading","registration-step-heading"].includes(focusRequest.id) ? "start" : "nearest", behavior: "instant"});
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  const focus = (id: string) => setFocusRequest({id});
  const clearFeedback = () => setFeedback(null);
  const good = (area: Area, text: string) => setFeedback({area, type: "good", text});
  const fail = (area: Area, text: string) => setFeedback({area, type: "error", text});
  const clearSelection = () => {
    setParcel(null); setReceiver(""); setDraft(emptySignature); setDrawing(false);
  };
  const selectParcel = (p: Parcel) => {
    setParcel(p); setQuery(p.trackingNumber);
    const next = nextStatus(p);
    setBranch(next === "At destination branch" || next === "Out for delivery" ? p.destination : p.history.at(-1)!.location);
    setReceiver(""); setDraft(emptySignature); setDrawing(false);
  };
  const hasDeliveryDraft = !!parcel && currentStatus(parcel) === "Out for delivery" && (receiver.trim() !== "" || draft.strokes.length > 0 || drawing);
  function protectDraft(action: () => void) {
    if (lock.current) return;
    if (!hasDeliveryDraft) { action(); return; }
    afterDiscard.current = action;
    if (discardDialog.current && !discardDialog.current.open) discardDialog.current.showModal();
  }
  function keepDraft() {
    afterDiscard.current = null;
    discardDialog.current?.close();
  }
  function discardDraft() {
    const action = afterDiscard.current;
    afterDiscard.current = null;
    discardDialog.current?.close();
    setReceiver(""); setDraft(emptySignature); setDrawing(false);
    action?.();
  }
  const chooseTab = (t: Tab, focusHeading = true) => {
    if (lock.current) return;
    scanner.current?.stop(); setTab(t); setLabel(null); clearFeedback(); setDrawing(false);
    if (focusHeading) focus(t === "delivery" ? "delivery-page-heading" : t === "scan" ? "scan-heading" : "register-heading");
  };
  function changeField<K extends keyof Registration>(key: K, value: Registration[K]) {
    setRegistration(r => ({...r, [key]: value}));
    setFieldErrors(errors => ({...errors, [key]: undefined}));
    if (feedback?.area === "register") clearFeedback();
  }
  function changeQuery(value: string) {
    scanner.current?.stop();
    const changesParcel = parcel && value.trim().toUpperCase() !== parcel.trackingNumber;
    const update = () => {
      setQuery(value); clearFeedback();
      if (changesParcel) clearSelection();
    };
    if (changesParcel) protectDraft(update);
    else update();
  }
  async function process(area: Area, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); clearFeedback();
    try { await fn(); }
    catch (err) { fail(area, errorMessage(err)); focus(area + "-feedback"); }
    finally { lock.current = false; setBusy(false); }
  }
  async function register(e: FormEvent) {
    e.preventDefault();
    const errors = registrationErrors(registration);
    const contactFields: (keyof Registration)[] = ["sender","recipient","recipientPhone"];
    if (registrationStep === 1) {
      const contactErrors: RegistrationErrors = {};
      for (const field of contactFields) if (errors[field]) contactErrors[field] = errors[field];
      setFieldErrors(contactErrors);
      const first = Object.keys(contactErrors)[0];
      if (first) {focus("registration-" + first); return;}
      setRegistrationStep(2); focus("registration-step-heading"); return;
    }
    setFieldErrors(errors);
    const first = Object.keys(errors)[0] as keyof Registration | undefined;
    if (first) {
      setRegistrationStep(contactFields.includes(first) ? 1 : 2);
      focus("registration-" + first); return;
    }
    protectDraft(() => void process("register", async () => {
      const p = await gateway.register(registration);
      selectParcel(p); setLastRegistered(p); setLabel(p); setRegistration(empty); setRegistrationStep(1);
      good("label", "Parcel registered. Your QR label is ready."); focus("label-heading");
    }));
  }
  async function lookup(raw: string, destinationTab: Tab = tab) {
    scanner.current?.stop();
    protectDraft(() => void process("lookup", async () => {
      clearSelection();
      setQuery(raw.trim());
      const number = normalizeTracking(raw);
      setQuery(number);
      const found = await gateway.find(number);
      if (!found) throw new Error("Parcel not found. Check the number or scan another label.");
      selectParcel(found);
      good("lookup", "Parcel found.");
      focus(destinationTab === "delivery" ? "delivery-page-heading" : "movement-heading");
    }));
  }
  async function record() {
    if (!parcel) return;
    const status = nextStatus(parcel);
    if (!status || status === "Delivered") return;
    await process("movement", async () => {
      const updated = await gateway.recordMovement(parcel.trackingNumber, status, branch);
      selectParcel(updated); good("movement", "Movement recorded.");
      focus("movement-feedback");
    });
  }
  async function deliver(e: FormEvent) {
    e.preventDefault();
    if (!parcel || !draft.png || drawing || !receiver.trim() || currentStatus(parcel) !== "Out for delivery") return;
    const png = draft.png;
    await process("delivery", async () => {
      const p = await gateway.confirmDelivery(parcel.trackingNumber, receiver, png);
      selectParcel(p); good("delivery", "Delivery confirmed. Signature captured.");
      focus("delivery-feedback");
    });
  }
  function showLabel(p: Parcel) {
    scanner.current?.stop(); clearFeedback(); setDrawing(false);
    setLabel(p); focus("label-heading");
  }
  function useLabel() {
    if (!label) return;
    const p = label;
    chooseTab("scan", false);
    void lookup(p.trackingNumber, "scan");
  }
  function resetLookup() {
    scanner.current?.stop();
    protectDraft(() => {setQuery(""); clearSelection(); clearFeedback(); focus("tracking-search");});
  }
  const feedbackBlock = (area: Area) => <div className="feedback-slot" id={area+"-feedback"} tabIndex={-1}><Feedback value={feedback} area={area}/></div>;
  const fieldProps = (name: keyof Registration) => ({
    id: "registration-"+name, disabled: busy, "aria-invalid": !!fieldErrors[name],
    "aria-describedby": fieldErrors[name] ? "error-"+name : undefined
  });
  const lookupForm = <form className="lookup" onSubmit={e => {e.preventDefault(); void lookup(query);}}>
    <label htmlFor="tracking-search">Tracking number</label>
    <div className="input-row">
      <div className="tracking-input">
        <input id="tracking-search" value={query} onChange={e => changeQuery(e.target.value)}
          placeholder="Tracking number" autoCapitalize="characters" autoComplete="off" spellCheck={false}
          maxLength={64} required disabled={busy}/>
        <button type="button" className="scan-trigger" title="Scan QR code" aria-label="Scan QR code" onClick={() => scanner.current?.open()} disabled={busy}><ScanIcon/></button>
      </div>
      <button className="primary" disabled={busy}>{busy ? "Please wait…" : "Find parcel"}</button>
    </div>
  </form>;
  const pending = parcel ? nextStatus(parcel) : undefined;
  const destinationOnly = pending === "At destination branch" || pending === "Out for delivery";

  const pageTitle = tab === "register" ? "Register parcel" : tab === "scan" ? "Scan & move" : "Proof of delivery";
  const pageHeadingId = tab === "register" ? "register-heading" : tab === "scan" ? "scan-heading" : "delivery-page-heading";
  const appNav = <nav className="tabs" aria-label="Parcel workstream">
      {([
        ["register", "Register parcel", "Register"],
        ["scan", "Scan & move", "Scan & move"],
        ["delivery", "Proof of delivery", "Delivery"]
      ] as const).map(([key, accessibleTitle, shortTitle]) =>
        <button key={key} type="button" className={tab === key ? "selected" : ""} aria-current={tab === key ? "page" : undefined}
          aria-label={accessibleTitle} onClick={() => chooseTab(key)} disabled={busy}>
          <span className="nav-icon"><UiIcon name={key}/></span><span>{shortTitle}</span>
        </button>)}
    </nav>;

  const selectedActions = <div className="selected-actions">
    <button type="button" className="scan-trigger selected-scan" title="Scan QR code" aria-label="Scan QR code" onClick={() => scanner.current?.open()} disabled={busy}><ScanIcon/></button>
    <button type="button" className="link" onClick={resetLookup} disabled={busy}>Find another</button>
  </div>;

  return <div className="app">
    <header className="header">
      <div className="header-inner">
        <div className="brand"><span className="brand-mark"><UiIcon name="package" size={23}/></span><span>ParcelIQ<small>Swiftline Couriers</small></span></div>
        {appNav}
        <div className="account-actions"><span className="header-context">{accountRole==="operator"?"Operator access":"Parcel operations"}</span>{onSignOut&&<button className="link sign-out" type="button" disabled={busy} onClick={()=>protectDraft(onSignOut)}>Sign out</button>}</div>
      </div>
    </header>
    <main className={"workspace " + (label ? "label-workspace" : "tab-"+tab+(parcel?" selected-workspace":""))}>
      {!label && <div className="page-heading">
        <div><h1 id={pageHeadingId} tabIndex={-1}>{pageTitle}</h1><p>{tab === "register" ? "Create a parcel and its QR label." : tab === "scan" ? "Find a parcel and update its movement." : "Capture a signature and confirm delivery."}</p></div>
        {tab === "delivery" && parcel && !parcel.proof && <button className="link delivery-back" type="button" onClick={resetLookup} disabled={busy} aria-label="Back to delivery search"><UiIcon name="back" size={18}/> Back</button>}
        {tab === "register" && lastRegistered && <button className="link last-label" type="button" onClick={() => showLabel(lastRegistered)} disabled={busy}>Last label</button>}
      </div>}

      {label ? <Label key={label.trackingNumber} parcel={label} feedback={feedback} onClose={() => {setLabel(null); clearFeedback(); focus(pageHeadingId);}} onScan={useLabel}/> : <>
        {tab === "register" && <section className="card registration-card" aria-labelledby="registration-step-heading">
          <div className="step-progress" aria-label={"Step " + registrationStep + " of 2"}>
            <div><span>Step {registrationStep} of 2</span></div>
            <div className="step-bars" aria-hidden="true"><i className="complete"/><i className={registrationStep === 2 ? "complete" : ""}/></div>
          </div>
          <div className="card-heading"><div><h2 id="registration-step-heading" tabIndex={-1}>{registrationStep === 1 ? "Contact details" : "Shipment details"}</h2><p>{registrationStep === 1 ? "Who is sending and receiving the parcel?" : "Where is it going, and what’s inside?"}</p></div></div>
          <form onSubmit={register} className="form" noValidate aria-busy={busy}>
            {registrationStep === 1 ? <div className="form-section"><div className="form-grid">
              <Field name="sender" title="Sender name" required error={fieldErrors.sender}>
                <input {...fieldProps("sender")} required maxLength={100} value={registration.sender} onChange={e => changeField("sender", e.target.value)} placeholder="Sender or business" autoComplete="off"/>
              </Field>
              <Field name="recipient" title="Recipient name" required error={fieldErrors.recipient}>
                <input {...fieldProps("recipient")} required maxLength={100} value={registration.recipient} onChange={e => changeField("recipient", e.target.value)} placeholder="Full name" autoComplete="off"/>
              </Field>
              <Field name="recipientPhone" title="Recipient phone" required error={fieldErrors.recipientPhone}>
                <input {...fieldProps("recipientPhone")} type="tel" required maxLength={25} value={registration.recipientPhone} onChange={e => changeField("recipientPhone", e.target.value)} placeholder="Phone number" autoComplete="off"/>
              </Field>
            </div></div> :
            <div className="form-section"><div className="form-grid">
              <Field name="origin" title="Origin branch" required error={fieldErrors.origin}>
                <select {...fieldProps("origin")} value={registration.origin} onChange={e => changeField("origin", e.target.value as Branch)}>{branches.map(b => <option key={b}>{b}</option>)}</select>
              </Field>
              <Field name="destination" title="Destination branch" required error={fieldErrors.destination}>
                <select {...fieldProps("destination")} value={registration.destination} onChange={e => changeField("destination", e.target.value as Branch)}>{branches.map(b => <option key={b}>{b}</option>)}</select>
              </Field>
              <Field name="description" title="Parcel description" required wide error={fieldErrors.description}>
                <textarea {...fieldProps("description")} required maxLength={250} rows={2} value={registration.description} onChange={e => changeField("description", e.target.value)} placeholder="Describe the parcel"/>
              </Field>
              <Field name="weight" title="Weight (kg)" error={fieldErrors.weight}>
                <input {...fieldProps("weight")} type="text" inputMode="decimal" maxLength={12} value={registration.weight} onChange={e => changeField("weight", e.target.value)} placeholder="Optional"/>
              </Field>
            </div></div>}
            {feedbackBlock("register")}
            <div className="submit-row">
              {registrationStep === 2 && <button type="button" className="secondary back-btn" disabled={busy} onClick={() => {setRegistrationStep(1);clearFeedback();focus("registration-step-heading");}}><UiIcon name="back" size={18}/> Back</button>}
              <button type="submit" className="primary" disabled={busy}>{registrationStep === 1 ? "Continue" : busy ? "Registering…" : "Register & generate QR"}<UiIcon name="arrow" size={18}/></button>
            </div>
          </form>
        </section>}

        {tab === "scan" && <div className={"two-columns scan-layout" + (parcel ? " has-parcel" : "")}>
          <section className="card find-card" aria-labelledby="find-scan-heading">
            <div className="card-heading"><div><h2 id="find-scan-heading">Find a parcel</h2><p>Enter the number or tap the QR icon.</p></div></div>
            {lookupForm}{!parcel && feedbackBlock("lookup")}
          </section>
          {parcel && <section className="card action-card" aria-labelledby="movement-heading">
            <div className="card-heading">
              <div><h2 id="movement-heading" tabIndex={-1}>Record movement</h2></div>
              {selectedActions}
            </div>
            <>
              <ParcelSummary parcel={parcel} onLabel={() => showLabel(parcel)} showHistory/>
              <div className="sr-only">{feedbackBlock("lookup")}</div>{feedbackBlock("movement")}
              {pending === "Delivered" ? <div className="action-box">
                <h3>Ready for delivery</h3><p>Capture the recipient’s signature to mark this parcel as delivered.</p>
                <button type="button" className="primary" onClick={() => chooseTab("delivery", true)}>Capture signature</button>
              </div> : pending ? <div className="action-box">
                <h3>Next movement</h3><div className="next-movement">{pending}</div>
                <label htmlFor="recording-branch">Recording branch</label>
                <select id="recording-branch" value={branch} disabled={busy || destinationOnly}
                  onChange={e => setBranch(e.target.value as Branch)}>
                  {(destinationOnly ? [parcel.destination] : branches).map(b => <option key={b}>{b}</option>)}
                </select>
                {destinationOnly && <p className="field-hint">This step is recorded at the destination branch.</p>}
                <button type="button" className="primary" disabled={busy} onClick={() => void record()}>{busy ? "Recording…" : "Confirm movement"}</button>
              </div> : <div className={"feedback "+(currentStatus(parcel)==="Delivered"?"good":"error")}>{currentStatus(parcel)==="Delivered"?"Parcel has been delivered.":"No normal movement is available for this parcel’s current status."}</div>}
            </>
          </section>}
        </div>}

        {tab === "delivery" && <div className={"two-columns delivery-layout" + (parcel ? " has-parcel" : "")}>
          {!parcel && <section className="card find-card" aria-labelledby="locate-heading">
            <div className="card-heading"><div><h2 id="locate-heading">Find a parcel</h2><p>Enter the number or tap the QR icon.</p></div></div>
            {lookupForm}{feedbackBlock("lookup")}
          </section>}
          {parcel && <section className="card action-card delivery-action-card" aria-labelledby="delivery-page-heading">
            <DeliveryParcelSummary parcel={parcel}/>
            <div className="sr-only">{feedbackBlock("lookup")}</div>
            {feedbackBlock("delivery")}
            {parcel.proof ? <div className="receipt">
                <div className="receipt-confirmation"><span aria-hidden="true">✓</span><strong>Delivery confirmed</strong></div>
                <dl className="receipt-details"><div><dt>Received by</dt><dd>{parcel.proof.receivedBy}</dd></div><div><dt>Received at</dt><dd>{jamaicaTime(parcel.proof.receivedAt)}</dd></div></dl>
                <img className="saved-signature" src={parcel.proof.signaturePng} alt="Captured delivery signature"/>
                <button type="button" className="primary" onClick={resetLookup} disabled={busy}>Done</button>
              </div>
              : currentStatus(parcel) !== "Out for delivery" ? <div className="empty-state">
                <strong>Not ready for delivery</strong><p>Record parcel movements until the status is Out for delivery.</p>
                <button type="button" className="secondary" onClick={() => chooseTab("scan", true)}>Go to Scan & move</button>
              </div>
              : <form className="form delivery-form" onSubmit={deliver} aria-busy={busy}>
                <label htmlFor="received-by">Received by <span aria-hidden="true">*</span></label>
                <input id="received-by" required maxLength={100} value={receiver} onChange={e => setReceiver(e.target.value)} placeholder="Recipient's full name" disabled={busy} autoComplete="off"/>
                <div className="signature-label">Recipient signature <span aria-hidden="true">*</span></div>
                <SignaturePad key={parcel.trackingNumber} value={draft} disabled={busy} onChange={setDraft} onDrawingChange={setDrawing}/>
                <button type="submit" className="primary" disabled={busy || drawing || !draft.png || !receiver.trim()}>{busy ? "Confirming…" : "Confirm delivery"}</button>
              </form>}
          </section>}
        </div>}
      </>}
      {(tab === "scan" || (tab === "delivery" && !parcel)) && !label && <Scanner ref={scanner} disabled={busy}
        onStart={clearFeedback} onResult={v => void lookup(v, tab)} onManual={() => {if (parcel) resetLookup(); else focus("tracking-search");}}/>}
      <dialog ref={discardDialog} className="discard-dialog" aria-labelledby="discard-title" onCancel={() => {afterDiscard.current = null;}}>
        <div className="discard-content">
          <h2 id="discard-title">Discard delivery draft?</h2>
          <p>The recipient name and signature you entered have not been saved. Keep signing, or discard them before selecting another parcel.</p>
          <div className="discard-actions">
            <button type="button" className="secondary" onClick={keepDraft}>Keep signing</button>
            <button type="button" className="discard-confirm" onClick={discardDraft}>Discard draft</button>
          </div>
        </div>
      </dialog>
    </main>
  </div>;
}
