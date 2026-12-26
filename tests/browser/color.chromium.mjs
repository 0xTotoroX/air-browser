// [INPUT] 与网页工具共用的隔离浏览器、模拟网页、临时扩展权限。
// [OUTPUT] 配色选择、实际像素、阅读和原网页的独立恢复、跨标签与关闭回归。
// [POS] 通过 tools.chromium.mjs --color 运行，检查真实点击和屏幕绘制。
// [PROTOCOL] 只对合成页面采样。禁用整个扩展仅在独立的临时资料中进行。
import assert from "node:assert/strict";

async function pixels(page, points) {
  const png=await page.screenshot();
  return page.evaluate(async([bytes,positions])=>{
    const blob=new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:"image/png"});
    const bitmap=await createImageBitmap(blob);
    const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext("2d");
    ctx.drawImage(bitmap,0,0);
    return positions.map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data.slice(0,3)));
  },[png.toString("base64"),points]);
}

export async function testColors({context,web,options,worker,origin,second,base,openPopup,closePopup,
  waitPanel,panelItem,clickPopup,toggle,until,set,shot,errors}) {
  const rootFilter=page=>page.evaluate(()=>getComputedStyle(document.documentElement).filter);
  const graphite=(page,on=true)=>page.waitForFunction(on=>{
    const root=getComputedStyle(document.documentElement);
    return (root.backgroundColor==="rgb(31, 31, 32)" && root.filter==="none")===on;
  },on);
  const registered=()=>worker.evaluate(async()=>(await chrome.scripting.getRegisteredContentScripts({ids:["air-color"]})).length);
  const pick=async mode=>{
    const key='[data-color="'+mode+'"]';
    await clickPopup(key);
    await until(async()=>(await panelItem(key))?.pressed==="true" && !await panelItem(".shades[aria-busy]"),mode);
  };
  for (const id of ["reader","outline","image-preview","color"]) await set(id,true);
  await options.goto(base+"options.html#keys");
  await options.getByText("网页配色",{exact:true}).waitFor();
  assert(await options.evaluate(async()=>(await chrome.commands.getAll()).some(c=>c.name==="color")));
  await options.goto(base+"options.html#font");
  await options.getByLabel("主题",{exact:true}).selectOption("paper");
  await options.waitForSelector(".preview[data-theme=paper]");
  assert.equal(await registered(),0);
  await web.bringToFront();
  await web.evaluate(()=>scrollTo(0,260));
  const position=await web.evaluate(()=>scrollY);
  await openPopup();
  await waitPanel('[data-color="original"][aria-pressed=true]');
  await web.keyboard.press("Tab");
  await pick("dark");
  await graphite(web);
  assert.deepEqual(await pixels(web,[[18,140]]),[[31,31,32]],"透明页面使用首页的深灰底");
  await shot("01-dark");
  await clickPopup('[data-tool="reader"]');
  const reader=web.locator("[data-air-reader]");
  const scroll=reader.locator(".scroll");
  await reader.locator('dialog[data-theme="paper"] [data-air-outline] nav').waitFor();
  await graphite(web,false);
  await scroll.evaluate(e=>e.scrollTop=310);
  const before=await scroll.evaluate(e=>e.scrollTop);
  assert(before>0);
  await openPopup();
  await waitPanel('[data-color="paper"][aria-pressed=true]');
  await shot("02-paper");
  await pick("dark");
  await reader.locator('dialog[data-theme="dark"]').waitFor();
  assert.equal(await reader.locator("dialog").evaluate(d=>getComputedStyle(d).backgroundColor),"rgb(31, 31, 32)");
  assert.equal(await scroll.evaluate(e=>e.scrollTop),before);
  await pick("system");
  await pick("light");
  await reader.locator('dialog[data-theme="light"]').waitFor();
  assert.equal(await rootFilter(web),"none");
  await closePopup();
  assert.equal(await reader.count(),1);
  await web.keyboard.press("Escape");
  await reader.waitFor({state:"detached"});
  await graphite(web);
  assert.equal(await web.evaluate(()=>scrollY),position);
  await toggle("reader");
  await reader.locator('dialog[data-theme="light"]').waitFor();
  await reader.getByRole("button",{name:"关闭阅读模式"}).click();
  await graphite(web);
  await openPopup();
  await waitPanel('[data-color="dark"][aria-pressed=true]');
  await pick("original");
  await graphite(web,false);
  await closePopup();
  assert.equal(await web.evaluate(()=>document.adoptedStyleSheets.length),0);
  assert.equal(await registered(),0);
  console.log("通过 · 原网页深色 → 纸张阅读 → 切换阅读主题 → 恢复网页、滚动位置和原始样式");

  // 混色新闻页：原本暗的页头、品牌色、带权重的正文及滚动追加项分别验收。
  await web.goto(origin+"/blank");
  await web.evaluate(()=>{
    const style=document.createElement("style");
    style.textContent=`
      body{margin:0;background:#fff;color:#222}
      header{background:#1a1a1a;color:white;padding:25px}
      .brand{display:block;background:#d22222;width:100px;height:36px}
      section{padding:20px;background:#fafafa}
      #list a{color:oklch(43.9% 0 0)!important}
      .time{color:red}
      .button{background:oklch(57.7% .245 27.325);color:#fff;border:0;width:144px;height:46px}
      .more{margin-top:3600px;color:#333;background:white;padding:34px}
    `;
    document.head.append(style);
    document.body.innerHTML='<header><div class="brand"></div></header>'+
      '<section><button class="button">搜索</button></section>'+
      '<div id="list"><a>标题</a><span class="time">时间</span></div>'+
      '<div class="more">下一屏</div>';
  });
  const spots=[[15,8],[40,38],[30,125],[50,95],[18,344]];
  const source=await pixels(web,spots);
  assert.deepEqual(source.slice(0,2),[[26,26,26],[210,34,34]]);
  await openPopup();
  await pick("dark");
  await closePopup();
  const rendered=await pixels(web,spots);
  assert.deepEqual(rendered.slice(0,3),source.slice(0,3),"页头、站标和品牌按钮保留原始像素");
  assert.deepEqual(rendered.slice(3),[[44,44,49],[31,31,32]]);
  const colors=await web.evaluate(()=>{
    const ctx=new OffscreenCanvas(1,1).getContext("2d");
    return ["#list a",".time"].map(selector=>{
      ctx.fillStyle=getComputedStyle(document.querySelector(selector)).color;
      ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data].slice(0,3);
    });
  });
  assert(colors[0].every(n=>n>200),"高权重灰色标题应可读");
  assert(colors[1][0]>colors[1][1] && colors[1][1]===colors[1][2],"时间保留红色色相");
  await web.evaluate(()=>{
    const extra=document.createElement("div");
    extra.id="extra";
    extra.textContent="新消息";
    extra.style.cssText="background: white; color: black;";
    document.querySelector("#list").append(extra);
  });
  await web.waitForFunction(()=>getComputedStyle(document.querySelector("#extra")).backgroundColor==="rgb(31, 31, 32)");
  await web.evaluate(()=>{document.querySelector("#extra").style.backgroundColor="rgb(22, 108, 238)";});
  await web.waitForFunction(()=>getComputedStyle(document.querySelector("#extra")).backgroundColor==="rgb(22, 108, 238)");
  await web.evaluate(()=>{document.querySelector("#extra").style.backgroundColor="white";});
  await web.waitForFunction(()=>getComputedStyle(document.querySelector("#extra")).backgroundColor==="rgb(31, 31, 32)");
  await web.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  await web.waitForFunction(()=>getComputedStyle(document.querySelector(".more")).backgroundColor==="rgb(31, 31, 32)");
  await web.evaluate(()=>scrollTo(0,0));
  await openPopup();
  await pick("original");
  await closePopup();
  assert.deepEqual(await pixels(web,spots),source);
  assert.equal(await web.locator("[data-air-tone]").count(),0);
  assert.equal(await web.evaluate(()=>document.adoptedStyleSheets.length),0);
  console.log("通过 · 首页深灰、卡片层级、暗顶栏、彩色按钮、动态内容、滚动和恢复");

  await web.goto(origin+"/images");
  await web.evaluate(()=>{
    const style=document.createElement("style");
    style.textContent="body{background:#fafafa;color:#111}html.night body{background:#101010;color:#eee}";
    document.head.append(style);
    const canvas=document.createElement("canvas");
    canvas.width=140;canvas.height=70;
    canvas.style.cssText="position:fixed;top:200px;left:80px";
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="red";ctx.fillRect(0,0,70,70);
    ctx.fillStyle="blue";ctx.fillRect(70,0,70,70);
    document.body.append(canvas);
  });
  await web.locator("img").first().evaluate(img=>img.decode());
  const coords=[[92,90],[260,90],[90,210],[190,210],[20,350]];
  const initial=await pixels(web,coords);
  assert.deepEqual(initial.slice(2,4),[[255,0,0],[0,0,255]]);
  await openPopup();
  await pick("dark");
  const dark=await pixels(web,coords);
  assert.deepEqual(dark.slice(0,4),initial.slice(0,4),"图片和高饱和画布应保留原色");
  assert.deepEqual(dark[4],[31,31,32]);
  await web.evaluate(()=>{
    document.body.style.transition="background-color 160ms linear";
    getComputedStyle(document.body).backgroundColor;
    document.documentElement.classList.add("night");
  });
  await web.waitForFunction(()=>getComputedStyle(document.body).color==="rgb(238, 238, 238)");
  await graphite(web);
  assert.equal(await web.evaluate(()=>getComputedStyle(document.body).backgroundColor),"rgb(31, 31, 32)");
  await pick("light");
  await web.waitForFunction(()=>getComputedStyle(document.documentElement).filter.includes("invert") &&
    getComputedStyle(document.body).backgroundColor==="rgb(16, 16, 16)");
  assert.deepEqual((await pixels(web,coords))[4],[239,239,239]);
  await web.evaluate(()=>{
    document.body.style.transition="none";
    document.documentElement.classList.remove("night");
  });
  await web.waitForFunction(()=>getComputedStyle(document.documentElement).filter==="none");
  await pick("dark");
  await closePopup();
  await web.evaluate(()=>{
    const image=document.querySelector("img").cloneNode();
    image.id="late-image";document.body.append(image);
  });
  await web.locator("#late-image").evaluate(image=>image.decode());
  assert.equal(await web.locator("#late-image").evaluate(image=>getComputedStyle(image).filter),"none");
  assert.deepEqual((await pixels(web,[[410,90]]))[0],initial[0]);
  await toggle("image-preview");
  await closePopup();
  await web.locator("img").first().hover();
  const preview=web.locator("[data-air-preview]");
  await preview.waitFor();
  const rect=await preview.boundingBox();
  assert.deepEqual((await pixels(web,[[rect.x+80,rect.y+60]]))[0],initial[0],"悬停预览颜色");
  await web.mouse.move(5,5);
  await preview.waitFor({state:"detached"});
  await web.emulateMedia({forcedColors:"active"});
  await graphite(web,false);
  await web.emulateMedia({forcedColors:"none"});
  await graphite(web);
  await web.evaluate(()=>{
    const photo=document.createElement("div");
    photo.style.cssText="position:fixed;left:70px;top:310px;width:100px;height:90px;background:url(/one.svg)";
    document.body.append(photo);
    const marker=document.createElement("img");
    marker.src="/two.svg";
    marker.style.filter="blur(4px)";
    marker.id="private";
    document.body.append(marker);
    const sheet=new CSSStyleSheet();
    sheet.replaceSync("body {--fixture-marker: saved;}");
    document.adoptedStyleSheets.push(sheet);
  });
  await until(async()=>(await pixels(web,[[89,330]]))[0].join()===initial[0].join(),"行内背景图片");
  assert.equal(await web.locator("#private").evaluate(e=>getComputedStyle(e).filter),"blur(4px)");
  await openPopup();
  await pick("original");
  await closePopup();
  assert.deepEqual(await web.evaluate(()=>[document.adoptedStyleSheets.length,getComputedStyle(document.body).getPropertyValue("--fixture-marker").trim()]),[1,"saved"]);
  await web.goto(origin+"/video");
  await web.waitForFunction(()=>document.querySelector("video").readyState>=2);
  assert.equal(await rootFilter(web),"none","本页配色不能自动应用到下一页");
  const samples=[[30,45],[105,115],[236,144],[390,80]];
  await web.mouse.move(700,410);
  const video=await (async()=>{
    let frame;
    await until(async()=>{
      frame=await pixels(web,samples);
      return frame.some(rgb=>Math.max(...rgb)-Math.min(...rgb)>90);
    },"视频已绘制第一帧");
    return frame;
  })();
  await openPopup();
  await pick("dark");
  await closePopup();
  const media=await pixels(web,samples);
  assert(media.every((pixel,i)=>pixel.every((n,j)=>Math.abs(n-video[i][j])<=2)),JSON.stringify({video,media}));
  console.log("通过 · 明暗识别、动态换肤、原色图片、画布、图片预览与视频采样");

  await web.goto(origin+"/article");
  await options.bringToFront();
  await options.goto(base+"options.html#sites");
  const globalSwitch=options.locator('[data-scope="color"] input');
  await globalSwitch.waitFor();
  assert.equal(await globalSwitch.count(),1);
  await globalSwitch.check();
  await until(async()=>await options.evaluate(async()=>
    (await chrome.storage.local.get("air.tools.color.v1"))["air.tools.color.v1"].sites.length===2),"全站持久化");
  assert.equal(await registered(),0);
  const other=await context.newPage();
  await other.goto(second+"/article");
  await openPopup();
  await pick("dark");
  await until(async()=>await registered()===1,"全站登记");
  await graphite(web);
  await other.bringToFront();
  await graphite(other);
  await other.reload();
  await graphite(other);
  await other.close();
  await web.bringToFront();
  await web.reload();
  await graphite(web);
  await web.setViewportSize({width:250,height:510});
  await web.emulateMedia({colorScheme:"dark"});
  await openPopup();
  await waitPanel('[data-color="dark"][aria-pressed=true]');
  await shot("03-narrow");
  await pick("light");
  await graphite(web,false);
  await pick("original");
  await until(async()=>await registered()===0,"选择原始后不再自动运行");
  await pick("dark");
  await graphite(web);
  await closePopup();
  await set("color",false);
  await web.bringToFront();
  await graphite(web,false);
  await until(async()=>await registered()===0,"停用配色");
  await set("color",true);
  await web.bringToFront();
  await graphite(web);
  await options.bringToFront();
  await options.goto(base+"options.html#sites");
  await globalSwitch.uncheck();
  await until(async()=>await registered()===0,"撤回全站范围");
  await web.bringToFront();
  await graphite(web,false);
  await openPopup();
  await pick("dark");
  await closePopup();
  await graphite(web);
  await options.bringToFront();
  await options.goto("chrome://extensions/");
  const card=options.locator("extensions-item").filter({hasText:"Air"});
  assert.equal(await card.count(),1);
  await card.locator("#enableToggle").click();
  await web.bringToFront();
  await graphite(web,false);
  assert.deepEqual(errors,[]);
  console.log("通过 · 全站沿用、跨标签和刷新、窄窗深色、原始与停用无残留");
}
