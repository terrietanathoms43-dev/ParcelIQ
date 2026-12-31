import test from 'node:test';
import assert from 'node:assert/strict';
import {createProxy} from '../api/index.mjs';
const req=(path,options)=>new Request('https://app.invalid'+path,options);
test('proxy forwards fixed-origin authenticated route and strips cookies',async()=>{
  const proxy=createProxy({fetcher:async(url,opt)=>{
    assert.equal(url,'https://yxvdswxpyefivruigxfg.supabase.co/functions/v1/parcel-api/parcels/page?limit=2');
    assert.equal(opt.headers.get('authorization'),'Bearer example');
    assert.equal(opt.headers.get('cookie'),null);assert.equal(opt.redirect,'error');
    return Response.json({items:[]},{headers:{'set-cookie':'not-forwarded'}});
  }});
  const result=await proxy(req('/api/index?__route=parcels/page&limit=2',{headers:{authorization:'Bearer example',cookie:'secret'}}));
  assert.equal(result.status,200);assert.equal(result.headers.get('set-cookie'),null);assert.equal(result.headers.get('cache-control'),'no-store');
});
test('proxy forwards idempotency and JSON body',async()=>{
  const proxy=createProxy({fetcher:async(url,opt)=>{assert.ok(url.endsWith('/parcels'));assert.equal(opt.headers.get('idempotency-key'),'fixture');assert.deepEqual(JSON.parse(opt.body.toString()),{sender:'fixture'});return Response.json({}, {status:201});}});
  assert.equal((await proxy(req('/api/parcels',{method:'POST',headers:{origin:'https://app.invalid','content-type':'application/json','idempotency-key':'fixture'},body:JSON.stringify({sender:'fixture'})}))).status,201);
});
test('internal routes, traversal, unexpected origin and oversized requests fail closed',async()=>{
  const proxy=createProxy({fetcher:async()=>{throw Error('must not reach upstream')}});
  for(const path of ['/api/internal/notifications','/api/index?__route=../internal/notifications','/api/index?__route=https://example.invalid'])assert.equal((await proxy(req(path))).status,404);
  assert.equal((await proxy(req('/api/parcels',{headers:{origin:'https://other.invalid'}}))).status,403);
  assert.equal((await proxy(req('/api/parcels',{method:'POST',body:'x'.repeat(2_010_001)}))).status,413);
});
test('network errors fail closed',async()=>{const proxy=createProxy({fetcher:async()=>{throw Error('unavailable')}});assert.equal((await proxy(req('/api/health'))).status,503);});
