export const branches = ["Kingston", "Mandeville", "Montego Bay"] as const;
export type Branch = typeof branches[number];
export const statuses = ["Registered", "In transit", "At destination branch", "Out for delivery", "Delivered"] as const;
export type Status = typeof statuses[number];
export interface Registration {
  sender: string; recipient: string; recipientPhone: string;
  origin: Branch; destination: Branch; description: string; weight: string;
}
export interface Movement { status: Status; location: Branch; recordedAt: string }
export interface DeliveryProof { receivedBy: string; signaturePng: string; receivedAt: string }
export interface Parcel extends Registration {
  trackingNumber: string; history: Movement[]; proof?: DeliveryProof;
}
export const currentStatus = (p: Parcel) => p.history[p.history.length-1].status;
export const nextStatus = (p: Parcel): Status | undefined => statuses[statuses.indexOf(currentStatus(p))+1];
export function normalizeTracking(raw: string) {
  const value = raw.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(value)) throw new Error("Enter a valid tracking number or scan a ParcelIQ label.");
  return value;
}
export type RegistrationErrors = Partial<Record<keyof Registration, string>>;
export function registrationErrors(r: Registration): RegistrationErrors {
  const errors: RegistrationErrors = {};
  if (!r.sender.trim()) errors.sender = "Enter the sender’s name.";
  else if (r.sender.trim().length > 100) errors.sender = "Use 100 characters or fewer.";
  if (!r.recipient.trim()) errors.recipient = "Enter the recipient’s name.";
  else if (r.recipient.trim().length > 100) errors.recipient = "Use 100 characters or fewer.";
  const phone = r.recipientPhone.trim();
  const digits = phone.replace(/\D/g, "");
  if (!/^[+\d][\d ()-]{6,24}$/.test(phone) || digits.length < 7 || digits.length > 15)
    errors.recipientPhone = "Enter a phone number with 7–15 digits.";
  if (!branches.includes(r.origin)) errors.origin = "Select an origin branch.";
  if (!branches.includes(r.destination)) errors.destination = "Select a destination branch.";
  if (!r.description.trim()) errors.description = "Enter a parcel description.";
  else if (r.description.trim().length > 250) errors.description = "Use 250 characters or fewer.";
  const weight = r.weight.trim();
  if (weight && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(weight) || !Number.isFinite(Number(weight)) || Number(weight) < .01 || Number(weight) > 1000))
    errors.weight = "Enter a weight from 0.01 to 1,000 kg, with up to 2 decimals.";
  return errors;
}
export function validateRegistration(r: Registration): Registration {
  const errors = registrationErrors(r);
  if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
  return {...r, sender:r.sender.trim(), recipient:r.recipient.trim(), recipientPhone:r.recipientPhone.trim(), description:r.description.trim(), weight:r.weight.trim()};
}
export interface ParcelGateway {
  register(input: Registration): Promise<Parcel>;
  find(trackingNumber: string): Promise<Parcel | null>;
  recordMovement(trackingNumber: string, status: Status, location: Branch): Promise<Parcel>;
  confirmDelivery(trackingNumber: string, receivedBy: string, signaturePng: string): Promise<Parcel>;
}
// Isolated, ephemeral demo repository. No real customer data should be entered.
// Replace with authenticated server-backed implementation once Matthew confirms the contract.
export class DemoParcelGateway implements ParcelGateway {
  private parcels = new Map<string, Parcel>();
  private stamp(status: Status, location: Branch): Movement {return {status,location,recordedAt:new Date().toISOString()}}
  constructor(){
    const sample: Parcel = {
      sender:"Demo Sender",recipient:"Demo Recipient",recipientPhone:"000 000 0000",origin:"Kingston",destination:"Montego Bay",description:"Sample parcel / training only",weight:"1.5",trackingNumber:"PIQ-DEMO-001",
      history:[this.stamp("Registered","Kingston"),this.stamp("In transit","Kingston"),this.stamp("At destination branch","Montego Bay"),this.stamp("Out for delivery","Montego Bay")]
    };
    this.parcels.set(sample.trackingNumber,sample);
  }
  async register(input: Registration) {
    const r=validateRegistration(input);
    let trackingNumber:string;
    do { trackingNumber="PIQ-"+Array.from(crypto.getRandomValues(new Uint8Array(6)), n => n.toString(16).padStart(2, "0")).join("").toUpperCase(); } while(this.parcels.has(trackingNumber));
    const p:Parcel={...r,trackingNumber,history:[this.stamp("Registered",r.origin)]};
    this.parcels.set(trackingNumber,p);return structuredClone(p);
  }
  async find(raw:string){const p=this.parcels.get(normalizeTracking(raw));return p?structuredClone(p):null}
  async recordMovement(raw:string,status:Status,location:Branch){
    const p=this.parcels.get(normalizeTracking(raw));if(!p)throw new Error("Parcel not found.");
    if(!branches.includes(location))throw new Error("Choose a valid branch.");
    if(status==="Delivered"||nextStatus(p)!==status)throw new Error("This movement is not allowed from the current status.");
    if((status==="At destination branch"||status==="Out for delivery")&&location!==p.destination)throw new Error("This movement must be recorded at the destination branch.");
    p.history.push(this.stamp(status,location));return structuredClone(p);
  }
  async confirmDelivery(raw:string,receivedBy:string,signaturePng:string){
    const p=this.parcels.get(normalizeTracking(raw));if(!p)throw new Error("Parcel not found.");
    if(currentStatus(p)!=="Out for delivery")throw new Error("Only a parcel out for delivery can be signed for.");
    if(!receivedBy.trim()||receivedBy.trim().length>100)throw new Error("Enter the recipient's name.");
    if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signaturePng)||signaturePng.length>2_000_000)throw new Error("A valid signature is required.");
    const event=this.stamp("Delivered",p.destination);p.history.push(event);p.proof={receivedBy:receivedBy.trim(),signaturePng,receivedAt:event.recordedAt};return structuredClone(p);
  }
}
export function jamaicaTime(t:string){return new Intl.DateTimeFormat("en-JM",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Jamaica"}).format(new Date(t))}
