import {defineConfig} from "@playwright/test";
export default defineConfig({
  testDir:"./tests",timeout:30000,workers:1,
  use:{baseURL:"http://127.0.0.1:4173",viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    launchOptions:{executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox"]}},
  webServer:{command:"npm run preview -- --host 127.0.0.1 --port 4173",url:"http://127.0.0.1:4173",reuseExistingServer:false,timeout:20000},
  reporter:"list"
});
