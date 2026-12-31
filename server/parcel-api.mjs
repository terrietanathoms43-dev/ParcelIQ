import { randomUUID } from 'node:crypto';
const BRANCHES = new Set(['Kingston','Mandeville','Montego Bay']);
const TRACKING = /^PQ-[A-F0-9]{24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 2_010_000;
class HttpError extends Error {
  constructor(status, code) { super(code); this.status=status; this.code=code; }
}
const fail=(status,code)=>{throw new HttpError(status,code)};
const invalid=()=>fail(422,'INVALID_DETAILS');
const field=(body,key,max,min=1)=>{
  if(typeof body[key]!=='string') invalid();
  const value=body[key].trim();
  if(value.length<min||value.length>max||/[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value;
};
const branch=(body,key)=>{const value=field(body,key,50); if(!BRANCHES.has(value)) invalid(); return value;};
function registration(body){
  const recipientPhone=field(body,'recipientPhone',25);
  const digits=recipientPhone.replace(/\D/g,'');
  if(!/^[+\d][\d ()-]{6,24}$/.test(recipientPhone)||digits.length<7||digits.length>15) invalid();
  const weight=field(body,'weight',10,0);
  if(weight&&(!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(weight)||Number(weight)<.01||Number(weight)>1000)) invalid();
  return {sender:field(body,'sender',100),recipient:field(body,'recipient',100),recipientPhone,
    origin:branch(body,'origin'),destination:branch(body,'destination'),description:field(body,'description',250),weight};
}
function delivery(body){
  const receivedBy=field(body,'receivedBy',100);
  const signaturePng=field(body,'signaturePng',2_000_000);
  if(!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(signaturePng)) invalid();
  const encoded=signaturePng.slice(22);
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||bytes.length<45||
     !bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||
     bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR'||
     !bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex'))) invalid();
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(!w||!h||w>4096||h>4096||w*h>8_000_000) invalid();
  // Require a structurally complete PNG including at least one IDAT. No SVG/HTML.
  let at=8, idat=false, ended=false;
  while(at+12<=bytes.length){
    const length=bytes.readUInt32BE(at),next=at+length+12;
    if(next>bytes.length) invalid();
    const type=bytes.toString('ascii',at+4,at+8);
    if(type==='IDAT') idat=true;
    if(type==='IEND'){if(length!==0||next!==bytes.length) invalid(); ended=true; break;}
    at=next;
  }
  if(!idat||!ended) invalid();
  return {receivedBy,signaturePng};
}
async function bodyOf(request) {
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')) fail(415,'JSON_REQUIRED');
  if(Number(request.headers.get('content-length'))>MAX_BODY) fail(413,'REQUEST_TOO_LARGE');
  if(!request.body) fail(400,'INVALID_JSON');
  const reader=request.body.getReader(); const chunks=[]; let length=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;if(length>MAX_BODY){await reader.cancel();fail(413,'REQUEST_TOO_LARGE');}chunks.push(Buffer.from(value));}
  }finally{reader.releaseLock();}
  let body;try{body=JSON.parse(Buffer.concat(chunks,length).toString('utf8'));}catch{fail(400,'INVALID_JSON');}
  if(!body||typeof body!=='object'||Array.isArray(body)) fail(400,'INVALID_JSON');
  return body;
}
function response(status,data,id,headers={}){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Request-Id':id,...headers}});
}
const tracking=raw=>{
  if(!raw||!TRACKING.test(raw.toUpperCase())) fail(404,'PARCEL_NOT_FOUND');return raw.toUpperCase();
};
function dbError(error){
  if(error.code==='42501') fail(403,'STAFF_REQUIRED');
  if(error.code==='23505') fail(409,'PARCEL_CONFLICT');
  if(typeof error.code==='string'&&(error.code.startsWith('22')||error.code.startsWith('23'))) invalid();
  fail(503,'SERVICE_UNAVAILABLE');
}
export function createHandler({env=process.env,fetcher=globalThis.fetch,logger=console}={}){
  function config(){
    const url=env.SUPABASE_URL?.replace(/\/+$/,'');
    const anon=env.SUPABASE_ANON_KEY;
    const service=env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!anon||!service||!url.startsWith('https://')) fail(503,'SERVICE_UNAVAILABLE');
    return {url,anon,service};
  }
  async function call(url,options){
    try{return await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(10_000)});}
    catch{fail(503,'SERVICE_UNAVAILABLE');}
  }
  async function actor(request){
    const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    if(!token||token.length>8192) fail(401,'SIGN_IN_REQUIRED');
    const {url,anon}=config();
    const auth=await call(url+'/auth/v1/user',{headers:{apikey:anon,Authorization:'Bearer '+token}});
    if(auth.status===401||auth.status===403||auth.status===400) fail(401,'SIGN_IN_REQUIRED');
    if(!auth.ok) fail(503,'SERVICE_UNAVAILABLE');
    const user=await auth.json();
    if(!UUID.test(user.id||'')||user.is_anonymous===true||!user.email_confirmed_at) fail(401,'SIGN_IN_REQUIRED');
    return user.id;
  }
  async function rpc(name,payload){
    const {url,service}=config();
    const result=await call(url+'/rest/v1/rpc/'+name,{method:'POST',
      headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify(payload)});
    let data;try{data=await result.json();}catch{fail(503,'SERVICE_UNAVAILABLE');}
    if(!result.ok) dbError(data||{});
    return data;
  }
  return async function handle(request){
    const id=randomUUID();
    try{
      const url=new URL(request.url);
      // Vercel rewrites may preserve the original pathname or supply a route parameter.
      const path=url.pathname==='/api/index'&&url.searchParams.has('__route')?'/api/'+url.searchParams.get('__route'):url.pathname;
      const parts=path.replace(/\/$/,'').split('/').slice(1);
      if(parts[0]!=='api') fail(404,'NOT_FOUND');
      const [,resource,raw,sub,...extra]=parts;
      const method=request.method;
      if(extra.length) fail(404,'NOT_FOUND');
      if(resource==='health'&&!raw&&method==='GET') return response(200,{status:'ok'},id);
      if(resource==='track'&&raw&&!sub&&method==='GET'){
        const data=await rpc('parcel_public_tracking',{p_tracking:tracking(raw)});
        if(data===null) fail(404,'PARCEL_NOT_FOUND');
        return response(200,data,id);
      }
      let action, number=null;
      if(resource==='staff'&&raw==='session'&&!sub&&method==='GET') action='session';
      else if(resource==='parcels'&&!raw&&method==='POST') action='register';
      else if(resource==='parcels'&&!raw&&method==='GET') action='list';
      else if(resource==='parcels'&&raw&&!sub&&method==='GET'){action='find';number=tracking(raw);}
      else if(resource==='parcels'&&raw&&sub==='movements'&&method==='POST'){action='movement';number=tracking(raw);}
      else if(resource==='parcels'&&raw&&sub==='delivery'&&method==='POST'){action='delivery';number=tracking(raw);}
      else fail(404,'NOT_FOUND');
      // No cookie authentication: explicit bearer tokens avoid ambient-cookie CSRF.
      const user=await actor(request);
      let key=null,payload={};
      if(method==='POST'){
        key=request.headers.get('idempotency-key');
        if(!key||!UUID.test(key)) fail(400,'IDEMPOTENCY_KEY_REQUIRED');
        const body=await bodyOf(request);
        if(action==='register') payload=registration(body);
        else if(action==='delivery') payload=delivery(body);
        else {
          const status=field(body,'status',50);
          if(!['In transit','At destination branch','Out for delivery'].includes(status)) invalid();
          payload={status,location:branch(body,'location')};
        }
      }
      const data=await rpc('parcel_staff_action',{p_actor:user,p_action:action,p_tracking:number,p_key:key,p_payload:payload});
      if(data===null) fail(404,'PARCEL_NOT_FOUND');
      return response(action==='register'?201:200,data,id);
    }catch(error){
      if(error instanceof HttpError) return response(error.status,{code:error.code},id);
      logger.error('parcel_api_failure',{requestId:id,errorType:error?.name||'Unknown'});
      return response(503,{code:'SERVICE_UNAVAILABLE'},id);
    }
  };
}
