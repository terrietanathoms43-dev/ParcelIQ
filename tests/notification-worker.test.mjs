import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverNotifications} from '../server/notification-worker.mjs';
const env={SUPABASE_URL:'https://project.invalid',BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'sender@example.invalid',BREVO_SENDER_NAME:'Swiftline Couriers'};
const now=()=>Date.parse('2026-12-31T02:00:00Z');
const job={id:'12345678-1234-4123-8123-123456789abc',leaseToken:'lease',email:'fixture@example.invalid',unsubscribeToken:'a'.repeat(64),trackingNumber:'PQ-1234567890ABCDEF12345678',event:'Registered',attempts:1,firstAttemptAt:'2026-12-31T02:00:00Z'};
test('missing provider config never claims jobs',async()=>{const result=await deliverNotifications({env:{},rpc:()=>{throw Error('unexpected')}});assert.equal(result.configured,false);});
test('Brevo provider success commits leased status and idempotency',async()=>{const calls=[];const result=await deliverNotifications({env,now,rpc:async(name,args)=>{calls.push({name,args});return name==='parcel_claim_notifications'?[job]:true;},fetcher:async(url,opt)=>{
  assert.equal(opt.headers['api-key'],'fake');assert.equal(url,'https://api.brevo.com/v3/smtp/email');
  const data=JSON.parse(opt.body);assert.deepEqual(data.to,[{email:job.email}]);assert.deepEqual(data.sender,{email:env.BREVO_SENDER_EMAIL,name:env.BREVO_SENDER_NAME});assert.equal(data.headers.idempotencyKey,job.id);
  assert.match(data.textContent,/https:\/\/project\.invalid\/functions\/v1\/parcel-api\/track\//);assert.match(data.headers['List-Unsubscribe'],/functions\/v1\/parcel-api\/notifications\/unsubscribe/);
  return Response.json({messageId:'provider-id'},{status:201});
}});assert.equal(result.sent,1);assert.deepEqual(calls[1].args,{p_id:job.id,p_lease:job.leaseToken,p_result:'sent',p_provider_id:'provider-id'});});
test('uncertain provider outcome schedules retry with same event id',async()=>{let result=await deliverNotifications({env,now,rpc:async(name,args)=>{if(name==='parcel_claim_notifications')return[job];assert.equal(args.p_result,'retry');return true;},fetcher:async()=>{throw Error('timeout')}});assert.equal(result.retry,1);});
test('known idempotency duplicate is not resent',async()=>{const result=await deliverNotifications({env,now,rpc:async(name,args)=>{if(name==='parcel_claim_notifications')return[job];assert.equal(args.p_result,'sent');assert.equal(args.p_provider_id,null);return true;},fetcher:async()=>Response.json({code:'duplicate_parameter',message:'Email for the idempotency key already processed'},{status:400})});assert.equal(result.sent,1);});
test('generic duplicate parameter error does not claim successful delivery',async()=>{const result=await deliverNotifications({env,now,rpc:async(name,args)=>{if(name==='parcel_claim_notifications')return[job];assert.equal(args.p_result,'failed');return true;},fetcher:async()=>Response.json({code:'duplicate_parameter',message:'duplicate attribute'},{status:400})});assert.equal(result.failed,1);});
test('expired idempotency window stops delivery',async()=>{const result=await deliverNotifications({env,now:()=>now()+14*60_000,rpc:async(name,args)=>{if(name==='parcel_claim_notifications')return[job];assert.equal(args.p_result,'failed');return true;},fetcher:async()=>{throw Error('must not call Brevo')}});assert.equal(result.failed,1);});

