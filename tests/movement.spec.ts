import {test,expect,chromium,type Page} from "@playwright/test";
import type {AxeResults} from "axe-core";
import QRCode from "qrcode";
import {mockApi} from "./mockApi";

test.beforeEach(async({context})=>{await mockApi(context)});

async function findTestParcel(page:Page){
  await page.getByLabel("Tracking number",{exact:true}).fill("PIQ-TEST-001");
  await page.getByRole("button",{name:"Find parcel",exact:true}).click();
  await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-TEST-001");
}
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";

async function register(page:Page){
  await page.getByLabel("Sender name").fill("Demo Shop");
  await page.getByLabel("Recipient name").fill("Demo Recipient");
  await page.getByLabel("Recipient phone").fill("876 555 0100");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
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
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button",{name:"Scan QR code"}).click();
  await expect(page.getByRole("dialog",{name:"Scan parcel QR"})).toBeVisible();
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
  await page.goto("/");await page.getByRole("button",{name:"Continue",exact:true}).click();await expect(page.locator("#print-label")).toHaveCount(0);
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Scan QR code"}).click();await expect(page.getByRole("alert")).toContainText("Camera permission was denied");
  await page.getByRole("button",{name:"Enter tracking number instead"}).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByLabel("Tracking number",{exact:true})).toBeFocused();
  await page.getByLabel("Tracking number",{exact:true}).fill("PIQ-NOT-FOUND");
  await page.getByRole("button",{name:"Find parcel",exact:true}).click();await expect(page.getByRole("alert")).toContainText("Parcel not found");
  await findTestParcel(page);await expect(page.locator(".parcel-summary .status")).toHaveText("Out for delivery");
  await page.getByRole("button",{name:"View QR label"}).click();await expect(page.getByRole("img",{name:"QR code for PIQ-TEST-001"})).toBeVisible();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.getByRole("button",{name:"Capture signature"})).toBeVisible();
});
test("live camera pipeline decodes QR from simulated camera frames",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"parceliq-camera-"));
  const png=join(dir,"sample.png"),video=join(dir,"fake.y4m");
  await QRCode.toFile(png,"PIQ-TEST-001",{width:460,margin:4,errorCorrectionLevel:"M"});
  execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-loop","1","-i",png,"-vf","pad=640:480:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p","-t","2","-r","15","-y",video]);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-file-for-fake-video-capture="+video]});
  try {
    const context=await browser.newContext({permissions:["camera"],viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await mockApi(context);
    const page=await context.newPage();await page.goto("http://127.0.0.1:4173");
    await page.getByRole("button",{name:"Scan & move",exact:true}).click();
    await page.getByRole("button",{name:"Scan QR code"}).click();
    await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-TEST-001",{timeout:15000});
    await expect(page.getByRole("button",{name:"Scan QR code"})).toBeVisible();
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

test("invalid fields show local feedback, focus and preserve other inputs", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await expect(page.getByLabel("Sender name")).toBeFocused();
  await expect(page.getByText("Enter the sender’s name.")).toBeVisible();
  await page.getByLabel("Sender name").fill("Training shop");
  await page.getByLabel("Recipient name").fill("Training recipient");
  await page.getByLabel("Recipient phone").fill("123");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await expect(page.getByLabel("Recipient phone")).toBeFocused();
  await expect(page.getByText("Enter a phone number with 7–15 digits.")).toBeVisible();
  await page.getByLabel("Recipient phone").fill("876 555 0100");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await page.getByLabel("Parcel description").fill("Training envelope");
  await page.getByLabel("Weight (kg)").fill("1.234");
  await page.getByRole("button",{name:"Register & generate QR"}).click();
  await expect(page.getByLabel("Weight (kg)")).toBeFocused();
  await expect(page.getByText("Enter a weight from 0.01 to 1,000 kg, with up to 2 decimals.")).toBeVisible();
  await expect(page.getByLabel("Parcel description")).toHaveValue("Training envelope");
  await page.getByLabel("Weight (kg)").fill(".5");
  await page.getByRole("button",{name:"Register & generate QR"}).click();
  await expect(page.getByRole("img",{name:/QR code for PIQ-/})).toBeVisible();
});

test("downloaded full label decodes, print isolates the label, and label can be reopened", async ({page}) => {
  await page.goto("/");
  const {number}=await register(page);
  const link=page.getByRole("link",{name:"Download label PNG"});
  await expect(link).toBeVisible();
  const href=await link.getAttribute("href");
  const fullLabel=Buffer.from(href!.split(",")[1],"base64");
  await expect(page.getByRole("heading",{name:"Register parcel",exact:true})).toHaveCount(0);
  // Print CSS removes all other screen content from the printed page.
  await page.emulateMedia({media:"print"});
  await expect(page.locator("#print-label")).toBeVisible();
  await expect(page.locator(".tabs")).toBeHidden();
  await expect(page.locator(".label-actions")).toBeHidden();
  await page.emulateMedia({media:"screen"});
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"Last label"}).click();
  await expect(page.getByRole("img",{name:"QR code for "+number})).toBeVisible();
  await page.getByRole("button",{name:"Scan / move parcel"}).click();
  await expect(page.locator(".parcel-summary .tracking")).toHaveText(number);
  await page.getByRole("button",{name:"Scan QR code"}).click();
  await page.locator('input[type="file"]').setInputFiles({name:"full-label.png",mimeType:"image/png",buffer:fullLabel});
  await expect(page.locator(".parcel-summary .tracking")).toHaveText(number);
  await expect(page.getByRole("status")).toContainText("Parcel found");
});

test("focused desktop signing hides search and protects an unfinished signature", async ({page}) => {
  await page.setViewportSize({width:1100,height:900});
  await page.goto("/");
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await findTestParcel(page);
  await expect(page.getByLabel("Tracking number",{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Find another"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Scan QR code"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"View QR label"})).toHaveCount(0);
  await page.getByLabel("Received by").fill("Training receiver");
  await touchSignature(page);
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  const back = page.getByRole("button",{name:"Back to delivery search"});
  const dialog = page.getByRole("dialog",{name:"Discard delivery draft?"});
  await back.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button",{name:"Keep signing"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Received by")).toHaveValue("Training receiver");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await back.click();
  await dialog.getByRole("button",{name:"Discard draft"}).click();
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toHaveCount(0);
  await expect(page.locator(".parcel-summary")).toHaveCount(0);
  await expect(page.getByLabel("Tracking number",{exact:true})).toBeFocused();
  await page.getByLabel("Tracking number",{exact:true}).fill("PIQ-OTHER");
  await page.getByRole("button",{name:"Find parcel",exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("Parcel not found");
  await findTestParcel(page);
  await expect(page.getByLabel("Received by")).toHaveValue("");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeDisabled();
});

test("signature persists visually and safely across tab switches, rotation and undo", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await findTestParcel(page);
  await page.getByLabel("Received by").fill("Training Receiver");
  await touchSignature(page);
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await expect(page.getByLabel("Received by")).toHaveValue("Training Receiver");
  const ink = () => page.getByLabel("Recipient signature drawing area").evaluate((c:HTMLCanvasElement)=>{
    const ctx=c.getContext("2d")!;
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0)return true;
    return false;
  });
  await expect.poll(ink).toBeTruthy();
  await page.setViewportSize({width:700,height:420});
  await expect.poll(ink).toBeTruthy();
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeDisabled();
  await expect.poll(ink).toBeFalsy();
});

test("camera request cancelled by manual lookup cannot replace selection", async ({page}) => {
  await page.addInitScript(()=>{
    const original=navigator.mediaDevices.getUserMedia;
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:async()=>{
      await new Promise<void>(resolve=>{(window as any).releaseCamera=resolve;});
      // Simulate a permission error after the operator has used manual lookup.
      throw new DOMException("denied","NotAllowedError");
    }});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Scan QR code"}).click();
  await expect(page.getByText("Opening camera…")).toBeVisible();
  await page.getByRole("button",{name:"Close QR scanner"}).click();
  await findTestParcel(page);
  await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-TEST-001");
  await page.evaluate(()=>{(window as any).releaseCamera()});
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-TEST-001");
  await expect(page.getByRole("button",{name:"Scan QR code"})).toBeVisible();
});

test("invalid QR image can be retried; text QR cannot update parcel", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Scan QR code"}).click();
  const input=page.locator('input[type="file"]');
  const broken={name:"broken.png",mimeType:"image/png",buffer:Buffer.from("not a PNG")};
  for(let i=0;i<2;i++){
    await input.setInputFiles(broken);
    await expect(page.getByRole("alert")).toContainText("Unable to read this image");
    await expect(input).toHaveValue("");
  }
  const qr=await QRCode.toBuffer("https://example.com/not-a-parcel");
  await input.setInputFiles({name:"wrong-qr.png",mimeType:"image/png",buffer:qr});
  await expect(page.getByRole("alert")).toContainText("Enter a valid tracking number");
  await expect(page.locator(".parcel-summary")).toHaveCount(0);
});

test("selected parcel details and long content fit at narrow and desktop widths", async ({page}) => {
  await page.goto("/");
  await page.getByLabel("Sender name").fill("Training shop");
  await page.getByLabel("Recipient name").fill("X".repeat(100));
  await page.getByLabel("Recipient phone").fill("876 555 0100");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await page.getByLabel("Parcel description").fill("Y".repeat(250));
  await page.getByRole("button",{name:"Register & generate QR"}).click();
  await page.getByRole("button",{name:"Scan / move parcel"}).click();
  await expect(page.locator(".parcel-summary")).toBeVisible();
  for(const width of [320,360,390,600,800,1024,1440]){
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});

test("automated accessibility checks across the four workflow views",async({page})=>{
  await page.goto("/");
  const axePath=join(process.cwd(),"node_modules","axe-core","axe.min.js");
  const audit=async(view:string)=>{
    await page.addScriptTag({path:axePath});
    const violations=await page.evaluate(async()=>{
      const axe=(window as unknown as {axe:{run:(options:unknown)=>Promise<AxeResults>}}).axe;
      return (await axe.run({runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21aa"]}})).violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}));
    });
    expect(violations,view).toEqual([]);
  };
  await audit("registration");
  await register(page);
  await audit("label");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Find another"}).click();
  await findTestParcel(page);
  await audit("scan");
  await page.getByRole("button",{name:"View movement history"}).click();
  await audit("history dialog");
  await page.getByRole("button",{name:"Close movement history"}).click();
  await page.getByRole("button",{name:"Capture signature"}).click();
  await audit("delivery");
  await page.getByLabel("Received by").fill("Training receiver");
  await page.getByRole("button",{name:"Back to delivery search"}).click();
  await audit("discard draft dialog");
  await page.getByRole("button",{name:"Discard draft"}).click();
  await page.getByRole("button",{name:"Scan QR code"}).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await audit("scanner");
});

test("compact scan icon on movement opens a full-screen dialog and keeps an existing delivery draft on cancel",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:()=>new Promise(()=>{})}));
  await page.goto("/");
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await findTestParcel(page);
  await page.getByLabel("Received by").fill("Demo receiver");
  await touchSignature(page);
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  const scanButton=page.getByRole("button",{name:"Scan QR code"});
  const dialog=page.getByRole("dialog",{name:"Scan parcel QR"});
  await expect(dialog).toBeHidden();
  await scanButton.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button",{name:"Close QR scanner"})).toBeFocused();
  const bounds=await dialog.boundingBox();
  expect(bounds).toMatchObject({x:0,y:0,width:390,height:844});
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(scanButton).toBeFocused();
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await expect(page.getByLabel("Received by")).toHaveValue("Demo receiver");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  for (const [width,height] of [[320,568],[844,390],[1366,900]]){
    await page.setViewportSize({width,height});
    await scanButton.click();
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
    await dialog.getByRole("button",{name:"Close QR scanner"}).click();
  }
});

test("scanner handles torch capability and stops all camera tracks on close",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:async()=>{
      const c=document.createElement("canvas");c.width=320;c.height=240;
      const ctx=c.getContext("2d")!;ctx.fillStyle="#777";ctx.fillRect(0,0,320,240);
      const media=c.captureStream(15);const tr=media.getVideoTracks()[0];
      Object.defineProperty(tr,"getCapabilities",{value:()=>({torch:true})});
      Object.defineProperty(tr,"applyConstraints",{value:async(c:any)=>{(window as any).changedTorch=c.advanced[0].torch}});
      (window as any).track=tr;(window as any).drawFrame=setInterval(()=>ctx.fillRect(0,0,320,240),100);
      return media;
    }});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Scan QR code"}).click();
  await expect(page.getByText("Looking for a QR code")).toBeVisible();
  const torch=page.getByRole("button",{name:"Flashlight"});
  await expect(torch).toBeEnabled();
  await torch.click();
  await expect(torch).toHaveAttribute("aria-pressed","true");
  expect(await page.evaluate(()=>(window as any).changedTorch)).toBe(true);
  await torch.click();
  await expect(torch).toHaveAttribute("aria-pressed","false");
  expect(await page.evaluate(()=>(window as any).changedTorch)).toBe(false);
  await page.getByRole("button",{name:"Close QR scanner"}).click();
  expect(await page.evaluate(()=>(window as any).track.readyState)).toBe("ended");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("two-step registration preserves draft on Back and tab switching and keeps next action visible", async({page})=>{
  await page.goto("/");
  await expect(page.getByText("Step 1 of 2",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Contact details",exact:true})).toBeVisible();
  await expect(page.getByLabel("Parcel description")).toHaveCount(0);
  const next=page.getByRole("button",{name:"Continue",exact:true});
  await expect(next).toBeVisible();
  const firstAction=await next.boundingBox();expect(firstAction!.y+firstAction!.height).toBeLessThan(770);
  await page.getByLabel("Sender name").fill("Test Sender");
  await page.getByLabel("Recipient name").fill("Test Recipient");
  await page.getByLabel("Recipient phone").fill("876 555 1234");
  await next.click();
  await expect(page.getByText("Step 2 of 2",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Shipment details",exact:true})).toBeVisible();
  await page.getByLabel("Parcel description").fill("Training parcel");
  await page.getByLabel("Weight (kg)").fill("2.5");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await expect(page.getByLabel("Sender name")).toHaveValue("Test Sender");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Register parcel",exact:true}).click();
  await expect(page.getByLabel("Recipient name")).toHaveValue("Test Recipient");
  await next.click();
  await expect(page.getByLabel("Parcel description")).toHaveValue("Training parcel");
  await expect(page.getByLabel("Weight (kg)")).toHaveValue("2.5");
  await page.getByRole("button",{name:"Register & generate QR"}).click();
  await expect(page.getByRole("img",{name:/QR code for PIQ-/})).toBeVisible();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.getByText("Step 1 of 2",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Contact details",exact:true})).toBeVisible();
  await expect(page.getByLabel("Sender name")).toHaveValue("");
});

test("mobile keeps history in its own dialog and entirely off the signing screen",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Record movement"})).toHaveCount(0);
  await findTestParcel(page);
  await expect(page.getByLabel("Tracking number",{exact:true})).toBeHidden();
  await expect(page.getByRole("button",{name:"Scan QR code"})).toBeVisible();
  const historyButton=page.getByRole("button",{name:"View movement history"});
  const history=page.getByRole("dialog",{name:"Movement history"});
  await expect(historyButton).toBeVisible();
  await expect(history).toBeHidden();
  await historyButton.click();
  await expect(history).toBeVisible();
  await expect(history.locator(".movement-timeline li")).toHaveCount(4);
  await expect(history.locator(".movement-timeline li").first()).toContainText("Out for delivery");
  await expect(history.locator(".movement-timeline li").last()).toContainText("Registered");
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await expect(historyButton).toBeFocused();
  await historyButton.click();
  await history.getByRole("button",{name:"Close movement history"}).click();
  await expect(history).toBeHidden();
  await page.getByRole("button",{name:"Capture signature"}).click();
  await expect(page.getByRole("button",{name:"View movement history"})).toHaveCount(0);
  await expect(page.locator(".movement-history-dialog")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Find another"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Scan QR code"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"View QR label"})).toHaveCount(0);
  await page.getByLabel("Received by").fill("Demo recipient");
  await touchSignature(page);
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await page.getByRole("button",{name:"Back to delivery search"}).click();
  await page.getByRole("button",{name:"Discard draft"}).click();
  await expect(page.getByLabel("Tracking number",{exact:true})).toBeFocused();
  await expect(page.locator(".parcel-summary")).toHaveCount(0);
  await findTestParcel(page);
  await expect(page.getByLabel("Received by")).toHaveValue("");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeDisabled();
});

test("production UI contains no sample records or demo tools, with clear backend and authorization errors", async({page})=>{
  await page.goto("/");
  await expect(page.getByText(/demo workspace|sample details|use sample parcel|show sample qr/i)).toHaveCount(0);
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await expect(page.getByText(/demo workspace|sample details|use sample parcel|show sample qr/i)).toHaveCount(0);
  const input=page.getByLabel("Tracking number",{exact:true});
  const submit=page.getByRole("button",{name:"Find parcel",exact:true});
  await page.route("**/api/parcels/**",route=>route.fulfill({status:404,contentType:"text/html",body:"Not found"}));
  await input.fill("PIQ-TEST-001");await submit.click();
  await expect(page.getByRole("alert")).toContainText("parcel service is unavailable");
  await expect(page.locator(".parcel-summary")).toHaveCount(0);
  await page.unroute("**/api/parcels/**");
  await page.route("**/api/parcels/**",route=>route.fulfill({status:401,json:{code:"UNAUTHENTICATED"}}));
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("sign in to your staff account");
  await page.unroute("**/api/parcels/**");
  await page.route("**/api/parcels/**",route=>route.fulfill({status:403,json:{code:"FORBIDDEN"}}));
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("do not have permission");
  await page.unroute("**/api/parcels/**");
  await page.route("**/api/parcels/**",route=>route.fulfill({status:200,json:{trackingNumber:"MALFORMED"}}));
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("unexpected response");
  await expect(page.locator(".parcel-summary")).toHaveCount(0);
});


test("changing parcels from another tab cannot silently discard an unfinished signature", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await findTestParcel(page);
  await page.getByLabel("Received by").fill("Original recipient");
  await touchSignature(page);
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Find another"}).click();
  const dialog = page.getByRole("dialog",{name:"Discard delivery draft?"});
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".parcel-summary .tracking")).toHaveText("PIQ-TEST-001");
  await page.getByRole("button",{name:"Proof of delivery",exact:true}).click();
  await expect(page.getByLabel("Received by")).toHaveValue("Original recipient");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeEnabled();
  await page.getByRole("button",{name:"Scan & move",exact:true}).click();
  await page.getByRole("button",{name:"Find another"}).click();
  await dialog.getByRole("button",{name:"Discard draft"}).click();
  await expect(page.getByLabel("Tracking number",{exact:true})).toBeFocused();
  await findTestParcel(page);
  await page.getByRole("button",{name:"Capture signature"}).click();
  await expect(page.getByLabel("Received by")).toHaveValue("");
  await expect(page.getByRole("button",{name:"Confirm delivery"})).toBeDisabled();
});
