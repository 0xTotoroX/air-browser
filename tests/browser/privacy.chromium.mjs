// [INPUT] 已构建的 Air、独立 Chromium、离线虚构站点。
// [OUTPUT] 首段脚本读数、跨站隔离、时区恢复、四档 WebRTC 与控制权回读。
// [POS] 仅临时配置预授网站和隐私权限。不连接日常浏览器。
// [PROTOCOL] 在目标浏览器另验真实授权弹窗；不要将测试预授权写入产品。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const {chromium}=createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"air-privacy-"));
const ext=path.join(dir,"air");
const root=fileURLToPath(new URL("../../build/browser/",import.meta.url));
fs.cpSync(root,ext,{recursive:true});
const file=path.join(ext,"manifest.json");
const mf=JSON.parse(fs.readFileSync(file));
assert(mf.optional_permissions.includes("privacy") && !mf.permissions.includes("privacy"));
mf.optional_permissions=mf.optional_permissions.filter(p=>p!=="privacy");
mf.permissions.push("privacy");
mf.host_permissions=["https://*/*","http://*/*"];
fs.writeFileSync(file,JSON.stringify(mf));
const ctx=await chromium.launchPersistentContext(path.join(dir,"profile"),{
  headless:true,channel:"chromium",executablePath:process.env.AIR_VIDEO_CHROMIUM,
  args:["--disable-extensions-except="+ext,"--load-extension="+ext,"--disable-sync",
    "--disable-background-networking","--no-first-run","--host-resolver-rules=MAP * ~NOTFOUND"],
  timezoneId:"Asia/Shanghai",viewport:{width:1050,height:850},timeout:15000,
});
try {
  ctx.setDefaultTimeout(4200);
  const errors=[];
  ctx.on("page",page=>page.on("pageerror",e=>errors.push(e.message)));
  await ctx.route(/^https?:/,route=>route.fulfill({contentType:"text/html",body:
    '<!doctype html><script>window.first=new Intl.DateTimeFormat().resolvedOptions().timeZone</script><p>test</p>'}));
  const worker=ctx.serviceWorkers().find(w=>w.url().endsWith("/background.js")) ||
    await ctx.waitForEvent("serviceworker",{predicate:w=>w.url().endsWith("/background.js"),timeout:6500});
  const base=worker.url().replace("background.js","options.html");
  const page=await ctx.newPage();
  const opts=await ctx.newPage();
  opts.on("pageerror",e=>console.error("options",e.message));
  await opts.goto(base+"#privacy");
  const label=name=>opts.getByLabel(name,{exact:true});
  const storage=key=>opts.evaluate(async k=>(await chrome.storage.local.get(k))[k],key);
  const settle=async()=> {
    await opts.waitForFunction(()=>!document.querySelector(".pending") && !document.querySelector("[aria-busy]"));
    const msg=await opts.locator("#notice").innerText();
    if (msg && await opts.locator("#notice").isVisible()) throw Error(msg);
  };
  const rtc=()=>opts.evaluate(()=>chrome.privacy.network.webRTCIPHandlingPolicy.get({}));
  const before=await rtc();
  assert.equal(await label("WebRTC 网络控制").isChecked(),false);
  await label("WebRTC 网络控制").click();
  await opts.waitForFunction(()=>document.body.innerText.includes("已生效"));
  for (const value of ["default","default_public_and_private_interfaces","default_public_interface_only","disable_non_proxied_udp"]) {
    await label("网络策略").selectOption(value);
    await opts.waitForFunction(async v=>(await chrome.storage.local.get("air.webrtc.v1"))["air.webrtc.v1"]?.selected===v,value);
    await settle();
    const status=await rtc();
    assert.equal(status.levelOfControl,"controlled_by_this_extension");
    assert.equal(status.value,value);
  }
  console.log("WebRTC × 4 verified");
  const key="air.timezone.v1";
  const waitConfig=async fn=>{await opts.waitForFunction(fn);await settle();};
  await label("网页时区").click();
  await label("默认时区").waitFor();
  await settle();
  await label("默认时区").fill("America/Los_Angeles");
  await label("默认时区").press("Enter");
  await waitConfig(async()=>(await chrome.storage.local.get("air.timezone.v1"))["air.timezone.v1"]?.defaultZone==="America/Los_Angeles");
  const add=async (host,mode,zone)=>{
    await label("网站地址").fill(host);
    await label("网站时区规则").selectOption(mode);
    if (zone) await label("网站时区").fill(zone);
    await label("保存网站规则").click();
    await opts.waitForFunction(host=>document.querySelector('[aria-label="移除 https://'+host+'"]') || !document.querySelector("#notice").hidden,host);
    await settle();
  };
  await add("article.test","default");
  await add("journal.test","custom","Asia/Tokyo");
  await add("outside.test","exclude");
  async function check(host,zone) {
    await page.goto("https://"+host+"/");
    assert.equal(await page.evaluate(()=>window.first),zone,host+" first");
    assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),zone,host+" after load");
  }
  await check("outside.test","Asia/Shanghai");
  await check("sub.article.test","Asia/Shanghai");
  await check("journal.test","Asia/Tokyo");
  await check("article.test","America/Los_Angeles");
  const times=await page.evaluate(()=>{
    const day=new Date(2026,2,8,1,30);
    day.setHours(2);
    const capture=iso=>{
      const d=new Date(iso);
      return [d.getHours(),d.getTimezoneOffset(),d.toISOString()===iso];
    };
    return [
      capture("2026-01-15T12:00:00.000Z"),capture("2026-07-15T12:00:00.000Z"),
      capture("2026-03-08T09:59:00.000Z"),capture("2026-03-08T10:00:00.000Z"),
      new Date("2026-11-01T01:30:00").toISOString(),day.toISOString(),
      new Date(2026,6,1,12).getHours(),new Date("2026-07-01").toISOString(),
      new Intl.DateTimeFormat("en",{timeZone:"Asia/Tokyo"}).resolvedOptions().timeZone,
      new Date("2026-07-01T12:00Z").toLocaleTimeString("en-GB",{hour12:false}),
      globalThis.Temporal?.Now.timeZoneId()??window.first,
    ];
  });
  assert.deepEqual(times,[[4,480,true],[5,420,true],[1,480,true],[3,420,true],
    "2026-11-01T08:30:00.000Z","2026-03-08T10:30:00.000Z",12,"2026-07-01T00:00:00.000Z","Asia/Tokyo","05:00:00","America/Los_Angeles"]);
  const id=await opts.evaluate(async()=> (await chrome.tabs.query({url:"https://article.test/*"}))[0].id);
  await opts.goto(base+"?sourceTab="+id+"&site=https%3A%2F%2Farticle.test%2F*#privacy");
  await opts.getByText("网页读到 America/Los_Angeles").waitFor();
  const shots=process.env.AIR_TEST_SHOTS;
  for (const [width,colorScheme] of [[1050,"light"],[380,"dark"]]) {
    await opts.setViewportSize({width,height:850});
    await opts.emulateMedia({colorScheme});
    assert(await opts.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if (shots) await opts.screenshot({path:path.join(shots,"network-"+colorScheme+".png"),fullPage:true});
  }
  await label("应用范围").selectOption("all");
  await waitConfig(async()=>(await chrome.storage.local.get("air.timezone.v1"))["air.timezone.v1"].everywhere);
  await check("other.test","America/Los_Angeles");
  await check("outside.test","Asia/Shanghai");
  await check("journal.test","Asia/Tokyo");
  await label("网页时区").click();
  await waitConfig(async()=>!(await chrome.storage.local.get("air.timezone.v1"))["air.timezone.v1"].enabled);
  await page.waitForFunction(()=>new Intl.DateTimeFormat().resolvedOptions().timeZone==="Asia/Shanghai");
  assert.equal((await rtc()).levelOfControl,"controlled_by_this_extension");
  await check("article.test","Asia/Shanghai");
  await label("WebRTC 网络控制").click();
  await waitConfig(async()=>!(await chrome.storage.local.get("air.webrtc.v1"))["air.webrtc.v1"].enabled);
  assert.equal((await rtc()).value,before.value);
  assert.equal((await rtc()).levelOfControl,before.levelOfControl);
  assert.equal((await storage(key)).rules["https://journal.test/*"],"Asia/Tokyo");
  assert.deepEqual(errors,[]);
  console.log("Verified first script, DST gap/fold, rule scopes, actual page, narrow/dark, release");
} catch(e) {
  console.error(await ctx.pages().find(p=>p.url().includes("options.html"))?.locator("body").innerText({timeout:900}).catch(()=>null));
  throw e;
} finally {
  await ctx.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
