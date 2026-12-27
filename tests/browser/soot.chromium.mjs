// [INPUT] Air 的独立安装、LoreLab 本地导出、临时用户目录和合成页面
// [OUTPUT] 真实扩展跨页交接、封面、权限和关闭恢复
// [ROLE] 所有网页均由本地响应，禁止外部请求、真实消息或模型调用
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const bundle = process.argv[2] || process.env.AIR_LORELAB;
if (!bundle) throw Error("请指定 LoreLab 的 .output/air 组件目录");
const root = fileURLToPath(new URL("../../", import.meta.url)),
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "air-soot-")),
  ext = path.join(dir, "installed");
const shots = process.env.AIR_TEST_SHOTS;
const native = process.env.AIR_LORELAB_INSTALLER;
const home = fs.realpathSync(dir);
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home };
const article =
  '<!doctype html><meta charset="utf-8"><title>空气与水</title><article style="margin:15vh auto;max-width:670px"><h1>海岸观察</h1><p>从北方吹来的风把云层推向海面。</p><input value="未发送草稿"></article>';
const yt =
  '<!doctype html><main class="ytLockupViewModelHost" style="position:relative; width:300px;height:194px;margin:32px;"><a class="ytLockupViewModelContentImage" style="display:block;width:300px;height:160px;background:#bbb" href="/watch?v=abcdefghijk"></a><a class="ytLockupMetadataViewModelTitle">示例视频</a></main>';
const bili =
  '<!doctype html><div class="video-card"><a href="/video/BV1C3tAegE3u?p=2"><div class="bili-video-card__image" style="width:300px;height:154px;background:#ccc"></div></a><h3>测试节目</h3></div>';
const gemini =
  '<!doctype html><meta charset="utf-8"><style>.ql-editor{height:280px;border:1px solid}</style><h1>模拟编辑器</h1><form><rich-textarea><div role="textbox" data-test-id="prompt-input" contenteditable="true" class="ql-editor"></div></rich-textarea><button type="button" aria-label="发送">发送</button></form><script>window.testSent=[];document.querySelector("button").onclick=()=>{const el=document.querySelector(".ql-editor");testSent.push(el.innerText);document.body.dataset.sent=String(testSent.length);el.textContent="";history.replaceState({},"","/app/abc123");const answer=document.createElement("model-response");answer.textContent="已发送";document.body.append(answer);}</script>';
let ctx;
const errors = [];
const run = (...adds) =>
  execFileSync(process.execPath, ["install.mjs", "browser", ext, ...adds], {
    cwd: root,
    env: { ...process.env, TMPDIR: dir },
    stdio: "pipe",
  });
async function open(url) {
  const p = await ctx.newPage();
  if (url.includes("/lorelab/sidepanel.html"))
    await p.addInitScript(() => {
      window.name = "air:panel-fixture";
    });
  await p.goto(url, { waitUntil: "commit" });
  await p.waitForFunction(() => document.readyState !== "loading" && !!document.body);
  if (url.includes("/lorelab/sidepanel.html")) await p.locator("#gemini-frame").waitFor({ state: "attached" });
  return p;
}
async function shot(page, file) {
  if (shots) await page.screenshot({ path: path.join(shots, file + ".png") });
}
try {
  run("--lorelab", bundle);
  // 使用合成的旧排序文件，核对升级保留并避免触及真实收藏。
  fs.writeFileSync(path.join(ext, "group-order.json"), "[]");
  run("--upgrade");
  assert.equal(fs.readFileSync(path.join(ext, "group-order.json"), "utf8"), "[]");
  const file = path.join(ext, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file));
  const extra = ["sidePanel", "declarativeNetRequestWithHostAccess", ...(native ? ["nativeMessaging"] : [])];
  for (const perm of extra) assert(manifest.optional_permissions.includes(perm));
  assert(
    !manifest.host_permissions &&
      !manifest.content_scripts &&
      !manifest.permissions.includes("nativeMessaging"),
  );
  assert(manifest.commands["summarize-current-video"]);
  // 预授权仅在临时安装中生效，不改动普通清单。
  manifest.permissions.push(...extra);
  manifest.optional_permissions = manifest.optional_permissions.filter((p) => !extra.includes(p));
  manifest.host_permissions = ["https://*/*", "http://*/*"];
  fs.writeFileSync(file, JSON.stringify(manifest));
  // 无头浏览器也会创建真实 SIDE_PANEL。只让同一路径的可见测试页领取请求，
  // 避免两个副本竞争一次性动作。组件内容和宿主消息保持原样。
  const panelFile = path.join(ext, "lorelab", "sidepanel.js");
  fs.writeFileSync(
    panelFile,
    "if(window.name==='air:panel-fixture'){\n" + fs.readFileSync(panelFile, "utf8") + "\n}",
  );
  ctx = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    env,
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1280, height: 880 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  ctx.setDefaultTimeout(25000);
  ctx.setDefaultNavigationTimeout(30000);
  ctx.on("weberror", (e) => errors.push(e.error().message));
  ctx.on("console", (msg) => {
    if (["warning", "error"].includes(msg.type()))
      console.log(msg.type(), msg.text().slice(0, 180), msg.location().url?.replace(/.*\//, "").slice(0, 70));
  });
  await ctx.route(/^https?:/, (route) => {
    const u = new URL(route.request().url());
    if (route.request().resourceType() !== "document") return route.abort();
    const body =
      u.hostname === "gemini.google.com"
        ? gemini
        : u.hostname === "www.youtube.com"
          ? yt
          : u.hostname === "www.bilibili.com"
            ? bili
            : article;
    return route.fulfill({ body, contentType: "text/html; charset=utf-8" });
  });
  const sw =
    ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js")) ||
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
  const base = sw.url().replace("background.js", "");
  const opts = ctx.pages()[0];
  await opts.goto(base + "options.html#summary");
  const web = await open("https://news.test/read");
  assert.equal(await web.locator("air-soot-dock").count(), 0);
  const master = opts.getByLabel("启用 LoreLab");
  const mascot = opts.getByLabel("显示悬浮小煤球");
  await opts.bringToFront();
  await opts.goto(base + "options.html#keys");
  await mascot.check();
  await opts.getByLabel("点击小煤球").waitFor();
  assert.equal(await opts.getByLabel("点击小煤球").inputValue(), "panel");
  await web.bringToFront();
  await web.locator("air-soot-dock").waitFor({ state: "attached" });
  await web.waitForTimeout(420);
  await web.mouse.click(1273, 620);
  await web.locator("[data-air-panel]").waitFor({ state: "attached" });
  await web.keyboard.press("Escape");
  console.log("通过 · LoreLab 未开启时，Air 小煤球可独立打开工具面板");
  await opts.goto(base + "options.html#summary");
  await opts.bringToFront();
  await master.check();
  await opts.waitForFunction(
    () =>
      !!document.querySelector("#panel input[aria-label*=YouTube]") ||
      !!document.querySelector("#notice:not([hidden])"),
  );
  assert.equal(await opts.locator("#notice").isVisible(), false, await opts.locator("#notice").textContent());
  const verify = () =>
    opts.evaluate(async () => ({
      scripts: (await chrome.scripting.getRegisteredContentScripts()).map((x) => x.id),
      rules: await chrome.declarativeNetRequest.getSessionRules(),
      id: chrome.runtime.id,
    }));
  const state = await verify();
  if (state.scripts.length !== 3)
    console.log(
      "注册回读",
      state,
      await opts.evaluate(async () => [
        document.body.innerText,
        await chrome.storage.local.get("air.summary.v1"),
        await chrome.scripting.getRegisteredContentScripts(),
      ]),
    );
  assert(state.scripts.includes("air-soot-page") && state.scripts.includes("air-soot-gemini"));
  assert.equal(state.rules.length, 1);
  assert.deepEqual(state.rules[0].condition.initiatorDomains, [state.id]);
  assert.deepEqual(state.rules[0].condition.resourceTypes, ["sub_frame"]);
  if (native) {
    const helper = path.join(home, "fixture.py");
    fs.copyFileSync(path.join(root, "tests/browser/summary-fixture.py"), helper);
    fs.chmodSync(helper, 0o700);
    const support = path.join(home, "Library/Application Support/Google/Chrome");
    execFileSync(
      "python3",
      [
        native,
        "--air",
        "--browser-data-dir",
        support,
        "--extension-id",
        state.id,
        "--lorelab",
        helper,
        "--codex",
        helper,
      ],
      { env },
    );
    await opts.getByLabel("本机 LoreLab 连接").check();
    await opts.getByRole("button", { name: "检查本机连接" }).click();
    await opts.waitForFunction(() => document.body.innerText.includes("已连接"));
    assert.equal(await opts.getByLabel("允许把 B 站字幕发给 Gemini").isChecked(), false);
  }
  await shot(opts, "summary-settings");
  await opts.goto(base + "options.html#keys");
  await opts.getByLabel("点击小煤球").waitFor();
  assert.equal(await opts.getByLabel("点击小煤球").inputValue(), "summarize");
  await shot(opts, "mascot-settings");
  await opts.goto(base + "newtab.html");
  await opts.locator("h1.air-wordmark").waitFor();
  await shot(opts, "newtab");
  await opts.goto(base + "options.html#modules");
  await opts.locator('[data-tool="reader"] input').check();
  await opts.waitForFunction(() => !document.querySelector("[aria-busy]"));
  await opts.goto(base + "options.html#keys");
  const primary = opts.getByLabel("点击小煤球");
  await primary.selectOption("reader");
  await opts.waitForFunction(
    async () => (await chrome.storage.local.get("air.mascot.v1"))["air.mascot.v1"]?.primary === "reader",
  );
  await opts.reload();
  assert.equal(await primary.inputValue(), "reader");
  await primary.selectOption("summarize");
  await opts.waitForFunction(
    async () => (await chrome.storage.local.get("air.mascot.v1"))["air.mascot.v1"]?.primary === "summarize",
  );
  await opts.goto(base + "options.html#modules");
  await opts.locator('[data-tool="reader"] input').uncheck();
  await opts.waitForFunction(() => !document.querySelector("[aria-busy]"));
  await opts.goto(base + "options.html#summary");
  await web.bringToFront();
  await web.locator("air-soot-dock").waitFor({ state: "attached" });
  const tab = await opts.evaluate(async () => (await chrome.tabs.query({ url: "https://news.test/*" }))[0].id);
  await opts.waitForFunction(
    async (id) => (await chrome.sidePanel.getOptions({ tabId: id })).path?.endsWith("?tabId=" + id),
    tab,
  );
  await web.waitForTimeout(400);
  await shot(web, "dock");
  await web.mouse.move(1260, 630);
  await web.waitForTimeout(500);
  await shot(web, "dock-hover");
  const count = await web.locator("air-soot-dock").count();
  assert.equal(count, 1);
  const panel = await open(base + "lorelab/sidepanel.html?tabId=" + tab);
  await panel.waitForFunction(() =>
    document.querySelector("iframe")?.src?.startsWith("https://gemini.google.com/"),
  );
  const frame = panel.frameLocator("#gemini-frame");
  await frame.locator("html[data-lorelab-sidepanel]").waitFor({ state: "attached" });
  await frame.locator(".ql-editor").waitFor();
  console.log("通过 · 未启用时不挂载，权限受限、已开页补装、侧栏绑定、Gemini 隔离握手");
  await web.bringToFront();
  await web.mouse.click(1250, 620);
  await frame.locator('body[data-sent="1"]').waitFor({ state: "attached" });
  const sent = await frame.locator("body").evaluate(() => window.testSent);
  assert.equal(sent.length, 1);
  await opts.waitForFunction(
    async (id) =>
      (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] })).some((c) =>
        c.documentUrl?.endsWith("sidepanel.html?tabId=" + id),
      ),
    tab,
  );
  assert(sent[0].includes("北方吹来的风"));
  assert(!sent[0].includes("未发送草稿"));
  await panel.waitForFunction(async () =>
    Object.values(await chrome.storage.session.get(null)).some(
      (v) => v?.phase === "complete" || v?.phase === "sent",
    ),
  );
  await web.waitForTimeout(320);
  const info = await opts.evaluate(async (id) => {
    const s = await chrome.storage.session.get(null);
    return {
      pending: !!s["lorelabPageAction:" + id],
      results: Object.entries(s)
        .filter(([k]) => k.startsWith("lorelabResult:"))
        .map(([, v]) => [v.phase, v.message]),
    };
  }, tab);
  assert.equal(info.pending, false);
  assert(["sent", "complete"].includes(info.results[0][0]));
  console.log("通过 · 小煤球点击、模拟 Gemini 只发一次、正文与输入框隔离");
  await panel.bringToFront();
  await frame.locator(".ql-editor").fill("保留输入中的问题");
  await web.bringToFront();
  await web.mouse.move(1240, 625);
  await web.waitForTimeout(240);
  await web.mouse.click(1250, 564);
  await web.waitForTimeout(410);
  assert.equal(await frame.locator(".ql-editor").innerText(), "保留输入中的问题");
  assert.equal(await frame.locator("body").getAttribute("data-sent"), "1");
  const invoke = () =>
    opts.evaluate(
      async (id) =>
        chrome.scripting.executeScript({ target: { tabId: id }, files: ["popup.js"] }).then(() => true),
      tab,
    );
  await invoke();
  await web.waitForTimeout(380);
  await shot(web, "soot-popup");
  await web.keyboard.press("Escape");
  console.log("通过 · 询问 Gemini 保留现有草稿，工具栏打开现有 Air 面板");

  async function sideFor(source) {
    const id = await opts.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, source.url());
    await opts.waitForFunction(
      async (id) => (await chrome.sidePanel.getOptions({ tabId: id })).path?.endsWith("?tabId=" + id),
      id,
    );
    const side = await open(base + "lorelab/sidepanel.html?tabId=" + id);
    await side
      .frameLocator("#gemini-frame")
      .locator("html[data-lorelab-sidepanel]")
      .waitFor({ state: "attached" });
    return side;
  }
  await panel.close();
  if (native) {
    const local = await open("https://news.test/local");
    await local.locator("air-soot-dock").waitFor({ state: "attached" });
    const localPanel = await sideFor(local);
    await local.bringToFront();
    await local.mouse.move(1260, 630);
    await local.waitForTimeout(390);
    await local.mouse.click(1250, 509);
    await local.waitForTimeout(370);
    await shot(local, "more");
    await local.bringToFront();
    await local.keyboard.press("Escape");
    await local.waitForTimeout(300);
    const id = await opts.evaluate(
      async () => (await chrome.tabs.query({ url: "https://news.test/local" }))[0].id,
    );
    await opts.evaluate(
      async (id) =>
        chrome.scripting.executeScript({ target: { tabId: id }, files: ["popup.js"] }).then(() => true),
      id,
    );
    await local.locator("[data-air-panel]").waitFor({ state: "attached" });
    await local.waitForTimeout(330);
    await shot(local, "native-popup");
    await local.mouse.click(1020, 132);
    await localPanel.locator("#local-result strong").waitFor();
    assert.equal(await localPanel.locator("#local-result strong").innerText(), "海岸");
    await shot(localPanel, "local-result");
    await localPanel.close();
    await local.close();
    console.log("通过 · 独立原生消息登记、实际主机、模拟本地总结与 Markdown 渲染");
  }
  const ytTab = await open("https://www.youtube.com/");
  await ytTab.locator("button[data-air-card-summary]").waitFor({ state: "attached" });
  await ytTab.locator("main a").first().hover();
  await ytTab.waitForTimeout(200);
  await shot(ytTab, "youtube-cover");
  const ytPanel = await sideFor(ytTab);
  await ytTab.bringToFront();
  await ytTab.locator("main a").first().hover();
  await ytTab.locator("button[data-air-card-summary]").click();
  const ytResult = ytPanel.frameLocator("#gemini-frame").locator('body[data-sent="1"]');
  await ytResult.waitFor({ state: "attached" }).catch(async (err) => {
    console.log(
      "YouTube 测试回读",
      await ytPanel.locator("body").innerText(),
      await ytTab.locator("button[data-air-card-summary]").getAttribute("title"),
      await opts.evaluate(async () => ({
        session: Object.keys(await chrome.storage.session.get(null)),
        sides: (await chrome.runtime.getContexts({})).map((c) => [
          c.contextType,
          c.documentUrl?.split("/").at(-1),
        ]),
      })),
      errors,
    );
    throw err;
  });
  assert(
    (await ytResult.evaluate(() => window.testSent[0])).includes("https://www.youtube.com/watch?v=abcdefghijk"),
  );
  assert.equal(ytTab.url(), "https://www.youtube.com/");
  console.log("通过 · YouTube 封面点击保留列表，模拟编辑器收到规范视频链接");
  await ytPanel.close();
  await ytTab.close();
  const b = await open("https://www.bilibili.com/");
  await b.locator("button[data-air-card-summary]").waitFor({ state: "attached" });
  const bPanel = await sideFor(b);
  await b.bringToFront();
  await b.locator(".bili-video-card__image").hover();
  await b.locator("button[data-air-card-summary]").click();
  await bPanel
    .getByText("允许并总结", { exact: true })
    .waitFor({ state: "attached" })
    .catch(async (err) => {
      console.log(
        "B 站测试回读",
        await bPanel.locator("body").innerText(),
        await b.locator("button[data-air-card-summary]").getAttribute("title"),
        await opts.evaluate(async () => ({
          session: Object.keys(await chrome.storage.session.get(null)),
          sides: (await chrome.runtime.getContexts({})).map((c) => [
            c.contextType,
            c.documentUrl?.split("/").at(-1),
          ]),
        })),
        errors,
      );
      throw err;
    });
  assert.equal(b.url(), "https://www.bilibili.com/");
  if (native) {
    await bPanel.bringToFront();
    await bPanel.getByText("允许并总结", { exact: true }).click();
    const result = bPanel.frameLocator("#gemini-frame").locator('body[data-sent="1"]');
    await result.waitFor({ state: "attached" });
    const prompt = await result.evaluate(() => window.testSent[0]);
    assert(prompt.includes("?p=2") && prompt.includes("这是第二集的验证字幕"));
    console.log("通过 · B 站字幕分享先授权，按第 2 P 交给本机测试主机，再转给模拟编辑器");
  }
  await opts.bringToFront();
  await opts.getByLabel("在 YouTube 和 B 站视频封面显示").uncheck();
  await b.locator("button[data-air-card-summary]").waitFor({ state: "detached" });
  await web.locator("air-soot-dock").waitFor({ state: "attached" });
  await master.uncheck();
  await opts.waitForFunction(
    async () =>
      !(await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id.startsWith("air-soot-")),
  );
  const off = await verify();
  assert.equal(off.rules.length, 0);
  assert(off.scripts.includes("air-mascot"));
  await web.locator("air-soot-dock").waitFor({ state: "attached" });
  await opts.goto(base + "options.html#keys");
  await mascot.uncheck();
  await web.locator("air-soot-dock").waitFor({ state: "detached" });
  console.log("通过 · 两站悬浮按钮、停用后恢复、移除嵌入规则");
  assert.deepEqual(errors, []);
} finally {
  await ctx?.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
