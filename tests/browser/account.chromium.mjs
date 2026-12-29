// [INPUT] 两种 X 页面、合成账号与公开回复、隔离的 Chromium 和实际 Air 浏览器构建
// [OUTPUT] 验证账号取样与评分、上文对照、跨账号模板、新关注保护、交互、会话与停用清理
// [ROLE] 浏览器不登录，网络只用合成页面，测试不触发原生关注或屏蔽
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "air-account-")),
  ext = path.join(tmp, "extension"),
  shots = process.env.AIR_TEST_SHOTS;
const errors = [],
  external = [];
let ctx;
const origin = "https://x.com/";
const when = Date.UTC(2026, 0, 20, 8),
  id = (n) => String((BigInt(when + n * 1000) - 1288834974657n) << 22n);
const time = (n) => new Date(when + n * 1000).toISOString();
const row = (h, n, body = "", extra = "", old = false) => {
  const addr = "/" + h + "/status/" + id(n),
    a = "u" + n;
  return old
    ? '<article id="' +
        a +
        '" data-testid="tweet" ' +
        extra +
        '><div data-testid="User-Name"><span dir="auto">' +
        h +
        '</span> <a href="' +
        addr +
        '"><time datetime="' +
        time(n) +
        '">1 月 20 日</time></a></div><div data-testid="tweetText">' +
        body +
        "</div></article>"
    : '<div id="' +
        a +
        '" role="article" data-href="' +
        addr +
        '" data-navigation-stop ' +
        extra +
        '><div id="' +
        a +
        '-author"><span dir="auto">' +
        h +
        '</span> <span class="by"><a href="' +
        addr +
        '" id="' +
        a +
        '-time">1 月 20 日</a></span></div><div id="' +
        a +
        '-text">' +
        body +
        "</div></div>";
};
const html = (content) =>
  '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>body{font:16px/1.55 system-ui;margin:0}main{max-width:620px;margin:16px auto}article,[role=article]{padding:14px;border-bottom:1px solid #8885}a{font:inherit;color:inherit}ul{list-style:none;padding:0}.by{display:inline-flex;align-items:center}.who{display:flex;align-items:center;gap:12px}h1{margin:0;font-size:23px}a+ a{margin-inline-start:20px}</style><body><main>' +
  content +
  "</main></body></html>";
const template = (i) =>
  "你提出的第" +
  i +
  "组例子确实值得认真思考，尤其是其中提到的实际体验，既关系到每个人的需求，也关系到未来整个行业的发展方向。";
const thread = (i) =>
  '<li data-index="' +
  i +
  '"><div>' +
  row("user" + i, 100 * i, "关于测试第 " + i + " 个话题的讨论") +
  row("sketch", 100 * i + 10, template(i)) +
  "</div></li>";
const profile = html(
  '<div><div><div><div class="who"><h1 dir="auto">示例账号</h1></div><span dir="ltr">@sketch</span></div><div dir="auto">这是用于离线验收的公开简介。</div><a href="/sketch/about">加入于 2023年6月</a></div><div><a href="/sketch/following">1,300 正在关注</a><a href="/sketch/verified_followers">2.4万 关注者</a></div></div><ul data-virtualized>' +
    Array.from({ length: 10 }, (_, i) => thread(i + 1)).join("") +
    "</ul>",
);
// 新版 X 的初始回复页只有 li 的编号与 key，进入前台后才给 ul 增加虚拟化标志。
const initialProfile = profile
  .replace("<ul data-virtualized>", '<div hidden id="S:4"><ul>')
  .replace("</ul>", "</ul></div>")
  .replaceAll("<li data-index", '<li data-key="thread" data-index')
  // X 同时有外层 role=article 和内层 article。只把外层计作一帖。
  .replaceAll(
    'class="by">',
    'class="by"><article role="none"><button data-engagement-action="like"></button></article>',
  );
const threadPage = html(
  row("book", 1301, "欢迎参与讨论") +
    row("sketch", 1350, "读过了，感谢分享。") +
    row("old", 1370, "正常回复。", "", true) +
    row("safe", 1375, "私密视频 加我") +
    row("friend", 1380, "私密视频 加我", 'data-following="true"') +
    row("bad", 1390, "同城约 加我") +
    row(
      "new",
      1400,
      "刚刚读到这篇文章。",
      'data-joined="' +
        new Date(Date.now() - 86400000).toISOString() +
        '" data-followers="4" data-following-count="290"',
    ) +
    row("unknown", 1420, "正常回复。", 'data-following-count="290"'),
);
async function shot(p, name) {
  if (shots) await p.screenshot({ path: path.join(shots, name + ".png") });
}
try {
  fs.cpSync(fileURLToPath(new URL("../../build/browser/", import.meta.url)), ext, { recursive: true });
  const manifest = path.join(ext, "manifest.json");
  fs.writeFileSync(
    manifest,
    JSON.stringify({
      ...JSON.parse(fs.readFileSync(manifest)),
      host_permissions: ["https://*/*", "http://*/*"],
    }),
  );
  ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), {
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1250, height: 850 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--no-first-run",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-component-update",
      "--proxy-server=http://127.0.0.1:1",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  ctx.setDefaultTimeout(6500);
  ctx.on("weberror", (e) => errors.push(e.error().message));
  const loads = [];
  let initialLoad = true;
  const oldThread = (i) =>
    '<div data-testid="cellInnerDiv">' +
    row("parent" + i, 3000 + i * 20, "新主题", "", true) +
    '</div><div data-testid="cellInnerDiv">' +
    row("old", 3000 + i * 20 + 8, template(i), "", true) +
    "</div>";
  const short = html("<ul data-virtualized>" + thread(1).replaceAll("sketch", "book") + "</ul>");
  const turns = html(
    '<section style="min-height:210vh">' +
      oldThread(1) +
      oldThread(2) +
      '</section><script>window.addEventListener("scroll",()=>document.querySelector("section").innerHTML=' +
      JSON.stringify([3, 4, 5, 6, 7, 8].map(oldThread).join("")) +
      ",{once:true})</script>",
  );
  let priorMode = "cancel";
  await ctx.route(/^https?:/, (r) => {
    const url = r.request().url();
    if (!url.startsWith(origin) || !r.request().isNavigationRequest()) {
      external.push(r.request().resourceType());
      return r.abort();
    }
    loads.push(new URL(url).pathname);
    const hidden = html('<div style="height:200vh">正在载入公开回复</div>');
    return r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: url.includes("sketch/with_replies")
        ? initialLoad
          ? initialProfile
          : profile
        : url.includes("book/with_replies")
          ? short
          : url.includes("old/with_replies") && priorMode === "scroll"
            ? turns
            : url.includes("/with_replies")
              ? hidden
              : threadPage,
    });
  });
  const sw =
    ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js")) ||
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
  const base = sw.url().replace("background.js", "");
  const opts = ctx.pages()[0];
  await opts.goto(base + "options.html#enhancements");
  const wait = () => opts.waitForFunction(() => !document.querySelector("[aria-busy]"));
  await opts.locator("[data-website=x] input").first().check();
  await wait();
  const master = opts.getByLabel("X · 本地智能过滤", { exact: true });
  await master.waitFor();
  assert.equal(await master.isChecked(), false);
  const settings = await ctx.newPage();
  await settings.goto(base + "filters.html");
  await settings.getByLabel("过滤账号", { exact: true }).waitFor();
  const apply = async () => {
    await settings.locator("#apply").click();
    await settings.waitForFunction(() => document.querySelector("#report").textContent === "已保存");
  };
  await settings.locator("summary").filter({ hasText: "关注名单" }).click();
  await settings.locator("#followingFile").setInputFiles({
    name: "follow.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify([{ handle: "Safe" }, { handle: "@safe" }])),
  });
  await settings.waitForFunction(() => document.querySelector("#following").value === "safe");
  await settings.getByText("仅标记", { exact: true }).click();
  await apply();
  assert.equal(await settings.locator("#state").textContent(), "未开启");
  await settings.getByText("账号组合条件", { exact: false }).first().click();
  await settings.locator("#addCondition").click();
  const extra = settings.locator(".condition").last();
  await extra.getByLabel("粉丝数上限").fill("17");
  await extra.getByLabel("简介包含").fill("样例");
  await settings.getByText("试算一条推文", { exact: true }).click();
  await settings.getByText("补充公开资料", { exact: true }).click();
  await settings.locator("#testBio").fill("样例账号");
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "会正常显示");
  await settings.locator("#testFollowers").fill("6");
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "将标记 · 账号条件");
  await apply();
  await settings.reload();
  await settings.waitForFunction(() => document.querySelector("#conditionCount").textContent === "2 组");
  await settings.setViewportSize({ width: 390, height: 800 });
  await settings.emulateMedia({ colorScheme: "dark" });
  await settings.locator("summary").filter({ hasText: "账号组合条件" }).click();
  assert(await settings.evaluate(() => document.body.scrollWidth <= innerWidth));
  await shot(settings, "account-conditions");
  await settings.setViewportSize({ width: 1250, height: 850 });
  const page = await ctx.newPage();
  await page.goto(origin + "home");
  const ax = await ctx.newCDPSession(page);
  const tree = async () => (await ax.send("Accessibility.getFullAXTree")).nodes.filter((n) => !n.ignored);
  const find = async (type, name) =>
    (await tree()).find(
      (n) =>
        n.role.value === type &&
        (typeof name === "string" ? n.name?.value === name : name.test(n.name?.value ?? "")),
    );
  const until = async (fn, label, limit = 90) => {
    for (let i = 0; i < limit; i++) {
      let v = await fn();
      if (v) return v;
      await page.waitForTimeout(75);
    }
    const status = (await tree())
      .filter((n) => n.role.value === "StaticText" && /回复|读取|打开|重试|样本|点击|未能/.test(n.name.value))
      .map((n) => n.name.value.slice(0, 65));
    console.log("模拟页诊断", status, loads.slice(-4), errors);
    throw Error("未就绪：" + label);
  };
  const click = async (name) => {
    const n = await until(() => find("button", name), String(name));
    const { model } = await ax.send("DOM.getBoxModel", { backendNodeId: n.backendDOMNodeId });
    const b = model.border;
    await page.mouse.click((b[0] + b[4]) / 2, (b[1] + b[5]) / 2);
  };
  const panel = page.locator("[data-air-x-report]");
  const score = () => until(() => find("StaticText", "疑似 AI 回复"), "账号分析");
  await page.locator("#u1350 [data-air-x-check]").waitFor();
  const startTabs = ctx.pages().length;
  const fromHere = await page.evaluate(() => scrollY);
  assert.equal(loads.filter((p) => p.endsWith("/with_replies")).length, 0);
  await page.locator("#u1350 [data-air-x-check]").click();
  await panel.waitFor();
  await until(() => find("StaticText", "正在分析公开回复"), "采样中");
  await score();
  assert(await find("StaticText", /10 位作者的 10 条回复/));
  await until(() => ctx.pages().length === startTabs, "清理后台临时页");
  assert.equal(page.url(), origin + "home");
  assert.equal(await page.evaluate(() => scrollY), fromHere);
  assert.equal(await page.evaluate(() => document.hidden), false);
  assert.ok(await find("StaticText", "24,000"));
  assert.equal(loads.filter((p) => p.endsWith("/with_replies")).length, 1);
  assert.equal(await page.locator("[data-air-x-folded]").count(), 0);
  await shot(page, "analysis-at-source");
  await page.keyboard.press("Escape");
  await page.locator("#u1350 [data-air-x-check]").click();
  await score();
  await page.waitForTimeout(260);
  assert.equal(ctx.pages().length, startTabs);
  await page.keyboard.press("Escape");
  await page.locator("#u1370 [data-air-x-check]").click();
  await until(() => loads.includes("/old/with_replies"), "启动另一个账号的临时回复页");
  await click("取消分析");
  await until(() => ctx.pages().length === startTabs, "取消后清理");
  assert.equal(await panel.count(), 0);
  await page.evaluate(() => history.pushState({}, "", "/search?q=example"));
  await page.locator("#u1370 [data-air-x-check]").waitFor();
  await page.locator("#u1370 [data-air-x-check]").click();
  await until(() => ctx.pages().length > startTabs, "搜索页入口");
  await page.evaluate(() => history.pushState({}, "", "/messages"));
  await until(() => ctx.pages().length === startTabs, "跳转后取消");
  assert.equal(await panel.count(), 0);
  console.log("通过 · 无需开启过滤、原位采样、会话内复用、取消、离开、搜索入口和焦点保持");
  await page.goto(origin + "book/status/" + id(1301));
  await page.locator("#u1370 [data-air-x-check]").click();
  initialLoad = false;
  const jobTab = await until(
    () => ctx.pages().find((p) => p.url().endsWith("/old/with_replies")),
    "后台工作页",
  );
  await jobTab.bringToFront();
  await jobTab.waitForTimeout(350);
  assert(!jobTab.isClosed(), "用户接管的标签页不能被清理");
  await page.bringToFront();
  await until(() => find("StaticText", "未能完成分析"), "停止接管任务");
  await jobTab.close();
  await page.keyboard.press("Escape");
  priorMode = "scroll";
  await page.locator("#u1370 [data-air-x-check]").click();
  await score();
  assert.ok(await find("StaticText", /8 位作者的 8 条回复/));
  await until(() => ctx.pages().length === startTabs, "滚动读取后退出");
  await page.keyboard.press("Escape");
  // 当前 x-web 的详情主帖只有时间永久链接。正文和引用里也可出现相同地址。
  await page.locator("#u1301").evaluate(
    (post, href) => {
      const main = document.createElement("article");
      main.id = "u1301";
      main.innerHTML =
        '<a href="/book">作者</a><div lang="zh">示例主帖</div><div data-slot="embedded-tweet-frame"><a data-base-ui-tooltip-trigger href="' +
        href +
        '">引用时间</a></div><span><a data-base-ui-tooltip-trigger href="' +
        href +
        '">上午 9:20</a></span><button data-engagement-action="like">喜欢</button>';
      post.replaceWith(main);
    },
    "/book/status/" + id(1301),
  );
  await page.locator("#u1301 > span [data-air-x-check]").click();
  assert.equal(await page.locator("#u1301 [data-slot] [data-air-x-check]").count(), 0);
  await until(() => find("StaticText", "正在分析公开回复"), "先显示采样进度");
  await until(async () => await find("StaticText", "回复样本不足"), "少量数据不给分", 200);
  assert(!(await find("StaticText", /\/ 100/)));
  assert.ok(await find("button", "重新分析"));
  await page.keyboard.press("Escape");
  await until(() => ctx.pages().length === startTabs, "样本不足时清理");
  console.log("通过 · 接管不关页、旧布局滚动新增、少样本不给分");
  await page.goto(origin + "sketch/with_replies");
  await page.locator("[data-air-x-profile]").click();
  await panel.waitFor();
  await score();
  assert.ok(await find("StaticText", "24,000"));
  assert.ok(await find("StaticText", "2023-06"));
  assert.equal(
    (await opts.evaluate(() => chrome.storage.session.get("air.x.ratings")))["air.x.ratings"],
    undefined,
  );
  await shot(page, "account-profile");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  console.log("通过 · 过滤关闭时主动查看、新版成对回复、本地分析不写会话");
  await opts.bringToFront();
  await master.check();
  await wait();
  await page.bringToFront();
  await until(
    async () =>
      await opts.evaluate(
        async () => (await chrome.storage.session.get("air.x.ratings"))["air.x.ratings"]?.length,
      ),
    "会话摘要",
  );
  const saved = await opts.evaluate(async () =>
    JSON.stringify((await chrome.storage.session.get("air.x.ratings"))["air.x.ratings"]),
  );
  assert(
    !saved.includes("例子") && !saved.includes("user1") && !saved.includes("text") && !saved.includes("bio"),
  );
  const replies = origin + "book/status/" + id(1301);
  await page.goto(replies);
  await page.locator("#u1350 [data-air-x-check]").waitFor();
  await until(() => find("button", /疑似 AI · .*分析 @sketch/), "跨页标记");
  assert(await find("button", /疑似引流.*@bad/));
  assert(await find("button", /账号条件.*@new/));
  assert(!(await find("button", /账号条件.*@unknown/)));
  assert(!(await find("button", /疑似引流.*@(safe|friend)/)));
  assert.equal(await page.locator("[data-air-x-folded]").count(), 0);
  assert.equal(await page.locator("#u1301 [data-air-x-check]").count(), 1);
  assert(await page.locator("#u1301").isVisible());
  await shot(page, "account-mark");
  await click(/疑似引流.*@bad/);
  await panel.waitFor();
  assert(await find("StaticText", "引流词与招揽信息相符"));
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.evaluate(
    () => (document.querySelector("#u1390").dataset.href = "/safe/status/1512999957335339990"),
  );
  await until(() => find("button", "分析 @safe 的账号"), "帖子重用后重新识别");
  await page.waitForTimeout(120);
  assert(!(await find("button", /疑似引流.*@bad/)));
  await page.evaluate(
    (value) => (document.querySelector("#u1390").dataset.href = "/bad/status/" + value),
    id(1390),
  );
  await until(() => find("button", /疑似引流.*@bad/), "保护名单与标记恢复");
  await until(
    async () =>
      await opts.evaluate(async () =>
        (await chrome.storage.local.get("air.x.protected.v1"))["air.x.protected.v1"]?.includes("friend"),
      ),
    "记住关注",
  );
  await page.locator("#u1380").evaluate((e) => e.removeAttribute("data-following"));
  await page.waitForTimeout(210);
  assert(!(await find("button", /疑似引流.*@friend/)));
  console.log("通过 · 仅标记、关注保护、资料未知跳过、详情原帖保留、跨页只复用摘要");
  await settings.bringToFront();
  await settings.getByText("自动折叠", { exact: true }).click();
  await apply();
  await page.bringToFront();
  await page.locator("#u1390").waitFor({ state: "hidden" });
  await page.locator("#u1400").waitFor({ state: "hidden" });
  assert(await page.locator("#u1350").isVisible());
  await click(/疑似 AI · .*@sketch/);
  await score();
  await page.setViewportSize({ width: 380, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(240);
  await shot(page, "account-mobile");
  const box = await panel.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 380 && box.y >= 0 && box.y + box.height <= 700);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1250, height: 850 });
  await settings.bringToFront();
  await settings.getByLabel("自动折叠高度疑似 AI 的回复", { exact: true }).check();
  await apply();
  await page.bringToFront();
  await page.locator("#u1350").waitFor({ state: "hidden" });
  // 单个陌生作者在一条会话下只出现一次，无法给账号打分。按新版 X 的结构区分回复与推荐。
  const formula = "非常赞同！这不仅是一次技术上的提升，更是推动整个行业创新发展的关键一步。";
  const line = (author, n, body, extra = "", key = "conversationthread-") =>
    '<li data-index="' + n + '" data-key="' + key + id(n) + '">' + row(author, n, body, extra) + "</li>";
  const isolated =
    '<ul data-virtualized id="conversation">' +
    line("solo", 2010, formula) +
    line("solo", 2011, "下午碰一下？我用安卓试了也会闪退。") +
    line("friend", 2012, formula) +
    line("safe", 2013, formula) +
    line("next", 2014, formula, "", "tweet-") +
    line(
      "quoted",
      2015,
      '你怎么看？<div data-slot="embedded-tweet-frame"><span id="c-text">' + formula + "</span></div>",
    ) +
    line("me", 2016, formula) +
    "</ul>";
  const beforeLoads = loads.length;
  await page.evaluate((data) => {
    document.querySelector("main").insertAdjacentHTML("afterbegin", data);
    document
      .querySelector("main")
      .insertAdjacentHTML(
        "beforebegin",
        '<header><nav><a href="/me" data-testid="AppTabBar_Profile_Link">我</a></nav></header>',
      );
  }, isolated);
  await page.locator("#u2010 [data-air-x-check]").waitFor();
  for (let n = 2010; n <= 2016; n++) assert(await page.locator("#u" + n).isVisible(), "加强前误折叠 " + n);
  await settings.bringToFront();
  const strict = settings.getByLabel("加强识别 AI 回复", { exact: true });
  assert.equal(await strict.isChecked(), false);
  await strict.check();
  const foldAI = settings.getByLabel("自动折叠疑似 AI 回复和套话", { exact: true });
  assert(await foldAI.isChecked());
  await settings.getByText("试算一条推文", { exact: true }).click();
  await settings.locator("#body").fill(formula);
  await settings.locator("#reply").check();
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "将折叠 · 疑似 AI 套话");
  const parentBox = settings.getByLabel("试算原帖", { exact: true });
  await parentBox.fill("这次更新把启动耗时从3秒降到了1秒，还新增了离线搜索。");
  await settings.locator("#body").fill("也就是说，新版本把启动时间从3秒缩短到1秒，并且加入了离线搜索功能。");
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "将折叠 · 复述原文");
  await settings.locator("#reply").uncheck();
  assert(!(await parentBox.isVisible()));
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "会正常显示");
  await settings.locator("#reply").check();
  await settings.locator("#body").fill(formula);
  await foldAI.uncheck();
  await settings.locator("#try").click();
  assert.equal(await settings.locator("#result").innerText(), "将标记 · 疑似 AI 套话");
  await apply();
  await page.bringToFront();
  await until(() => find("button", /疑似 AI 套话.*@solo/), "仅标记单条模板回复");
  assert(await page.locator("#u2010").isVisible());
  await settings.bringToFront();
  await foldAI.check();
  await apply();
  await settings.reload();
  await strict.waitFor();
  assert(await strict.isChecked());
  assert(await foldAI.isChecked());
  await settings.setViewportSize({ width: 380, height: 760 });
  await settings.locator("#strictHint").scrollIntoViewIfNeeded();
  assert(await settings.evaluate(() => document.body.scrollWidth <= innerWidth));
  await shot(settings, "strict-settings");
  await settings.setViewportSize({ width: 1250, height: 850 });
  await page.bringToFront();
  const sample = page.locator("#u2010");
  await sample.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#conversation [data-air-x-hint]").count(), 1);
  for (let n = 2011; n <= 2016; n++) assert(await page.locator("#u" + n).isVisible(), "误折叠 " + n);
  await click("查看原因 · 疑似 AI 套话");
  await panel.waitFor();
  await until(() => find("StaticText", "这条回复疑似 AI 套话"), "当前单条回复的原因");
  assert(await find("StaticText", /套用赞同开场.*概括套话/));
  assert(!(await find("StaticText", /\d+ \/ 100/)));
  await shot(page, "strict-evidence");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(loads.length, beforeLoads, "被动过滤和查看原因不打开账号页");
  await click(/已折叠.*疑似 AI 套话.*查看/);
  await sample.waitFor();
  await click(/已展开.*疑似 AI 套话.*收起/);
  await sample.waitFor({ state: "hidden" });
  await sample.evaluate((e) => (e.closest("li").dataset.key = "tweet-888"));
  await sample.waitFor();
  await sample.evaluate((e) => (e.closest("li").dataset.key = "conversationthread-777"));
  await sample.waitFor({ state: "hidden" });
  await page.locator("#u2010-text").evaluate((n) => (n.textContent = "谢谢，明早我带电脑来。"));
  await sample.waitFor();
  await page.locator("#u2010-text").evaluate((n, str) => (n.textContent = str), formula);
  await sample.waitFor({ state: "hidden" });
  await page.locator("#conversation").evaluate((n) => n.remove());
  console.log("通过 · 单条回复试算、跟随折叠开关、原帖和推荐保护、同作者正常回复、解释及虚拟列表复用");
  // 真实详情页也可能只有 text-lead，主帖离开首屏后会被移出 DOM。
  const sourceText = "这次更新把启动耗时从 3 秒降到了 1 秒，还新增了离线搜索。";
  const restatement = "也就是说，新版本把启动时间从3秒缩短到1秒，并且加入了离线搜索功能。";
  const generic = "这个角度很有意思，确实值得我们每个人好好思考。";
  const swapA = "在这个快速变化的时代，独立开发者更需要找到自己的节奏，才能走得更远。";
  const swapB = "在这个快速变化的时代，传统制造行业更需要找到自己的节奏，才能走得更远。";
  const htmlRoot =
    '<article id="root" data-testid="tweet"><a href="/book">book</a>' +
    '<div dir="auto" class="text-lead whitespace-pre-wrap"><span>' +
    sourceText +
    "</span></div>" +
    '<a href="/book/status/' +
    id(1301) +
    '" data-base-ui-tooltip-trigger>17:30</a></article>';
  await page.evaluate(
    ({ root, list }) => {
      document.querySelector("#u1301").replaceWith(document.createRange().createContextualFragment(root));
      document.querySelector("#root").insertAdjacentHTML("afterend", list);
      window.scrollTo(0, 0);
    },
    {
      root: htmlRoot,
      list:
        '<ul data-virtualized id="meaning">' +
        line("echo", 2100, restatement) +
        line("concrete", 2101, "我这台机器升级之后仍然要 4 秒，离线搜索倒是能用了。") +
        line("praise", 2102, generic) +
        line("follower", 2103, "完全同意，真是说出了我的心声，值得深思。") +
        line("alpha", 2104, swapA) +
        line("safe", 2105, swapB) +
        line("unrelated", 2106, "新版支持离线搜索，并把启动时间从3秒降到1秒。", 'data-parent-id="1234"') +
        line("me", 2107, generic) +
        line("comment", 2108, "原文说的是节省两秒吗？") +
        line("recommend", 2109, generic, "", "tweet-") +
        "</ul>",
    },
  );
  const expectHidden = async (n, hidden = true) =>
    page.locator("#u" + n).waitFor({ state: hidden ? "hidden" : "visible" });
  await until(() => find("button", "查看原因 · 复述原文"), "同义改写与详情正文");
  for (const n of [2100, 2102, 2103]) await expectHidden(n);
  for (const n of [2101, 2104, 2105, 2106, 2107, 2108, 2109]) await expectHidden(n, false);
  await click("查看原因 · 复述原文");
  await panel.waitFor();
  await until(() => find("StaticText", /关键信息相同/), "复述依据");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page
    .locator("#meaning")
    .evaluate((el, item) => el.insertAdjacentHTML("beforeend", item), line("beta", 2110, swapB));
  await until(() => find("button", "查看原因 · 跨账号模板"), "跨账号模板命中");
  await expectHidden(2104);
  await expectHidden(2110);
  await page.locator("#root").evaluate((e) => e.remove());
  await page.locator("#u2100-text").evaluate((e) => (e.textContent = e.textContent + "。"));
  await expectHidden(2100);
  // 新关注只改变按钮的无障碍名称，不能靠点击意图、引用内按钮或「关注你」认定。
  await page
    .locator("main")
    .evaluate((e) =>
      e.insertAdjacentHTML(
        "afterbegin",
        '<button id="follow-action" aria-label="关注 @follower">关注</button><button aria-label="关注你 @praise">关注你</button><div data-slot="embedded-tweet-frame"><button aria-label="取消关注 @praise"></button></div>',
      ),
    );
  await expectHidden(2103);
  await page.locator("#follow-action").evaluate((e) => e.setAttribute("aria-label", "取消关注 @follower"));
  await expectHidden(2103, false);
  const remembered = () =>
    opts.evaluate(async () => (await chrome.storage.local.get("air.x.protected.v1"))["air.x.protected.v1"]);
  await until(async () => (await remembered()).includes("follower"), "只在确认关注后保护");
  assert(!(await remembered()).includes("praise"));
  await page.locator("#follow-action").evaluate((e) => e.setAttribute("aria-label", "关注 @follower"));
  await expectHidden(2103, false);
  await expectHidden(2102);
  await page.evaluate(
    ({ root }) => {
      document.querySelector("#meaning").insertAdjacentHTML("beforebegin", root);
      document.querySelector("#follow-action").remove();
      window.scrollTo(0, 0);
    },
    { root: htmlRoot },
  );
  await page.locator("#root [data-air-x-check]").waitFor();
  await shot(page, "reply-filter");
  await click("查看原因 · 空洞附和");
  await until(() => find("StaticText", /赞同或评价/), "空洞附和说明");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(loads.length, beforeLoads, "上下文判断不得请求其他页面");
  const stats = await opts.evaluate(
    async () => (await chrome.storage.local.get("air.x.filter.counts.v1"))["air.x.filter.counts.v1"],
  );
  assert.equal(stats["复述原文"], 1);
  assert.equal(stats["空洞附和"], 2);
  assert.equal(stats["跨账号模板"], 2);
  await page
    .locator("#u2110-text")
    .evaluate((n) => (n.textContent = "新发的电池能换吗？我去年那块电池坏了。"));
  await expectHidden(2104, false);
  await expectHidden(2110, false);
  await page.locator("#u2110-text").evaluate((n, s) => (n.textContent = s), swapB);
  await expectHidden(2104);
  await expectHidden(2110);
  await page.locator("#meaning").evaluate((e) => e.remove());
  await page.evaluate(() => history.pushState({}, "", "/another/status/23"));
  await page
    .locator("main")
    .evaluate(
      (n, data) => n.insertAdjacentHTML("afterbegin", data),
      "<ul data-virtualized>" + line("more", 2201, swapA) + line("echo2", 2202, restatement) + "</ul>",
    );
  await page.locator("#u2201 [data-air-x-check]").waitFor();
  await expectHidden(2202, false);
  await page.evaluate((url) => history.pushState({}, "", url), replies);
  console.log("通过 · 详情上文、复述、空洞附和、跨作者模板、新关注保护、虚拟滚动和跳转清理");
  await settings.bringToFront();
  await settings.getByText("手动屏蔽", { exact: true }).click();
  await apply();
  await page.bringToFront();
  await page.locator("#u1350").waitFor();
  await page.locator("#u1390").waitFor();
  await click("分析 @old 的账号");
  await panel.waitFor();
  await click("本地屏蔽");
  await page.locator("#u1370").waitFor({ state: "hidden" });
  await click("取消屏蔽");
  await page.locator("#u1370").waitFor();
  assert.equal(await page.locator("[data-air-x-hint]").count(), 0);
  await page.evaluate(() => history.pushState({}, "", "/messages"));
  await page.locator("[data-air-x-check]").first().waitFor({ state: "detached" });
  console.log("通过 · 高嫌疑单独开关、三种处理方式、手动屏蔽与撤销、窄屏与私信排除");
  await opts.bringToFront();
  await master.uncheck();
  await wait();
  await until(
    async () =>
      await opts.evaluate(async () => !(await chrome.storage.session.get("air.x.ratings"))["air.x.ratings"]),
    "停用清理",
  );
  await opts.goto(base + "options.html#keys");
  await opts.getByLabel("显示悬浮小煤球").check();
  await wait();
  await opts.getByLabel("点击小煤球", { exact: true }).selectOption("x-account");
  await wait();
  await page.bringToFront();
  await page.goto(origin + "sketch/with_replies");
  await page.locator("air-soot-dock").waitFor({ state: "attached" });
  await page.waitForTimeout(480);
  await click("分析 X 账号");
  await panel.waitFor();
  await score();
  await page.evaluate(() => history.pushState({}, "", "/home"));
  await panel.waitFor({ state: "detached" });
  await until(async () => !(await find("button", "分析 X 账号")), "小煤球回退");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log("通过 · 关闭清理、小煤球主入口、转场回退、无外部请求");
} finally {
  await ctx?.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 4 });
}
