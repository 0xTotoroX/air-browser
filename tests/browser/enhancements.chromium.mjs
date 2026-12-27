// [INPUT] 浏览器构建目录、临时资料和无网络的三站合成文档
// [OUTPUT] 从真实选项开关到样式、动态内容、退出还原与重启后的回读
// [ROLE] 网站增强的隔离宿主验收，不依赖私人账号
// [PROTOCOL] 仅在临时副本预授权限，拦截所有网页请求，不打开日常资料
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const {chromium}=createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT||"playwright");
const root=fileURLToPath(new URL("../../build/browser/",import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"air-enhance-"));
const ext=path.join(temp,"extension");
const dir=process.env.AIR_TEST_SHOTS;
const it='<div id="top"><div class="fl">导航</div><div class="fr"><div id="toplogin">登录</div></div></div>'+
  '<div id="nav"><div class="fr"><div class="search"><input><button>找</button></div></div></div>'+
  '<div id="news"><div class="fl">侧栏</div><div id="nnews"><div class="t-b sel">'+
  '<ul class="nl"><li><a href="/1/123/456.htm">一条新闻</a><i>时间</i></li></ul>'.repeat(4)+
  '</div><div id="n-p"><i>1</i><i>2</i></div></div></div>'+
  '<div id="cp" class="bb"><h2>测评</h2><a href="/labs/">查看更多</a></div><div class="bl bb"><h2>手机</h2></div>'+
  '<div id="side_func"><a id="gocomm">评论</a><a id="gotop" style="display:none">顶部</a></div>'+
  '<div id="dt"><div class="fl">原文</div><div class="fr">广告</div></div>';
const yt='<style>body{margin:0}ytd-rich-grid-renderer{display:block} #contents{display:flex;flex-wrap:wrap}ytd-rich-item-renderer{display:block;height:120px;width:30%}</style>'+
  '<ytd-browse page-subtype="home"><ytd-rich-grid-renderer style="--ytd-rich-grid-items-per-row:3"><div id="contents">'+
  '<ytd-rich-item-renderer><span id="avatar-link">头像</span><a href="/watch?v=1">视频</a></ytd-rich-item-renderer>'.repeat(10)+
  '<ytd-rich-item-renderer id="short"><a id="thumbnail" href="/shorts/1">短视频</a></ytd-rich-item-renderer>'+
  '</div></ytd-rich-grid-renderer></ytd-browse><video muted></video>';
const x='<style>body{margin:0}.layout{display:grid;grid-template-columns:auto 1fr}main{max-width:600px}.feed{display:grid;grid-template-columns:600px 1fr}</style>'+
  '<div class="layout"><div><div><div data-rail-overflow><nav><a href="/home">首页</a><a href="/i/premium">会员</a></nav></div></div></div>'+
  '<div class="feed"><main class="max-w-(--x-main-column-width)"><article id="ordinary">动态<button data-engagement-action="like"><span dir="ltr">1</span></button></article>'+
  '<li data-index="1"><article><div data-ad-id="a">推广</div></article></li><a href="/i/flow/topics_selector">话题</a></main>'+
  '<aside><div><div><div><form role="search"><input></form></div><section>推荐</section></div></div></aside></div></div>'+
  '<div data-slot="xds-dock-window" data-closed><div data-slot="xds-dock-launcher"><svg data-icon="icon-logo-grok"></svg></div></div>';
const oldX='<main role="main"><div data-testid="primaryColumn"><div data-testid="placementTracking"><article>推广</article></div>'+
  '<article>普通内容</article></div><div data-testid="sidebarColumn"><section role="region">趋势</section></div></main>';
let context,opts,base;
const errors=[];
const input=id=>opts.locator('[data-website="'+id+'"] input').first();
const count=async()=>opts.evaluate(async()=>(await chrome.scripting.getRegisteredContentScripts()).filter(s=>s.id.startsWith("air-web-")).length);
const wait=async(fn)=>{const end=Date.now()+9000;do {if(await fn())return;await new Promise(r=>setTimeout(r,60));}while(Date.now()<end);throw Error("超时 "+String(fn))};
const registered=id=>opts.evaluate(async id=>(await chrome.scripting.getRegisteredContentScripts({ids:["air-web-"+id]})).length===1,id);
async function start() {
  context=await chromium.launchPersistentContext(path.join(temp,"profile"),{
    headless:true,executablePath:process.env.AIR_VIDEO_CHROMIUM,ignoreDefaultArgs:["--disable-extensions"],
    args:["--no-first-run","--no-default-browser-check","--disable-sync","--disable-background-networking",
      "--disable-component-update","--host-resolver-rules=MAP * ~NOTFOUND","--load-extension="+ext,"--disable-extensions-except="+ext],
    viewport:{width:1360,height:850},
  });
  context.setDefaultTimeout(9000);
  context.on("weberror",e=>errors.push(e.error().message));
  await context.route(/^https?:/,route=>{
    const url=new URL(route.request().url());
    const doc=url.hostname==="www.ithome.com"?it:url.hostname==="www.youtube.com"?yt:url.hostname==="x.com"?x:url.hostname==="twitter.com"?oldX:"<main>测试</main>";
    return route.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><html data-app-version="test"><body>'+doc+'</body></html>'});
  });
  const isAir=w=>w.url().endsWith("/background.js");
  const worker=context.serviceWorkers().find(isAir)??await context.waitForEvent("serviceworker",{predicate:isAir});
  base=worker.url().replace("background.js","");
  opts=context.pages()[0]||await context.newPage();
  await opts.goto(base+"options.html#enhancements");
  await input("ithome").waitFor();
}
async function open(url) {
  const tab=await context.newPage();
  await tab.goto(url);
  return tab;
}
async function enable(id,on=true) {
  await opts.bringToFront();
  await input(id).setChecked(on);
  await wait(async()=>await registered(id)===on);
  await wait(async()=>await opts.locator('[data-website="'+id+'"] .line').count()>1===on);
  assert.equal(await opts.locator("#notice").isVisible(),false);
}
try {
  fs.cpSync(root,ext,{recursive:true});
  const mfFile=path.join(ext,"manifest.json"),mf=JSON.parse(fs.readFileSync(mfFile));
  assert.equal(mf.host_permissions,undefined);
  mf.host_permissions=["https://*/*"];
  fs.writeFileSync(mfFile,JSON.stringify(mf));
  await start();
  assert.equal(await count(),0);
  const itTab=await open("https://www.ithome.com/");
  const ytTab=await open("https://www.youtube.com/");
  const xTab=await open("https://x.com/home");
  const untouched=await open("https://unrelated.test/");
  await enable("ithome");
  await itTab.locator("#news > .fl").waitFor({state:"hidden"});
  await itTab.locator("#gotop").evaluate(el=>el.style.display="block");
  for (const selector of ["#gotop","#cp"]) assert(await itTab.locator(selector).isHidden());
  for (const selector of ["#gocomm","#n-p i:last-child","#cp + .bl"]) assert(await itTab.locator(selector).isVisible());
  assert.equal(await itTab.locator("#toplogin").isVisible(),true);
  assert.equal(await itTab.locator(".nl a").first().textContent(),"一条新闻");
  assert.equal(await ytTab.evaluate(()=>document.adoptedStyleSheets.length),0);
  const layout=()=>itTab.locator(".nl").evaluateAll(nodes=>nodes.map(n=>n.offsetTop));
  const rows=await layout();
  assert.equal(rows[0],rows[1]);
  await itTab.setViewportSize({width:700,height:680});
  assert.notEqual(...(await layout()).slice(0,2));
  await itTab.evaluate(()=>history.pushState({},"","/1/123/456.htm"));
  await itTab.locator("#dt>.fr").waitFor({state:"hidden"});
  assert(await itTab.locator("#news>.fl").isVisible());
  for (const selector of ["#gotop","#cp"]) assert(await itTab.locator(selector).isVisible());
  await itTab.evaluate(()=>history.pushState({},"","/"));
  await itTab.locator("#cp").waitFor({state:"hidden"});
  assert(await itTab.locator("#dt>.fr").isVisible());
  await enable("ithome",false);
  for (const selector of ["#gotop","#cp","#news>.fl"]) await itTab.locator(selector).waitFor();
  console.log("通过 · 首页隐藏顶部和测评、保留分页和手机栏，双栏、单栏、文章路由与停用还原");
  await enable("youtube");
  await ytTab.bringToFront();
  const cols=()=>ytTab.evaluate(()=>{const items=[...document.querySelectorAll("ytd-rich-item-renderer")];return items.filter(e=>e.offsetTop===items[0].offsetTop && e.offsetWidth).length;});
  await wait(async()=>await cols()===4);
  assert(!await ytTab.locator("#short").isVisible());
  assert(!await ytTab.locator("#avatar-link").first().isVisible());
  for (const [width,num] of [[740,3],[540,2],[1300,4]]) {
    await ytTab.setViewportSize({width,height:700});
    await wait(async()=>await cols()===num);
  }
  await opts.getByLabel("YouTube · 首页与订阅每行视频").selectOption("5");
  await wait(async()=>await cols()===5);
  await ytTab.evaluate(()=>history.pushState({},"","/shorts/1"));
  await ytTab.locator("#short").waitFor();
  await ytTab.evaluate(()=>history.pushState({},"","/"));
  await ytTab.locator("#short").waitFor({state:"hidden"});
  await enable("youtube",false);
  await ytTab.locator("#short").waitFor();
  assert.equal(await ytTab.evaluate(()=>document.querySelector("ytd-rich-grid-renderer").style.getPropertyValue("--ytd-rich-grid-items-per-row")),"3");
  console.log("通过 · 视频四、三、二列变化，立即改列数，Shorts 专页和停用还原");
  await enable("x");
  await xTab.bringToFront();
  const width=()=>xTab.locator("main").evaluate(e=>e.getBoundingClientRect().width);
  await wait(async()=>await width()===700);
  assert.equal(await xTab.locator("aside section").isVisible(),false);
  assert(await xTab.locator('form[role="search"] input').isVisible());
  assert(await xTab.locator('#ordinary').isVisible());
  assert(!await xTab.locator('nav a[href="/i/premium"]').isVisible());
  assert(!await xTab.locator('[data-slot="xds-dock-window"]').isVisible());
  await xTab.evaluate(()=>document.querySelector('[data-slot="xds-dock-window"]').removeAttribute("data-closed"));
  assert(await xTab.locator('[data-slot="xds-dock-window"]').isVisible());
  assert(!await xTab.locator("li[data-index]").isVisible());
  await xTab.evaluate(()=>document.querySelector("main").insertAdjacentHTML("beforeend",'<article data-promoted="true">追加</article>'));
  assert(!await xTab.locator("[data-promoted]").isVisible());
  await opts.getByLabel("X · 隐藏回复、转发和点赞数").check();
  await xTab.locator("#ordinary span").waitFor({state:"hidden"});
  assert(await xTab.locator("#ordinary button").isVisible());
  const legacy=await open("https://twitter.com/home");
  await legacy.locator('[data-testid="placementTracking"] article').waitFor({state:"hidden"});
  assert(await legacy.locator('[data-testid="primaryColumn"] > article').isVisible());
  await xTab.evaluate(()=>history.pushState({},"","/search?q=test"));
  await xTab.locator("aside section").waitFor();
  await xTab.evaluate(()=>history.back());
  await xTab.locator("aside section").waitFor({state:"hidden"});
  assert.equal(await untouched.evaluate(()=>document.adoptedStyleSheets.length),0);
  await enable("x",false);
  await xTab.locator("aside section").waitFor();
  console.log("通过 · X 两种结构、搜索、普通内容保留、追加推广、已打开的抽屉和非目标网站");
  for (const id of ["ithome","youtube","x"]) await enable(id);
  await opts.setViewportSize({width:375,height:810});
  await opts.emulateMedia({colorScheme:"dark"});
  assert(await opts.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (dir) await opts.screenshot({path:path.join(dir,"settings-narrow.png"),fullPage:true});
  await context.close();
  await start();
  await wait(async()=>await count()===3);
  assert.equal(await opts.getByLabel("YouTube · 首页与订阅每行视频").inputValue(),"5");
  const resumed=await open("https://www.youtube.com/");
  await resumed.waitForFunction(()=>getComputedStyle(document.querySelector("ytd-rich-grid-renderer")).getPropertyValue("--ytd-rich-grid-items-per-row")==="5");
  assert.deepEqual(errors,[]);
  console.log("通过 · 窄屏深色、重新启动后保留选项及实际注册");
} finally {
  await context?.close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
}
