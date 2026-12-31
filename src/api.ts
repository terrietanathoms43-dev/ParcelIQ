import {type Branch, type Parcel, type ParcelGateway, type Registration, type Status, branches, normalizeTracking, statuses, validateRegistration} from "./domain";

/**
 * Proposed transport contract for the team's backend. The gateway is injectable so
 * Matthew may replace these routes without changing the staff workflow UI.
 * Production uses the server's authenticated staff session; no local parcel database.
 */
const invalidResponse = () => new Error("The parcel service returned an unexpected response. Contact your administrator.");
function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
function isBranch(value: unknown): value is Branch {
  return typeof value === "string" && (branches as readonly string[]).includes(value);
}
function parseParcel(value: unknown, expectedNumber?: string): Parcel {
  if (!value || typeof value !== "object") throw invalidResponse();
  const p = value as Record<string,unknown>;
  for (const field of ["sender","recipient","recipientPhone","description","weight","trackingNumber"])
    if (typeof p[field] !== "string") throw invalidResponse();
  if (typeof p.trackingNumber !== "string" || !/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(p.trackingNumber)
    || (expectedNumber && p.trackingNumber !== expectedNumber) || !isBranch(p.origin) || !isBranch(p.destination)
    || !Array.isArray(p.history) || !p.history.length) throw invalidResponse();
  for (const item of p.history) {
    if (!item || typeof item !== "object" || !statuses.includes(item.status) || !isBranch(item.location) || !isDate(item.recordedAt)) throw invalidResponse();
  }
  if (p.proof != null) {
    if (typeof p.proof !== "object") throw invalidResponse();
    const proof = p.proof as Record<string, unknown>;
    if (typeof proof.receivedBy !== "string" || !isDate(proof.receivedAt) || typeof proof.signaturePng !== "string" ||
      !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(proof.signaturePng) || proof.signaturePng.length>2_000_000) throw invalidResponse();
  }
  return p as unknown as Parcel;
}

export class HttpParcelGateway implements ParcelGateway {
  private unresolved?: {path:string; body:string; key:string};
  constructor(private readonly base = "/api",private readonly token:()=>Promise<string> = async()=>{throw new Error("Please sign in.");}) {}
  private url(path: string) {
    const base = new URL(this.base.replace(/\/$/, "") + "/", location.origin);
    if (base.protocol !== "https:" && !(base.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(base.hostname))) {
      throw new Error("A secure parcel service connection is required.");
    }
    return new URL(path.replace(/^\//,""),base).toString();
  }

  private async request(path: string, payload?: unknown, allowMissing = false): Promise<unknown> {
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    if (body !== undefined && (this.unresolved?.path !== path || this.unresolved.body !== body)) {
      this.unresolved = {path,body,key:crypto.randomUUID()};
    }
    const headers = new Headers({Accept:"application/json",Authorization:"Bearer "+await this.token()});
    if (body !== undefined) {
      headers.set("Content-Type","application/json");
      headers.set("Idempotency-Key",this.unresolved!.key);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(()=>controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(this.url(path),{method:body===undefined?"GET":"POST",headers,body,credentials:"omit",cache:"no-store",signal:controller.signal});
    } catch {
      throw new Error(body===undefined ? "Cannot connect to the parcel service. Check your connection and try again." : "Could not confirm the request. Check your connection and retry safely once the service is available.");
    } finally {window.clearTimeout(timer);}
    if (response.status === 401) { if(body!==undefined)this.unresolved=undefined; throw new Error("Please sign in to your staff account and try again."); }
    if (response.status === 403) { if(body!==undefined)this.unresolved=undefined; throw new Error("You do not have permission to perform this action."); }
    const jsonResponse = response.headers.get("content-type")?.includes("application/json");
    if (!jsonResponse) throw new Error("The parcel service is unavailable. Please contact your administrator.");
    let result: unknown;
    try {result=await response.json();} catch {throw invalidResponse();}
    if (!response.ok) {
      const code = typeof result==="object" && result!==null && "code" in result ? (result as {code:unknown}).code : undefined;
      if (response.status<500 && body!==undefined) this.unresolved=undefined;
      if (allowMissing && response.status===404 && code==="PARCEL_NOT_FOUND") return null;
      if (response.status===409) throw new Error("The parcel has changed. Find it again before recording another update.");
      if (response.status===400 || response.status===422) throw new Error("The parcel service rejected these details. Check them and try again.");
      throw new Error("The parcel service could not complete your request. Please try again later.");
    }
    return result;
  }
  async register(input: Registration) {
    const parcel=parseParcel(await this.request("parcels",validateRegistration(input))); this.unresolved=undefined; return parcel;
  }
  async find(raw: string) {
    const number=normalizeTracking(raw);
    const value=await this.request("parcels/"+encodeURIComponent(number),undefined,true);
    return value===null ? null : parseParcel(value,number);
  }
  async recordMovement(raw: string,status:Status,location:Branch) {
    const number=normalizeTracking(raw);
    const parcel=parseParcel(await this.request("parcels/"+encodeURIComponent(number)+"/movements",{status,location}),number); this.unresolved=undefined; return parcel;
  }
  async confirmDelivery(raw:string,receivedBy:string,signaturePng:string) {
    const number=normalizeTracking(raw);
    const parcel=parseParcel(await this.request("parcels/"+encodeURIComponent(number)+"/delivery",{receivedBy:receivedBy.trim(),signaturePng}),number); this.unresolved=undefined; return parcel;
  }
}
