// [INPUT] 临时浏览器与本地合成的推文、回复、搜索和规则
// [OUTPUT] 默认关闭、规则试算、切换还原、动态折叠与历史隔离的验证
// [ROLE] 只使用隔离配置，不登录、不导入个人数据或调用 X 服务
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "air-filters-"));
const ext = path.join(temp, "extension");
const shots = process.env.AIR_TEST_SHOTS;
const layout =
  '<!doctype html><meta charset="utf-8"><style>body{font-family:system-ui;margin:24px}main{max-width:620px}article,[role=article]{padding:18px 6px;border-bottom:1px solid #ddd}a{color:inherit}</style><header><nav><a href="/home">首页</a></nav></header><main>' +
  '<article data-testid="tweet" id="a"><a href="/sample/status/11"><time>11:51</time></a><div data-testid="tweetText">推广链接</div></article>' +
  '<div role="article" id="b" data-href="/another/status/12"><span id="b-time">12 分钟前</span><div id="b-text">推・廣</div></div>' +
  '<article data-testid="tweet" id="c"><a href="/friend/status/13"><time>昨天</time></a><div data-testid="tweetText">推广词例外</div></article>' +
  '<article data-testid="tweet" id="d" data-following="true"><a href="/followed/status/14"><time>昨天</time></a><div data-testid="tweetText">推广关键词</div></article>' +
  '<article data-testid="tweet" id="e"><a href="/ok/status/15"><time>09:20</time></a><div data-testid="tweetText">今天的阅读清单</div></article></main>';
let ctx;
try {
  fs.cpSync(fileURLToPath(new URL("../../build/browser/", import.meta.url)), ext, { recursive: true });
  const m = path.join(ext, "manifest.json");
  fs.writeFileSync(m, JSON.stringify({ ...JSON.parse(fs.readFileSync(m)), host_permissions: ["https://*/*"] }));
  ctx = await chromium.launchPersistentContext(path.join(temp, "profile"), {
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1200, height: 860 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--no-first-run",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  ctx.setDefaultTimeout(8500);
  const errors = [];
  ctx.on("weberror", (e) => errors.push(e.error().message));
  await ctx.route(/^https?:/, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: layout }));
  const sw =
    ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js")) ||
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
  const base = sw.url().replace("background.js", "");
  const o = ctx.pages()[0];
  await o.goto(base + "options.html#enhancements");
  const waitDone = () => o.waitForFunction(() => !document.querySelector("[aria-busy]"));
  await o.locator("[data-website=x] input").first().check();
  const edit = o.getByLabel("X · 本地智能过滤", { exact: true });
  await edit.waitFor();
  assert.equal(await edit.isChecked(), false);
  const settings = await ctx.newPage();
  await settings.goto(base + "filters.html");
  await settings.getByLabel("始终显示", { exact: true }).fill("@friend");
  const data = { format: "feedsieve-personal-config", keywordRules: { customPhrases: ["推广"] } };
  await settings
    .locator("#file")
    .setInputFiles({
      name: "preferences.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await settings.waitForFunction(() => document.querySelector("#report").textContent.includes("合并"));
  assert.equal(await settings.getByLabel("关键词", { exact: true }).inputValue(), "推广");
  assert.equal(await settings.locator("#state").textContent(), "未开启");
  await settings.getByText("试算一条推文").click();
  await settings.locator("#body").fill("推 廣");
  await settings.locator("#try").click();
  assert.match(await settings.locator("#result").innerText(), /关键词/);
  await settings.locator("#apply").click();
  await settings.waitForFunction(() => document.querySelector("#report").textContent === "已保存");
  if (shots) {
    await settings.screenshot({ path: path.join(shots, "filter-options.png"), fullPage: true });
    await settings.setViewportSize({ width: 390, height: 780 });
    await settings.emulateMedia({ colorScheme: "dark" });
    await settings.screenshot({ path: path.join(shots, "filter-mobile.png"), fullPage: true });
    assert(await settings.evaluate(() => document.body.scrollWidth <= innerWidth));
  }
  const x = await ctx.newPage();
  await x.goto("https://x.com/home");
  const post = (id) => x.locator("#" + id);
  await post("a").waitFor();
  assert.equal(await x.locator("[data-air-x-hint]").count(), 0);
  await o.bringToFront();
  await edit.check();
  await waitDone();
  await o.getByLabel("X · 记录首页浏览历史", { exact: true }).check();
  await waitDone();
  await x.bringToFront();
  await post("a").waitFor({ state: "hidden" });
  assert(await post("b").isHidden());
  for (const id of ["c", "d", "e"]) assert(await post(id).isVisible(), "未能保留 " + id);
  assert.equal(await x.locator("[data-air-x-hint]").count(), 2);
  await x.waitForTimeout(640);
  const ids = () =>
    settings.evaluate(async () => {
      const open = indexedDB.open("air-x-rewind");
      return new Promise((resolve, reject) => {
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("visits")) {
            db.close();
            reject(new Error("没有回看记录"));
            return;
          }
          const query = db.transaction("visits").objectStore("visits").getAllKeys();
          query.onsuccess = () => {
            db.close();
            resolve(query.result);
          };
          query.onerror = reject;
        };
        open.onerror = reject;
      });
    });
  assert.deepEqual(await ids(), ["13", "14", "15"]);
  if (shots) await x.screenshot({ path: path.join(shots, "filter-feed.png") });
  const first = x.locator("[data-air-x-hint]").first();
  await first.click({ position: { x: 48, y: 26 } });
  await post("a").waitFor();
  await x.waitForTimeout(380);
  assert.deepEqual(await ids(), ["11", "13", "14", "15"]);
  await first.click({ position: { x: 542, y: 25 } });
  await post("b").waitFor();
  await first.click({ position: { x: 542, y: 25 } });
  await post("b").waitFor({ state: "hidden" });
  await x.evaluate(() => {
    history.pushState({}, "", "/sample/status/11");
  });
  await post("a").waitFor();
  assert(await post("b").isHidden());
  await x.evaluate(() => history.pushState({}, "", "/search?q=a"));
  await post("b").waitFor();
  assert.equal(await x.locator("[data-air-x-hint]").count(), 0);
  await x.evaluate(() => {
    history.pushState({}, "", "/home");
    document.querySelector("#b-text").textContent = "一个正常帖子";
  });
  await post("a").waitFor({ state: "hidden" });
  assert(await post("b").isVisible());
  await x.evaluate(() => {
    document.querySelector("#b-text").textContent = "推 广";
  });
  await post("b").waitFor({ state: "hidden" });
  await o.bringToFront();
  await edit.uncheck();
  await waitDone();
  await x.bringToFront();
  await post("a").waitFor();
  await post("b").waitFor();
  assert.equal(await x.locator("[data-air-x-hint]").count(), 0);
  assert.equal(await x.locator("[data-air-rewind]").count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    "通过 · 规则导入不启用、试算、两种推文、关注与白名单、过滤先于记录、临时展开、详情与搜索保护、动态还原",
  );
} finally {
  await ctx?.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
