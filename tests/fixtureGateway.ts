import {type ParcelGateway, type Parcel, type Movement, type Status, type Branch, type Registration, branches, currentStatus, nextStatus, normalizeTracking, validateRegistration} from "../src/domain";
// Test-only fixture; never imported by the application build.
export class TestParcelGateway implements ParcelGateway {
  private parcels = new Map<string, Parcel>();
  private stamp(status: Status, location: Branch): Movement {return {status,location,recordedAt:new Date().toISOString()}}
  constructor(){
    const sample: Parcel = {
      sender:"Test Sender",recipient:"Test Recipient",recipientPhone:"000 000 0000",origin:"Kingston",destination:"Montego Bay",description:"Test fixture",weight:"1.5",trackingNumber:"PIQ-TEST-001",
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
