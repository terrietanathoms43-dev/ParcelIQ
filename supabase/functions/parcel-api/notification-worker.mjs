// Server-only Brevo worker. Only opted-in, authorized-staff notifications are claimed.
export async function deliverNotifications({env=process.env,fetcher=globalThis.fetch,rpc,now=Date.now}){
  const summary={configured:false,claimed:0,sent:0,retry:0,failed:0,stale:0};
  let base;
  try{
    const fallback=env.SUPABASE_URL?env.SUPABASE_URL.replace(/\/+$/,'')+'/functions/v1/parcel-api':null;
    const app=env.PUBLIC_APP_URL?new URL('/api/',env.PUBLIC_APP_URL).toString():null;
    base=new URL((env.PARCEL_API_BASE_URL||app||fallback||'').replace(/\/+$/,'')+'/');
    if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)return summary;
  }catch{return summary;}
  const senderEmail=env.BREVO_SENDER_EMAIL?.trim();
  if(!env.BREVO_API_KEY||!senderEmail||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail))return summary;
  const sender={email:senderEmail,name:env.BREVO_SENDER_NAME?.trim()||'Swiftline Couriers'};
  summary.configured=true;
  const jobs=await rpc('parcel_claim_notifications',{p_limit:5});
  summary.claimed=jobs.length;
  for(const job of jobs){
    const unsubscribe=new URL('notifications/unsubscribe',base);
    unsubscribe.searchParams.set('token',job.unsubscribeToken);
    const trackingUrl=new URL('track/'+encodeURIComponent(job.trackingNumber),base);
    let result='retry',providerId=null;
    // Do not resend an uncertain event beyond Brevo's shortest published deduplication TTL.
    const started=Date.parse(job.firstAttemptAt);
    if(!Number.isFinite(started)||now()-started>=13*60_000){result='failed';}
    else try{
      const res=await fetcher('https://api.brevo.com/v3/smtp/email',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{'api-key':env.BREVO_API_KEY,'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify({
          sender,to:[{email:job.email}],subject:'ParcelIQ update: '+job.event,
          textContent:'Parcel '+job.trackingNumber+'\nStatus: '+job.event+'\n\nTracking information: '+trackingUrl.toString()+'\n\nTo stop parcel email updates: '+unsubscribe.toString(),
          headers:{idempotencyKey:job.id,'List-Unsubscribe':'<'+unsubscribe.toString()+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}
        })
      });
      let data=null;try{data=await res.json();}catch{ /* uncertain response */ }
      if(res.ok&&typeof data?.messageId==='string'&&data.messageId){result='sent';providerId=data.messageId;}
      else if(data?.code==='duplicate_parameter'&&/idempotency|already processed/i.test(data?.message||'')){
        // Brevo accepted this exact stable event ID earlier; don't send again.
        result='sent';
      }else if([400,404,422].includes(res.status))result='failed';
    }catch{ /* retry uncertain result within bounded provider TTL */ }
    const updated=await rpc('parcel_finish_notification',{p_id:job.id,p_lease:job.leaseToken,p_result:result,p_provider_id:providerId});
    if(updated!==true)summary.stale++;
    else summary[result]++;
  }
  return summary;
}
