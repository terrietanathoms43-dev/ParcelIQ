import {test,expect,chromium,type Page} from "@playwright/test";
import QRCode from "qrcode";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";

async function register(page:Page){
  await page.getByLabel("Sender name").fill("Demo Shop");
  await page.getByLabel("Recipient name").fill("Demo Recipient");
  await page.getByLabel("Recipient phone").fill("876 555 0100");
  await page.getByLabel("Parcel description").fill("Training envelope");
  await page.getByRole("button",{name:"Register & generate QR"}).click();
  await expect(page.getByRole("status")).toContainText("Parcel registered");
  const img=page.getByRole("img",{name:/QR code for PIQ-/});
  await expect(img).toBeVisible();
  const alt=await img.getAttribute("alt");
  const number=alt!.replace("QR code for ","");
  const qr=await img.getAttribute("src");
  return {number,qr:Buffer.from(qr!.split(",")[1],"base64")};
}
async function touchSignature(page:Page){
  const canvas=page.getByLabel("Recipient signature drawing area");await canvas.scrollIntoViewIfNeeded();
  const r=(await canvas.boundingBox())!;const client=await page.context().newCDPSession(page);
  const pts=[[.15,.6],[.22,.27],[.35,.72],[.5,.4],[.68,.65],[.82,.3]];
  for(let i=0;i<pts.length;i++){const [px,py]=pts[i];await client.send("Input.dispatchTouchEvent",{type:i===0?"touchStart":"touchMove",touchPoints:[{x:r.x+px*r.width,y:r.y+py*r.height}]})}
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await client.detach();
}
test("register, generate and decode actual QR, record movements, sign and confirm delivery",async({page})=>{
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto("/");
  const {number,qr}=await register(page);
  await expect(page.getByText(number,{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await expect(page.locator('input[type="file"]')).toBeHidden();
  await page.locator('input[type="file"]').setInputFiles({name:"label.png",mimeType:"image/png",buffer:qr});
  await expect(page.getByRole("status")).toContainText("Parcel found");
  await expect(page.locator(".parcel-summary .tracking")).toHaveText(number);
  await expect(page.locator(".parcel-summary .status")).toHaveText("Registered");
  for(const status of ["In transit","At destination branch","Out for delivery"]){
    await page.getByRole("button",{name:"Confirm movement"}).click();
    await expect(page.locator(".parcel-summary .status")).toHaveText(status);
  }
  await page.getByRole("button",{name:"Capture signature"}).click();
  await page.getByLabel("Received by").fill("Training recipient");
  const confirm=page.getByRole("button",{name:"Confirm delivery"});
  await expect(confirm).toBeDisabled();await touchSignature(page);await expect(confirm).toBeEnabled();
  await page.getByRole("button",{name:"Clear",exact:true}).click();await expect(confirm).toBeDisabled();
  await touchSignature(page);await expect(confirm).toBeEnabled();
  await confirm.click();await expect(page.locator(".parcel-summary .status")).toHaveText("Delivered");
  await expect(page.getByRole("img",{name:"Captured delivery signature"})).toBeVisible();
  await expect(page.getByText("Training recipient",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await expect(page.getByText("Parcel has been delivered.")).toBeVisible();
  expect(errors).toEqual([]);
});
test("required fields, unknown code, permission denial and manual fallback",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value: async()=>{throw new DOMException("denied","NotAllowedError")}}));
  await page.goto("/");await page.getByRole("button",{name:"Register & generate QR"}).click();await expect(page.locator("#print-label")).toHaveCount(0);
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Open camera"}).click();await expect(page.getByRole("alert")).toContainText("Camera permission was denied");
  await page.getByLabel("Tracking number",{exact:true}).fill("PIQ-NOT-FOUND");
  await page.getByRole("button",{name:"Find parcel",exact:true}).click();await expect(page.getByRole("alert")).toContainText("Parcel not found");
  await page.getByRole("button",{name:"Use sample parcel"}).click();await expect(page.locator(".parcel-summary .status")).toHaveText("Out for delivery");
  await page.getByRole("button",{name:"Show sample QR"}).click();await expect(page.getByRole("img",{name:"QR code for PIQ-DEMO-001"})).toBeVisible();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.getByRole("button",{name:"Capture signature"})).toBeVisible();
});
test("live camera pipeline decodes QR from simulated camera frames",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"parceliq-camera-"));
  const png=join(dir,"sample.png"),video=join(dir,"fake.y4m");
  await QRCode.toFile(png,"PIQ-DEMO-001",{width:460,margin:4,errorCorrectionLevel:"M"});
  execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-loop","1","-i",png,"-vf","pad=640:480:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p","-t","2","-r","15","-y",video]);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-file-for-fake-video-capture="+video]});
  try {
    const context=await browser.newContext({permissions:["camera"],viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await context.newPage();await page.goto("http://127.0.0.1:4173");
    await page.getByRole("button",{name:"Scan & move",exact:true}).click();
    await page.getByRole("button",{name:"Open camera"}).click();
    await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-DEMO-001",{timeout:15000});
    await expect(page.getByRole("button",{name:"Open camera"})).toBeVisible();
    await expect(page.locator("video").evaluate((v:HTMLVideoElement)=>v.srcObject===null)).resolves.toBe(true);
  }finally{await browser.close();rmSync(dir,{recursive:true,force:true})}
});
test("mobile layout does not overflow and desktop layout renders",async({page})=>{
  await page.goto("/");
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    for(const tab of ["Register parcel","Scan & move","Proof of delivery"]){
      await page.getByRole("button",{name:tab,exact:true}).click();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
  }
});
