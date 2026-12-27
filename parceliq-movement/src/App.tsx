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
const sampleNumber = "PIQ-DEMO-001";
const empty: Registration = {sender: "", recipient: "", recipientPhone: "", origin: "Kingston", destination: "Montego Bay", description: "", weight: ""};
const errorMessage = (err: unknown) => err instanceof Error ? err.message : "An unexpected error occurred. Try again.";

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
function ParcelSummary({parcel, onLabel}: {parcel: Parcel; onLabel: () => void}) {
  return <div className="parcel-summary">
    <div className="summary-top">
      <div>
        <span className="eyebrow">Selected parcel</span>
        <strong className="tracking">{parcel.trackingNumber}</strong>
      </div>
      <Status parcel={parcel}/>
    </div>
    <dl className="summary-details">
      <div><dt>Recipient</dt><dd>{parcel.recipient}</dd></div>
      <div><dt>Contents</dt><dd>{parcel.description}</dd></div>
    </dl>
    <div className="route"><span>{parcel.origin}</span><span aria-hidden="true">→</span><span>{parcel.destination}</span></div>
    <button type="button" className="link label-link" onClick={onLabel}>View QR label</button>
  </div>;
}
function History({parcel}: {parcel: Parcel}) {
  return <details className="history" open>
    <summary>Movement history <span>{parcel.history.length} {parcel.history.length === 1 ? "update" : "updates"}</span></summary>
    <ol>{[...parcel.history].reverse().map((item, i) =>
      <li key={item.recordedAt + item.status}>
        <div className={"history-dot " + (i === 0 ? "latest" : "")} aria-hidden="true"/>
        <div><strong>{item.status}</strong><small>{item.location} · {jamaicaTime(item.recordedAt)}</small></div>
      </li>
    )}</ol>
  </details>;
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
      <div><h2 id="label-heading" tabIndex={-1}>Parcel label</h2><p>Attach the label to the parcel and keep the tracking number for lookup.</p></div>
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
        <span className="eyebrow">Label actions</span>
        {failure && <div role="alert" className="feedback error">{failure}<button className="link" type="button" onClick={() => setAttempt(v => v + 1)}>Retry QR label</button></div>}
        <button className="primary" type="button" onClick={() => window.print()} disabled={!qr}>Print label</button>
        {download
          ? <a className="secondary button" href={download} download={parcel.trackingNumber + "-label.png"}>Download label PNG</a>
          : <button type="button" className="secondary" disabled>Download label PNG</button>}
        <button type="button" className="secondary" onClick={() => void copy()}>Copy tracking number</button>
        {copyStatus && <span className="copy-status" aria-live="polite">{copyStatus}</span>}
        <button type="button" className="secondary" onClick={onScan}>Scan / move parcel</button>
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

export function App({gateway}: {gateway: ParcelGateway}) {
  const [tab, setTab] = useState<Tab>("register");
  const [registration, setRegistration] = useState<Registration>(empty);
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

  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(focusRequest.id);
      if (el) {
        el.focus({preventScroll: true});
        el.scrollIntoView({block: "nearest", behavior: "instant"});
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
  const chooseTab = (t: Tab, focusHeading = false) => {
    if (lock.current) return;
    scanner.current?.stop(); setTab(t); setLabel(null); clearFeedback(); setDrawing(false);
    if (focusHeading) focus(t === "delivery" ? "delivery-heading" : t === "scan" ? "scan-heading" : "register-heading");
  };
  function changeField<K extends keyof Registration>(key: K, value: Registration[K]) {
    setRegistration(r => ({...r, [key]: value}));
    setFieldErrors(errors => ({...errors, [key]: undefined}));
    if (feedback?.area === "register") clearFeedback();
  }
  function changeQuery(value: string) {
    scanner.current?.stop();
    setQuery(value); clearFeedback();
    if (parcel && value.trim().toUpperCase() !== parcel.trackingNumber) clearSelection();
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
    setFieldErrors(errors);
    const first = Object.keys(errors)[0];
    if (first) { focus("registration-" + first); return; }
    await process("register", async () => {
      const p = await gateway.register(registration);
      selectParcel(p); setLastRegistered(p); setLabel(p); setRegistration(empty);
      good("label", "Parcel registered. Your QR label is ready."); focus("label-heading");
    });
  }
  async function lookup(raw: string, destinationTab: Tab = tab) {
    scanner.current?.stop();
    await process("lookup", async () => {
      clearSelection();
      setQuery(raw.trim());
      const number = normalizeTracking(raw);
      setQuery(number);
      const found = await gateway.find(number);
      if (!found) throw new Error("Parcel not found. Check the number or scan another label.");
      selectParcel(found);
      good("lookup", "Parcel found.");
      focus(destinationTab === "delivery" ? "delivery-heading" : "movement-heading");
    });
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
  async function showSample() {
    scanner.current?.stop();
    await process("lookup", async () => {
      const p = await gateway.find(sampleNumber);
      if (!p) throw new Error("Sample parcel unavailable.");
      showLabel(p);
    });
  }
  function useLabel() {
    if (!label) return;
    const p = label;
    chooseTab("scan");
    void lookup(p.trackingNumber, "scan");
  }
  function resetLookup() {
    scanner.current?.stop(); setQuery(""); clearSelection(); clearFeedback(); focus("tracking-search");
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
    <div className="sample">
      <button type="button" className="link" onClick={() => void lookup(sampleNumber)} disabled={busy}>Use sample parcel</button>
      <button type="button" className="link" onClick={() => void showSample()} disabled={busy}>Show sample QR</button>
    </div>
  </form>;
  const pending = parcel ? nextStatus(parcel) : undefined;
  const destinationOnly = pending === "At destination branch" || pending === "Out for delivery";

  return <div className="app">
    <header className="header">
      <div className="brand"><span className="brand-mark" aria-hidden="true">PI</span><span>ParcelIQ<small>Swift Flying Couriers</small></span></div>
      <span className="header-caption">Parcel operations</span>
      <span className="demo-indicator">Demo workspace</span>
    </header>
    <main className="workspace">
      <div className="page-heading"><div><h1>Parcel movement</h1><p>Register, scan and confirm parcel deliveries.</p></div></div>
      <nav className="tabs" aria-label="Parcel workstream">
        {([["register", "Register parcel"], ["scan", "Scan & move"], ["delivery", "Proof of delivery"]] as const).map(([key, title]) =>
          <button key={key} type="button" className={tab === key ? "selected" : ""} aria-current={tab === key ? "page" : undefined}
            onClick={() => chooseTab(key)} disabled={busy}>{title}</button>)}
      </nav>
      <div className="notice"><span aria-hidden="true">ⓘ</span><span>Training preview. Use sample details only. Records and signatures reset on reload.</span></div>

      {label ? <Label key={label.trackingNumber} parcel={label} feedback={feedback} onClose={() => {setLabel(null); clearFeedback(); focus(tab === "register" ? "register-heading" : tab === "scan" ? "scan-heading" : "delivery-heading");}} onScan={useLabel}/> : <>
        {tab === "register" && <section className="card registration-card" aria-labelledby="register-heading">
          <div className="card-heading">
            <div><h2 id="register-heading" tabIndex={-1}>Register parcel</h2><p>Create a tracking number and printable QR label.</p></div>
            {lastRegistered && <button className="link last-label" type="button" onClick={() => showLabel(lastRegistered)} disabled={busy}>Last label</button>}
          </div>
          <form onSubmit={register} className="form" noValidate aria-busy={busy}>
            <div className="form-section"><h3>Sender & recipient</h3><div className="form-grid">
              <Field name="sender" title="Sender name" required error={fieldErrors.sender}>
                <input {...fieldProps("sender")} required maxLength={100} value={registration.sender} onChange={e => changeField("sender", e.target.value)} placeholder="Sender or business" autoComplete="off"/>
              </Field>
              <Field name="recipient" title="Recipient name" required error={fieldErrors.recipient}>
                <input {...fieldProps("recipient")} required maxLength={100} value={registration.recipient} onChange={e => changeField("recipient", e.target.value)} placeholder="Full name" autoComplete="off"/>
              </Field>
              <Field name="recipientPhone" title="Recipient phone" required error={fieldErrors.recipientPhone}>
                <input {...fieldProps("recipientPhone")} type="tel" required maxLength={25} value={registration.recipientPhone} onChange={e => changeField("recipientPhone", e.target.value)} placeholder="876 555 0100" autoComplete="off"/>
              </Field>
            </div></div>
            <div className="form-section"><h3>Parcel details</h3><div className="form-grid">
              <Field name="origin" title="Origin branch" required error={fieldErrors.origin}>
                <select {...fieldProps("origin")} value={registration.origin} onChange={e => changeField("origin", e.target.value as Branch)}>{branches.map(b => <option key={b}>{b}</option>)}</select>
              </Field>
              <Field name="destination" title="Destination branch" required error={fieldErrors.destination}>
                <select {...fieldProps("destination")} value={registration.destination} onChange={e => changeField("destination", e.target.value as Branch)}>{branches.map(b => <option key={b}>{b}</option>)}</select>
              </Field>
              <Field name="description" title="Parcel description" required wide error={fieldErrors.description}>
                <textarea {...fieldProps("description")} required maxLength={250} rows={2} value={registration.description} onChange={e => changeField("description", e.target.value)} placeholder="e.g. Document envelope"/>
              </Field>
              <Field name="weight" title="Weight (kg)" error={fieldErrors.weight}>
                <input {...fieldProps("weight")} type="text" inputMode="decimal" maxLength={12} value={registration.weight} onChange={e => changeField("weight", e.target.value)} placeholder="Optional"/>
              </Field>
            </div></div>
            {feedbackBlock("register")}
            <div className="submit-row"><span>Fields marked * are required.</span><button type="submit" className="primary" disabled={busy}>{busy ? "Registering…" : "Register & generate QR"}</button></div>
          </form>
        </section>}

        {tab === "scan" && <div className={"two-columns scan-layout" + (parcel ? " has-parcel" : "")}>
          <section className="card find-card" aria-labelledby="scan-heading">
            <div className="card-heading"><div><h2 id="scan-heading" tabIndex={-1}>Scan parcel</h2><p>Scan a QR label or look up the tracking number.</p></div></div>
            {lookupForm}{feedbackBlock("lookup")}
          </section>
          <section className="card action-card" aria-labelledby="movement-heading">
            <div className="card-heading">
              <div><h2 id="movement-heading" tabIndex={-1}>Record movement</h2><p>Confirm the next step before updating the parcel.</p></div>
              {parcel && <button className="link" type="button" onClick={resetLookup} disabled={busy}>Find another</button>}
            </div>
            {parcel ? <>
              <ParcelSummary parcel={parcel} onLabel={() => showLabel(parcel)}/>
              {feedbackBlock("movement")}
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
              </div> : <div className="feedback good">Parcel has been delivered.</div>}
              <History parcel={parcel}/>
            </> : <div className="empty-state"><strong>No parcel selected</strong><p>Scan a QR code or enter a tracking number to view and update it.</p></div>}
          </section>
        </div>}

        {tab === "delivery" && <div className={"two-columns delivery-layout" + (parcel ? " has-parcel" : "")}>
          <section className="card find-card" aria-labelledby="locate-heading">
            <div className="card-heading"><div><h2 id="locate-heading" tabIndex={-1}>Locate parcel</h2><p>Find a parcel that is out for delivery.</p></div></div>
            {lookupForm}{feedbackBlock("lookup")}
          </section>
          <section className="card action-card" aria-labelledby="delivery-heading">
            <div className="card-heading">
              <div><h2 id="delivery-heading" tabIndex={-1}>Delivery signature</h2><p>Record who received the parcel and capture their signature.</p></div>
              {parcel && <button type="button" className="link" onClick={resetLookup} disabled={busy}>Find another</button>}
            </div>
            {parcel && <ParcelSummary parcel={parcel} onLabel={() => showLabel(parcel)}/>}
            {feedbackBlock("delivery")}
            {!parcel ? <div className="empty-state"><strong>No parcel selected</strong><p>Find a parcel that is out for delivery to record the signature.</p></div>
              : parcel.proof ? <div className="receipt">
                <div className="receipt-confirmation"><span aria-hidden="true">✓</span><strong>Delivery confirmed</strong></div>
                <dl className="receipt-details"><div><dt>Received by</dt><dd>{parcel.proof.receivedBy}</dd></div><div><dt>Received at</dt><dd>{jamaicaTime(parcel.proof.receivedAt)}</dd></div></dl>
                <img className="saved-signature" src={parcel.proof.signaturePng} alt="Captured delivery signature"/>
              </div>
              : currentStatus(parcel) !== "Out for delivery" ? <div className="empty-state">
                <strong>Not ready for delivery</strong><p>Record parcel movements until the status is Out for delivery.</p>
                <button type="button" className="secondary" onClick={() => chooseTab("scan", true)}>Go to Scan & move</button>
              </div>
              : <form className="form delivery-form" onSubmit={deliver} aria-busy={busy}>
                <label htmlFor="received-by">Received by <span aria-hidden="true">*</span></label>
                <input id="received-by" required maxLength={100} value={receiver} onChange={e => setReceiver(e.target.value)} placeholder="Recipient's full name" disabled={busy} autoComplete="off"/>
                <div className="signature-label">Signature <span aria-hidden="true">*</span></div>
                <SignaturePad key={parcel.trackingNumber} value={draft} disabled={busy} onChange={setDraft} onDrawingChange={setDrawing}/>
                <button type="submit" className="primary" disabled={busy || drawing || !draft.png || !receiver.trim()}>{busy ? "Confirming…" : "Confirm delivery"}</button>
              </form>}
            {parcel && <History parcel={parcel}/>}
          </section>
        </div>}
      </>}
      {(tab === "scan" || tab === "delivery") && !label && <Scanner ref={scanner} disabled={busy}
        onStart={clearFeedback} onResult={v => void lookup(v, tab)} onManual={() => focus("tracking-search")}/>}
    </main>
  </div>;
}
