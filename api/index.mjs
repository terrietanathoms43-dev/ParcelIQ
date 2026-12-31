const upstream='https://yxvdswxpyefivruigxfg.supabase.co/functions/v1/parcel-api/';
const maxBody=2_010_000;
const publicRoutes=/^(?:health|branches|track\/[A-Za-z0-9-]{4,64}|staff\/session|parcels(?:\/[A-Za-z0-9-]{4,64}(?:\/(?:movements|delivery|exceptions))?)?|reports\/summary|admin\/staff|notifications\/unsubscribe)$/;
const failure=(status,code)=>Response.json({code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function createProxy({fetcher=globalThis.fetch}={}){
  return async function proxy(request){
    try{
      const url=new URL(request.url);
      const route=url.pathname==='/api/index'?url.searchParams.get('__route'):url.pathname.startsWith('/api/')?url.pathname.slice(5):null;
      if(!route||!publicRoutes.test(route))return failure(404,'NOT_FOUND');
      const origin=request.headers.get('origin');
      if(origin&&origin!==url.origin)return failure(403,'ORIGIN_NOT_ALLOWED');
      if(!['GET','POST'].includes(request.method))return failure(405,'METHOD_NOT_ALLOWED');
      const target=new URL(route,upstream);
      for(const [name,value] of url.searchParams)if(name!=='__route')target.searchParams.append(name,value);
      const headers=new Headers();
      for(const name of ['authorization','idempotency-key','content-type','accept'])if(request.headers.has(name))headers.set(name,request.headers.get(name));
      let body;
      if(request.method==='POST'){
        if(Number(request.headers.get('content-length'))>maxBody)return failure(413,'REQUEST_TOO_LARGE');
        if(request.body){
          const reader=request.body.getReader(),chunks=[];let size=0;
          try{
            for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBody){await reader.cancel();return failure(413,'REQUEST_TOO_LARGE');}chunks.push(value);}
          }finally{reader.releaseLock();}
          body=Buffer.concat(chunks,size);
        }
      }
      const result=await fetcher(target.toString(),{method:request.method,headers,body,redirect:'error',signal:AbortSignal.timeout(20000)});
      if(result.status>=300&&result.status<400)return failure(502,'SERVICE_UNAVAILABLE');
      const responseHeaders=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      for(const name of ['content-type','x-request-id','retry-after','content-security-policy'])if(result.headers.has(name))responseHeaders.set(name,result.headers.get(name));
      return new Response(result.body,{status:result.status,headers:responseHeaders});
    }catch{return failure(503,'SERVICE_UNAVAILABLE');}
  };
}
export default {fetch:createProxy()};
