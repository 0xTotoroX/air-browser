// [INPUT] 构建好的浏览器扩展、合成的新旧 X 页面和回看历史
// [OUTPUT] 核对授权与拒绝、侧栏浏览、管理页、迁移、搜索、清理和可见性
// [ROLE] 使用独立配置和本地响应，不访问账号、日常数据或真实站点
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "air-rewind-"));
const ext = path.join(temp, "extension");
const root = fileURLToPath(new URL("../../build/browser/", import.meta.url));
const fixture =
  "<!doctype html><style>article,[role=article]{height:150px}nav{width:210px}</style>" +
  '<header><nav><a href="/home">首页</a></nav></header><main>' +
  '<article data-testid="tweet"><a href="/north/status/111"><time>1h</time></a><div data-testid="User-Name"><span dir="auto">北方</span></div><div data-testid="tweetText">一行原文<img alt="🌿"></div><div role="link"><span data-testid="tweetText">引用的文章</span></div></article>' +
  '<div role="article" data-href="/isle/status/222"><span id="a-time">昨天</span><div id="a-author"><span dir="auto">岛屿</span></div><div id="a-text">关于设计，今天从阅读开始。</div><div id="a-attachments"><video poster="https://pbs.twimg.com/video_thumb/t.jpg"></video></div></div>' +
  '<article data-testid="tweet" data-promoted="true"><a href="/ad/status/333"><time>3h</time></a><div data-testid="tweetText">推广内容</div></article>' +
  '<div style="height:120vh"></div><article data-testid="tweet"><a href="/south/status/444"><time>1h</time></a><div data-testid="tweetText">离屏的推文</div></article></main>';
let ctx;
try {
  fs.cpSync(root, ext, { recursive: true });
  const mf = path.join(ext, "manifest.json");
  fs.writeFileSync(
    mf,
    JSON.stringify({ ...JSON.parse(fs.readFileSync(mf)), host_permissions: ["https://*/*"] }),
  );
  ctx = await chromium.launchPersistentContext(path.join(temp, "profile"), {
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1200, height: 800 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--no-first-run",
      "--disable-sync",
    ],
  });
  ctx.setDefaultTimeout(7000);
  const errors = [];
  ctx.on("weberror", (e) => errors.push(e.error().message));
  await ctx.route(/^https?:/, (r) =>
    r.request().resourceType() === "document"
      ? r.fulfill({ contentType: "text/html; charset=utf-8", body: fixture })
      : r.request().url().startsWith("https://pbs.twimg.com/") && !r.request().url().includes("broken")
        ? r.fulfill({ contentType: "image/png", path: path.join(ext, "icons/128.png") })
        : r.abort(),
  );
  const worker =
    ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js")) ||
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
  const base = worker.url().replace("background.js", "");
  const opts = ctx.pages()[0];
  await opts.goto(base + "options.html#enhancements");
  const main = opts.locator("[data-website=x] input").first();
  await main.check();
  const capture = opts.getByLabel("X · 记录首页浏览历史", { exact: true });
  await capture.waitFor();
  assert.equal(await capture.isChecked(), false);
  const x = await ctx.newPage();
  await x.goto("https://x.com/home");
  await x.waitForTimeout(300);
  assert.equal(await x.locator("[data-air-rewind]").count(), 0);
  await opts.bringToFront();
  await capture.check();
  await opts.waitForFunction(() => !document.querySelector("[aria-busy]"));
  await x.bringToFront();
  const nav = x.locator("[data-air-rewind]");
  await nav.waitFor();
  await x.waitForTimeout(500);
  const frameURL = base + "rewind-drawer.html";
  const nextFrame = x.waitForEvent("framenavigated", { predicate: (f) => f.url().startsWith(frameURL) });
  const pos = await x.evaluate(() => scrollY);
  await nav.click();
  const frame = await nextFrame;
  assert(frame, "未创建抽屉");
  const openedURL = frame.url();
  await frame.locator(".card").first().waitFor();
  assert.equal(await frame.locator(".card").count(), 2);
  await frame.waitForFunction(() => document.querySelector(".media img")?.naturalWidth > 0);
  assert.equal(await frame.locator(".play").count(), 1);
  assert.equal(await x.evaluate(() => document.querySelector("air-x-rewind").shadowRoot), null);
  assert.equal(await x.locator(".card").count(), 0);
  await frame.locator(".search").fill("引用 的 文章");
  await frame.waitForFunction(() => document.querySelectorAll(".card").length === 1);
  await frame.locator(".search").fill("");
  await frame.getByRole("button", { name: "视频", exact: true }).click();
  await frame.locator(".play").waitFor();
  await frame.getByRole("button", { name: "全部", exact: true }).click();
  const pending = ctx.waitForEvent("page");
  await frame.getByText("管理", { exact: true }).click();
  const view = await pending;
  await view.waitForURL(base + "rewind.html");
  await view.waitForSelector("#results article");
  assert.equal(await view.locator("article").count(), 2);
  assert.equal(await view.locator("article a[href='https://x.com/north/status/111']").count(), 1);
  await view.locator("#query").fill("引用的文章");
  assert.equal(await view.locator("article").count(), 1);
  await view.locator("#query").fill("");
  await view.getByRole("button", { name: "视频", exact: true }).click();
  assert.equal(await view.locator("article").count(), 1);
  await view.getByRole("button", { name: "全部", exact: true }).click();
  console.log("通过 · 两种布局、可见范围、排除推广和离屏、搜索引用及视频");
  await x.bringToFront();
  await frame.getByRole("button", { name: "关闭", exact: true }).click();
  await x.locator("air-x-rewind").waitFor({ state: "detached" });
  assert.equal(await x.evaluate(() => scrollY), pos);
  // X 页面自行嵌入相同的扩展页面，甚至重放旧地址，均不应取得任何历史。
  const forged = x.waitForEvent("framenavigated", { predicate: (f) => f.url().startsWith(frameURL) });
  await x.evaluate((url) => {
    const iframe = document.createElement("iframe");
    iframe.src = url;
    iframe.id = "forged";
    document.body.append(iframe);
  }, openedURL);
  const fake = await forged;
  await fake.waitForLoadState("load");
  await x.waitForTimeout(220);
  assert.equal(await fake.locator(".card").count(), 0);
  assert(!(await fake.locator(".panel").isVisible()));
  await x.locator("#forged").evaluate((n) => n.remove());
  await x.evaluate(() => {
    history.pushState({}, "", "/search?q=example");
    scrollTo(0, document.body.scrollHeight);
  });
  await x.waitForTimeout(350);
  await view.bringToFront();
  await view.reload();
  await view.waitForSelector("article");
  assert.equal(await view.locator("article").count(), 2);
  await x.bringToFront();
  await x.evaluate(() => history.pushState({}, "", "/home"));
  await x.waitForTimeout(500);
  await view.bringToFront();
  await view.reload();
  await view.waitForSelector("article");
  assert.equal(await view.locator("article").count(), 3);
  await view.locator("#manage").click();
  const mock = Array.from({ length: 3000 }, (_, i) => ({
    id: String(10000 + i),
    name: "测试作者",
    handle: "sample",
    text: "合成历史 " + i,
    seenAt: Date.now() - i * 60000,
    media: ["https://pbs.twimg.com/media/test.jpg"],
    context: i % 2 ? "转帖" : "",
  }));
  const upload = (items) =>
    view.locator("#file").setInputFiles({
      name: "rewind.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ items })),
    });
  for (let i = 0; i < 4; i++) {
    mock[i].media = Array.from(
      { length: i + 1 },
      (_, j) => "https://pbs.twimg.com/media/test-" + j + ".png?name=orig",
    );
    mock[i].avatar = "https://pbs.twimg.com/profile_images/sample.png";
  }
  mock[0].quote = { name: "原始作者", text: "原文内容" };
  mock[4].media = ["https://pbs.twimg.com/media/broken.png"];
  await upload(mock);
  await view.waitForFunction(() => document.querySelector("#report").textContent.includes("新增 3000"));
  await upload(mock);
  await view.waitForFunction(() => document.querySelector("#report").textContent.includes("新增 0"));
  assert.equal(await view.locator("article").count(), 60);
  await x.bringToFront();
  const moreFrame = x.waitForEvent("framenavigated", { predicate: (f) => f.url().startsWith(frameURL) });
  await x.keyboard.press("Alt+Shift+R");
  const feed = await moreFrame;
  await feed.waitForFunction(() => document.querySelectorAll(".card").length === 40);
  assert.equal(await feed.locator(".count").innerText(), "3003");
  await feed.waitForFunction(() => document.querySelector(".card img.avatar")?.naturalWidth > 0);
  assert.equal(await feed.locator(".card .quote b").first().textContent(), "原始作者");
  for (let i = 1; i <= 4; i++)
    assert.equal(
      await feed
        .locator(".media.n" + i)
        .first()
        .locator(".cell")
        .count(),
      i,
    );
  assert.equal(await feed.locator(".media.n3 img").first().getAttribute("referrerpolicy"), "no-referrer");
  await feed.locator('.media img[src*="broken"],.media .broken').first().scrollIntoViewIfNeeded();
  assert.equal(await feed.locator(".broken").first().innerText(), "在 X 查看");
  await feed.locator(".list").evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await feed.waitForFunction(() => document.querySelectorAll(".card").length === 80);
  await feed.locator(".search").fill("合成历史 2999");
  await feed.waitForFunction(() => document.querySelectorAll(".card").length === 1);
  await feed.locator(".search").fill("无法匹配的文本");
  await feed.locator(".reset").click();
  await feed.waitForFunction(() => document.querySelectorAll(".card").length === 40);
  await x.setViewportSize({ width: 360, height: 670 });
  await feed.waitForFunction(() => innerWidth === 360);
  assert(await feed.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await feed.locator(".search").focus();
  await x.keyboard.press("Escape");
  await x.locator("air-x-rewind").waitFor({ state: "detached" });
  await view.bringToFront();
  console.log("通过 · 拒绝伪造抽屉、快捷键和原位退出、3,003 条分页与检索、图文网格及失效回退");
  await upload([{ id: "wrong" }]);
  await view.locator("#notice").waitFor();
  await view.locator("#query").fill("合成历史 2999");
  assert.equal(await view.locator("article").count(), 1);
  await view.locator("article button[aria-label=删除此条记录]").click();
  await view.locator("article").waitFor({ state: "detached" });
  const dl = view.waitForEvent("download");
  await view.locator("#save").click();
  const history = JSON.parse(fs.readFileSync(await (await dl).path()));
  assert.equal(history.items.length, 3002);
  view.on("dialog", (dialog) => dialog.accept());
  await view.locator("#limit").selectOption("3000");
  await view.waitForFunction(() => document.querySelector("#report").textContent.includes("上限"));
  await view.locator("#query").fill("");
  assert.match(await view.locator("#total").innerText(), /3,?000/);
  await view.locator("#erase").click();
  await view.locator("article").first().waitFor({ state: "detached" });
  await view.reload();
  await view.waitForSelector(".empty");
  await opts.bringToFront();
  await capture.uncheck();
  await x.bringToFront();
  await nav.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("通过 · 站内路由、三千条迁移、重复导入、无效数据、导出、删除、限额、清空与停用");
} finally {
  await ctx?.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
