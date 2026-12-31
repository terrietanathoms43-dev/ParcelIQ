export const branches = ["Kingston", "Mandeville", "Montego Bay"] as const;
export type Branch = typeof branches[number];
export const statuses = ["Registered", "In transit", "At destination branch", "Out for delivery", "Delivered"] as const;
export type Status = typeof statuses[number];
export type OperationalStatus=Status|"Delivery failed"|"Returning"|"Returned"|"Cancelled";
export interface Registration {
  sender: string; recipient: string; recipientPhone: string;
  origin: Branch; destination: Branch; description: string; weight: string;
}
export interface Movement { status: Status; location: Branch; recordedAt: string }
export interface DeliveryProof { receivedBy: string; signaturePng: string; receivedAt: string }
export interface Parcel extends Registration {
  trackingNumber: string; history: Movement[]; proof?: DeliveryProof; operationalStatus?:OperationalStatus;
}
export const currentStatus = (p: Parcel) => p.operationalStatus || p.history[p.history.length-1].status;
export const nextStatus = (p: Parcel): Status | undefined => statuses.includes(currentStatus(p) as Status)? statuses[statuses.indexOf(currentStatus(p) as Status)+1] : undefined;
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
export function jamaicaTime(t:string){return new Intl.DateTimeFormat("en-JM",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Jamaica"}).format(new Date(t))}
