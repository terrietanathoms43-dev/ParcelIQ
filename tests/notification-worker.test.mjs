import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverNotifications} from '../server/notification-worker.mjs';
const env={PUBLIC_APP_URL:'https://app.invalid',RESEND_API_KEY:'fake',PARCEL_NOTIFICATION_FROM:'Test <mail@example.invalid>'};
const job={id:'123',leaseToken:'lease',email:'fixture@example.invalid',unsubscribeToken:'a'.repeat(64),trackingNumber:'PQ-1234567890ABCDEF12345678',event:'Registered',attempts:1};
test('missing provider config never claims jobs',async()=>{const result=await deliverNotifications({env:{},rpc:()=>{throw Error('unexpected')}});assert.equal(result.configured,false);});
test('provider success commits leased status and idempotency',async()=>{const calls=[];const result=await deliverNotifications({env,rpc:async(name,args)=>{calls.push({name,args});return name==='parcel_claim_notifications'?[job]:true;},fetcher:async(url,opt)=>{assert.equal(opt.headers['Idempotency-Key'],'parcel-event/123');assert.equal(url,'https://api.resend.com/emails');assert.deepEqual(JSON.parse(opt.body).to,[job.email]);return Response.json({id:'provider-id'});}});assert.equal(result.sent,1);assert.deepEqual(calls[1].args,{p_id:'123',p_lease:'lease',p_result:'sent',p_provider_id:'provider-id'});});
test('uncertain provider outcome schedules retry with same event id',async()=>{let result=await deliverNotifications({env,rpc:async(name,args)=>{if(name==='parcel_claim_notifications')return[job];assert.equal(args.p_result,'retry');return true;},fetcher:async()=>{throw Error('timeout')}});assert.equal(result.retry,1);});
