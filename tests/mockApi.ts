import type {BrowserContext, Route} from "@playwright/test";
import {TestParcelGateway} from "./fixtureGateway";

// Test fixture is confined to the test process. No example records ship in the application.
export async function mockApi(context: BrowserContext) {
  const gateway=new TestParcelGateway();
  const now=Math.floor(Date.now()/1000);
  const user={id:"12345678-1234-4123-8123-123456789abc",aud:"authenticated",role:"authenticated",email:"fixture@example.invalid",email_confirmed_at:new Date().toISOString(),app_metadata:{},user_metadata:{},created_at:new Date().toISOString()};
  const b64=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const token=[b64({alg:"HS256",typ:"JWT"}),b64({sub:user.id,aud:"authenticated",exp:now+3600,role:"authenticated"}),"fixture"].join(".");
  await context.addInitScript(session=>localStorage.setItem("parceliq-auth",JSON.stringify(session)),{access_token:token,refresh_token:"fixture-refresh",token_type:"bearer",expires_at:now+3600,expires_in:3600,user});
  await context.route("https://fixture.supabase.co/auth/v1/**",route=>route.fulfill({json:user}));
  await context.route("**/api/staff/session",route=>route.fulfill({status:200,json:{role:"operator",branch:null}}));
  await context.route("**/api/parcels**",async(route:Route)=>{
    const req=route.request();
    const parts=new URL(req.url()).pathname.split("/").filter(Boolean);
    const number=parts[2];
    try {
      if(req.method()==="POST" && !number){
        return route.fulfill({status:201,json:await gateway.register(req.postDataJSON())});
      }
      if(req.method()==="GET" && number){
        const parcel=await gateway.find(number);
        return parcel?route.fulfill({status:200,json:parcel}):route.fulfill({status:404,json:{code:"PARCEL_NOT_FOUND"}});
      }
      if(req.method()==="POST" && parts[3]==="movements"){
        const input=req.postDataJSON();
        return route.fulfill({status:200,json:await gateway.recordMovement(number,input.status,input.location)});
      }
      if(req.method()==="POST" && parts[3]==="delivery"){
        const input=req.postDataJSON();
        return route.fulfill({status:200,json:await gateway.confirmDelivery(number,input.receivedBy,input.signaturePng)});
      }
      return route.fulfill({status:404,json:{code:"UNKNOWN_ROUTE"}});
    }catch {
      return route.fulfill({status:409,json:{code:"PARCEL_CONFLICT"}});
    }
  });
}
