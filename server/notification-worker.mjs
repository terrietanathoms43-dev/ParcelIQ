// Server-only worker. Provider delivery is opt-in and no operator-generated mail is sent.
export async function deliverNotifications({env=process.env,fetcher=globalThis.fetch,rpc}){
  const summary={configured:false,claimed:0,sent:0,retry:0,failed:0,stale:0};
  let root;
  try{root=new URL(env.PUBLIC_APP_URL||'');if(root.protocol!=='https:'||root.username||root.password) return summary;}catch{return summary;}
  if(!env.RESEND_API_KEY||!env.PARCEL_NOTIFICATION_FROM)return summary;
  summary.configured=true;
  const jobs=await rpc('parcel_claim_notifications',{p_limit:10});
  summary.claimed=jobs.length;
  for(const job of jobs){
    const unsubscribe=new URL('/api/notifications/unsubscribe',root.origin);
    unsubscribe.searchParams.set('token',job.unsubscribeToken);
    const trackingUrl=new URL('/api/track/'+encodeURIComponent(job.trackingNumber),root.origin);
    let result='retry',providerId=null;
    try{
      const res=await fetcher('https://api.resend.com/emails',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'parcel-event/'+job.id},
        body:JSON.stringify({
          from:env.PARCEL_NOTIFICATION_FROM,to:[job.email],subject:'ParcelIQ update: '+job.event,
          text:'Parcel '+job.trackingNumber+'\nStatus: '+job.event+'\n\nTracking information: '+trackingUrl.toString()+'\n\nTo stop parcel email updates: '+unsubscribe.toString(),
          headers:{'List-Unsubscribe':'<'+unsubscribe.toString()+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}
        })
      });
      if(res.ok){const data=await res.json(); if(typeof data.id==='string'&&data.id){result='sent';providerId=data.id;}}
      else if([400,404,422].includes(res.status))result='failed';
    }catch{ /* retry uncertain outcome with the same provider idempotency key */ }
    const updated=await rpc('parcel_finish_notification',{p_id:job.id,p_lease:job.leaseToken,p_result:result,p_provider_id:providerId});
    if(updated!==true)summary.stale++;
    else summary[result]++;
  }
  return summary;
}
