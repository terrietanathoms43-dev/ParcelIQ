import { createHandler } from './parcel-api.mjs';
function namedKey(name:string){try{return JSON.parse(Deno.env.get(name)||'{}').default;}catch{return undefined;}}
const env = {
  SUPABASE_URL:Deno.env.get('SUPABASE_URL'),
  SUPABASE_PUBLISHABLE_KEY:namedKey('SUPABASE_PUBLISHABLE_KEYS'),
  SUPABASE_SECRET_KEY:namedKey('SUPABASE_SECRET_KEYS'),
  SUPABASE_ANON_KEY:Deno.env.get('SUPABASE_ANON_KEY'),
  SUPABASE_SERVICE_ROLE_KEY:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  BREVO_API_KEY:Deno.env.get('BREVO_API_KEY'),
  BREVO_SENDER_EMAIL:Deno.env.get('BREVO_SENDER_EMAIL'),
  BREVO_SENDER_NAME:Deno.env.get('BREVO_SENDER_NAME'),
  PARCEL_API_BASE_URL:Deno.env.get('PARCEL_API_BASE_URL'),
  PUBLIC_APP_URL:Deno.env.get('PUBLIC_APP_URL'),
  CRON_SECRET:Deno.env.get('CRON_SECRET'),
  RATE_LIMIT_SECRET:Deno.env.get('RATE_LIMIT_SECRET')
};
const allowedOrigins = new Set((Deno.env.get('PARCEL_ALLOWED_ORIGINS')||'').split(',').map(x=>x.trim()).filter(Boolean));
const handle=createHandler({env});
Deno.serve(async(req)=>{
  const url=new URL(req.url);
  // Supabase may include /functions/v1 or just the function slug in the request.
  const match=url.pathname.match(/^(?:\/functions\/v1)?\/parcel-api(\/.*)?$/);
  if(!match)return Response.json({code:'NOT_FOUND'},{status:404});
  url.pathname='/api'+(match[1]||'/health');
  const origin=req.headers.get('origin');
  const isPublic=/^\/api\/(?:health|branches|track\/[^/]+)$/.test(url.pathname);
  const allowed=origin&&(isPublic||allowedOrigins.has(origin));
  const cors=allowed?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, idempotency-key, x-client-info','Vary':'Origin'}:{};
  if(req.method==='OPTIONS')return new Response(null,{status:allowed?204:403,headers:cors});
  if(origin&&!allowed)return Response.json({code:'ORIGIN_NOT_ALLOWED'},{status:403});
  const response=await handle(new Request(url,req));
  const headers=new Headers(response.headers);
  for(const [name,value] of Object.entries(cors))headers.set(name,value);
  return new Response(response.body,{status:response.status,headers});
});
