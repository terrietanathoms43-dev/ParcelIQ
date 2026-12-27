import type {BrowserContext, Route} from "@playwright/test";
import {TestParcelGateway} from "./fixtureGateway";

// Test fixture is confined to the test process. No example records ship in the application.
export async function mockApi(context: BrowserContext) {
  const gateway=new TestParcelGateway();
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
