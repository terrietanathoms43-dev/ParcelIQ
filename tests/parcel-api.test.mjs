import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../server/parcel-api.mjs';
const actor='12345678-1234-4123-8123-123456789abc';
const key='87654321-1234-4123-8123-123456789abc';
const number='PQ-1234567890ABCDEF12345678';
const env={SUPABASE_URL:'https://test.invalid',SUPABASE_ANON_KEY:'anon-test',SUPABASE_SERVICE_ROLE_KEY:'service-test'};
const registration={sender:'Test sender',recipient:'Test recipient',recipientPhone:'8765550100',origin:'Kingston',destination:'Montego Bay',description:'Test parcel',weight:'1.50'};
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=';
const req=(path,{method='GET',payload,token='test-token',idempotency=key}={})=>new Request('https://app.invalid'+path,{
  method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(idempotency?{'Idempotency-Key':idempotency}:{}),...(payload!==undefined?{'Content-Type':'application/json'}:{})},
  ...(payload!==undefined?{body:JSON.stringify(payload)}:{})
});
function setup(rpcResult={trackingNumber:number},{authStatus=200,rpcStatus=200}={}){
  const calls=[];
  const handle=createHandler({env,rateLimiter:async()=>true,operatorEnrollment:async()=>{},fetcher:async(url,options)=>{
    calls.push({url,options});
    if(url.endsWith('/auth/v1/user'))return Response.json({id:actor,email_confirmed_at:'2026-12-30'}, {status:authStatus});
    return Response.json(rpcResult,{status:rpcStatus});
  }});
  return {handle,calls};
}
test('health is available without a database call',async()=>{const {handle,calls}=setup();assert.equal((await handle(req('/api/health',{token:null}))).status,200);assert.equal(calls.length,0);});
test('staff endpoint rejects missing bearer',async()=>{const {handle,calls}=setup();assert.equal((await handle(req('/api/staff/session',{token:null}))).status,401);assert.equal(calls.length,0);});
test('invalid auth does not reach database',async()=>{const {handle,calls}=setup({}, {authStatus:401});assert.equal((await handle(req('/api/parcels'))).status,401);assert.equal(calls.length,1);});
test('registration validates and forwards only authorized actor and fields',async()=>{const {handle,calls}=setup();const res=await handle(req('/api/parcels',{method:'POST',payload:{...registration,actor:'spoof'}}));assert.equal(res.status,201);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(calls[0].options.headers.Authorization,'Bearer test-token');assert.equal(calls[1].options.headers.Authorization,'Bearer service-test');assert.deepEqual(JSON.parse(calls[1].options.body),{p_actor:actor,p_key:key,p_payload:registration});});
test('wrong phone is rejected before RPC',async()=>{const {handle,calls}=setup();assert.equal((await handle(req('/api/parcels',{method:'POST',payload:{...registration,recipientPhone:'123'}}))).status,422);assert.equal(calls.length,1);});
test('write requires idempotency key',async()=>{const {handle,calls}=setup();assert.equal((await handle(req('/api/parcels',{method:'POST',payload:registration,idempotency:null}))).status,400);assert.equal(calls.length,1);});
test('public lookup does not require auth and calls only tracking RPC',async()=>{const data={trackingNumber:number,status:'Registered',history:[]};const {handle,calls}=setup(data);const res=await handle(req('/api/track/'+number,{token:null}));assert.deepEqual(await res.json(),data);assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/parcel_public_tracking'));});
test('unknown parcel returns expected 404 contract',async()=>{const {handle}=setup(null);const res=await handle(req('/api/parcels/'+number));assert.equal(res.status,404);assert.deepEqual(await res.json(),{code:'PARCEL_NOT_FOUND'});});
test('db scope denied maps to 403',async()=>{const {handle}=setup({code:'42501'},{rpcStatus:403});assert.equal((await handle(req('/api/parcels'))).status,403);});
test('invalid transition conflict maps to 409',async()=>{const {handle}=setup({code:'23505'},{rpcStatus:409});assert.equal((await handle(req('/api/parcels/'+number+'/movements',{method:'POST',payload:{status:'In transit',location:'Kingston'}}))).status,409);});
test('PNG delivery proof accepted and invalid proof denied',async()=>{const {handle,calls}=setup();const path='/api/parcels/'+number+'/delivery';assert.equal((await handle(req(path,{method:'POST',payload:{receivedBy:'Receiver',signaturePng:png}}))).status,200);assert.equal((await handle(req(path,{method:'POST',payload:{receivedBy:'Receiver',signaturePng:'data:image/png;base64,bm90cG5n'}}))).status,422);assert.equal(calls.length,3);});
test('rewrite path supports frontend endpoint',async()=>{const {handle}=setup();assert.equal((await handle(req('/api/index?__route=parcels/'+number))).status,200);});
test('unavailable credentials fail closed',async()=>{const handle=createHandler({env:{},fetcher:()=>{throw Error('must not reach network')}});assert.equal((await handle(req('/api/track/'+number))).status,503);});

test('public rate-limit response precedes lookup',async()=>{let calls=0;const handle=createHandler({env,rateLimiter:async()=>false,fetcher:async()=>{calls++;throw Error('unexpected')}});const res=await handle(req('/api/track/'+number,{token:null}));assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'60');assert.equal(calls,0);});
test('verified sign-in enrolls operator and passes verified actor only',async()=>{const seen=[];const handle=createHandler({env,fetcher:async(url,opt)=>{seen.push(url);if(url.endsWith('/parcel_rate_limit'))return Response.json(true);if(url.endsWith('/auth/v1/user'))return Response.json({id:actor,email_confirmed_at:'2026-12-30'});if(url.endsWith('/parcel_enroll_operator')){assert.deepEqual(JSON.parse(opt.body),{p_actor:actor});return Response.json({role:'operator'});}return Response.json({role:'operator',branch:null});}});assert.equal((await handle(req('/api/staff/session'))).status,200);assert.equal(seen.filter(x=>x.endsWith('parcel_enroll_operator')).length,1);});
test('pagination filters use scoped ops RPC',async()=>{const {handle,calls}=setup({items:[],nextCursor:null});const res=await handle(req('/api/parcels/page?limit=2&branch=Kingston&status=Delivered&q=PQ'));assert.equal(res.status,200);assert.ok(calls[1].url.endsWith('/parcel_ops_action'));assert.deepEqual(JSON.parse(calls[1].options.body).p_payload,{branch:'Kingston',q:'PQ',status:'Delivered',limit:2});});
test('date filter rejects invalid month and reports use Jamaica boundaries',async()=>{const {handle,calls}=setup({total:0});assert.equal((await handle(req('/api/reports/summary?from=2026-13-01'))).status,422);const res=await handle(req('/api/reports/summary?from=2026-12-01&to=2027-01-01'));assert.equal(res.status,200);assert.deepEqual(JSON.parse(calls.at(-1).options.body).p_payload,{from:'2026-12-01T05:00:00.000Z',to:'2027-01-01T05:00:00.000Z'});});
test('failed delivery requires named action and reason',async()=>{const {handle,calls}=setup();const res=await handle(req('/api/parcels/'+number+'/exceptions',{method:'POST',payload:{action:'fail_delivery',reason:'Not available'}}));assert.equal(res.status,200);assert.equal(JSON.parse(calls.at(-1).options.body).p_action,'exception');assert.equal((await handle(req('/api/parcels/'+number+'/exceptions',{method:'POST',payload:{action:'fail_delivery',reason:''}}))).status,422);});
test('administrator action cannot assign arbitrary role',async()=>{const {handle}=setup();const res=await handle(req('/api/admin/staff',{method:'POST',payload:{userId:actor,role:'operator',branch:null,active:true}}));assert.equal(res.status,422);});
test('notification consent required before opt-in',async()=>{const {handle}=setup();assert.equal((await handle(req('/api/parcels',{method:'POST',payload:{...registration,notificationEmail:'fixture@example.invalid'}}))).status,422);assert.equal((await handle(req('/api/parcels',{method:'POST',payload:{...registration,notificationEmail:'fixture@example.invalid',notificationConsent:true}}))).status,201);});
test('worker endpoint requires server secret without claiming messages',async()=>{const {handle,calls}=setup();assert.equal((await handle(req('/api/internal/notifications'))).status,401);assert.equal(calls.length,0);});
test('unsubscribe GET confirmation is read-only; POST invokes restricted RPC',async()=>{const {handle,calls}=setup(true);const token='a'.repeat(64);assert.equal((await handle(req('/api/notifications/unsubscribe?token='+token,{token:null}))).status,200);assert.equal(calls.length,0);const res=await handle(req('/api/notifications/unsubscribe?token='+token,{method:'POST',token:null}));assert.equal(res.status,200);assert.ok(calls[0].url.endsWith('/parcel_unsubscribe'));});

test('single-use scheduled worker authorization validates against private RPC',async()=>{
  const calls=[];const handle=createHandler({env,fetcher:async(url,opt)=>{calls.push(url);assert.ok(url.endsWith('parcel_verify_scheduler'));assert.deepEqual(JSON.parse(opt.body),{p_token:'parcel-cron-'+'a'.repeat(64)});return Response.json(true);}});
  const res=await handle(req('/api/internal/notifications',{token:'parcel-cron-'+'a'.repeat(64)}));assert.equal(res.status,503);assert.equal(calls.length,1);
});

