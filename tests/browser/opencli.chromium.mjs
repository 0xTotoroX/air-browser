// [INPUT] 已构建的 Air、可信 LoreLab 离线组件和独立安装的 OpenCLI CLI
// [OUTPUT] 真实浏览器和原版守护进程的握手、分 P、重连、禁用和隔离验收
// [ROLE] 仅使用临时配置、独立回环端口及合成网站，不加载用户数据或调用模型
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";

const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const src = process.env.AIR_OPENCLI_RUNTIME;
const bundle = process.env.AIR_LORELAB;
if (!src || !bundle) throw Error("请设置 AIR_OPENCLI_RUNTIME 和 AIR_LORELAB");
const root = path.resolve(import.meta.dirname, "../..");
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "air-opencli-")));
const ext = path.join(base, "installed");
const env = {
  HOME: base,
  CFFIXED_USER_HOME: base,
  TMPDIR: base,
  PATH: process.env.PATH,
  OPENCLI_CONFIG_DIR: path.join(base, "cli"),
  NO_COLOR: "1",
  NO_PROXY: "127.0.0.1",
  CI: "1",
};
const shots = process.env.AIR_TEST_SHOTS;
const run = (...flags) =>
  execFileSync(process.execPath, ["install.mjs", "browser", ext, ...flags], {
    cwd: root,
    env,
    stdio: "pipe",
  });
const bin = path.join(base, "node_modules/@jackwener/opencli/dist/src");
let daemon, ctx, origin;
const changes = [];
const errors = [];
const profile = "demo2345";
const bvid = "BV1abcdefghi";
async function until(fn, label, timeout = 18000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await wait(150);
  }
  throw Error("等待超时 " + label);
}
async function status() {
  const r = await fetch(origin + "/status?contextId=" + profile, {
    headers: { "X-OpenCLI": "1" },
    signal: AbortSignal.timeout(1200),
  });
  return r.json();
}
async function start() {
  daemon = spawn(process.execPath, [path.join(bin, "daemon.js")], { cwd: base, env, stdio: "ignore" });
  await until(async () => {
    if (daemon.exitCode !== null) throw Error("测试进程未启动");
    return (await status().catch(() => null))?.pid === daemon.pid;
  }, "独立守护进程");
}
async function stop() {
  if (daemon && daemon.exitCode === null && !daemon.signalCode) {
    const done = once(daemon, "exit");
    daemon.kill("SIGTERM");
    await done;
  }
}
async function command(body, id = crypto.randomUUID()) {
  const r = await fetch(origin + "/command", {
    method: "POST",
    headers: { "X-OpenCLI": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, id, contextId: profile }),
    signal: AbortSignal.timeout(30000),
  });
  return r.json();
}
async function cli(...args) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(bin, "main.js"), "--profile", profile, ...args, "-f", "json"],
    { env, cwd: base, timeout: 65000 },
  );
  return JSON.parse(stdout);
}

async function web(route) {
  const request = route.request(),
    url = new URL(request.url());
  if (url.origin === origin) return route.continue();
  if (request.resourceType() === "document")
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><title>Sample</title><h1>合成站点</h1>",
    });
  const headers = {
    "Access-Control-Allow-Origin": "https://www.bilibili.com",
    "Access-Control-Allow-Credentials": "true",
  };
  const respond = (data) => route.fulfill({ headers, json: data });
  if (url.hostname === "api.bilibili.com") {
    if (url.pathname.endsWith("/nav")) return respond({ code: 0, data: { isLogin: true } });
    if (url.pathname.endsWith("/view"))
      return respond({
        code: 0,
        data: {
          bvid,
          title: "测试选集",
          cid: 101,
          videos: 2,
          pages: [
            { page: 1, cid: 101, part: "开头" },
            { page: 2, cid: 102, part: "结尾" },
          ],
        },
      });
    if (url.pathname.endsWith("/v2")) {
      const cid = url.searchParams.get("cid");
      changes.push(cid);
      return respond({
        code: 0,
        data: { subtitle: { subtitles: [{ lan: "zh-CN", subtitle_url: "https://captions.test/" + cid }] } },
      });
    }
  }
  if (url.hostname === "captions.test")
    return respond({ body: [{ from: 0, to: 1.5, content: "示例片段" + url.pathname }] });
  if (request.resourceType() === "script")
    return route.fulfill({ contentType: "application/javascript", body: "void 0;" });
  return route.fulfill({ status: 204, body: "" });
}
try {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  assert.notEqual(port, 19825);
  origin = "http://127.0.0.1:" + port;
  server.close();
  await once(server, "close");
  const modules = path.resolve(src, "../..");
  assert.equal(path.basename(modules), "node_modules");
  assert.equal(JSON.parse(fs.readFileSync(path.join(src, "package.json"))).name, "@jackwener/opencli");
  fs.cpSync(modules, path.join(base, "node_modules"), { recursive: true, verbatimSymlinks: true });
  run("--lorelab", bundle, "--opencli");
  run("--upgrade");
  for (const file of [path.join(bin, "constants.js"), path.join(ext, "opencli/bridge.js")]) {
    const body = fs.readFileSync(file, "utf8");
    assert(body.includes("19825"));
    const patched = body.replaceAll("19825", String(port));
    assert(!patched.includes("19825"));
    fs.writeFileSync(file, patched);
  }
  const json = path.join(ext, "manifest.json"),
    manifest = JSON.parse(fs.readFileSync(json));
  assert(manifest.permissions.includes("debugger"));
  assert(!manifest.permissions.includes("cookies") && !manifest.permissions.includes("downloads"));
  for (const name of [
    "tabs",
    "alarms",
    "tabGroups",
    "nativeMessaging",
    "sidePanel",
    "declarativeNetRequestWithHostAccess",
  ]) {
    if (!manifest.permissions.includes(name)) manifest.permissions.push(name);
    manifest.optional_permissions = manifest.optional_permissions.filter((k) => k !== name);
  }
  manifest.host_permissions = ["https://*/*", "http://*/*"];
  fs.writeFileSync(json, JSON.stringify(manifest));
  await start();
  ctx = await chromium.launchPersistentContext(path.join(base, "profile"), {
    env,
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1160, height: 840 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  ctx.setDefaultTimeout(17000);
  ctx.on("weberror", (e) => errors.push(e.error().message));
  ctx.on("console", (m) => {
    if (m.type() === "warning" || m.type() === "error") console.log(m.type(), m.text().slice(0, 150));
  });
  await ctx.route(/^https?:/, web);
  const sw =
    ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js")) ||
    (await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") }));
  const baseURL = sw.url().replace(/background\.js$/, "");
  const opts = ctx.pages()[0];
  await opts.goto(baseURL + "options.html#summary");
  const master = opts.getByLabel("启用 LoreLab"),
    local = opts.getByLabel("本机 LoreLab 连接", { exact: true });
  await master.check();
  await local.check();
  const toggle = opts.getByRole("switch", { name: "OpenCLI 浏览器连接", exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.equal((await status()).extensionConnected, false);
  const stats = () =>
    opts.evaluate(() => chrome.runtime.sendMessage({ type: "air.summary.opencli", action: "status" }));
  const store = () => opts.evaluate(async () => chrome.storage.local.get());
  const ctxKey = "air.opencli.profile.v1";
  await opts.evaluate(async () => {
    await chrome.storage.local.set({ "air.unrelated.check": "retained" });
    await chrome.alarms.create("air.unrelated", { periodInMinutes: 1 });
  });
  await opts.locator(".opencli-profile summary").click();
  await opts.getByLabel("OpenCLI 浏览器标识", { exact: true }).fill(profile);
  await opts.getByRole("button", { name: "保存 OpenCLI 标识" }).click();
  await until(async () => (await store())[ctxKey] === profile, "沿用原标识");
  await until(async () => await opts.locator(".opencli-profile:not([open])").count(), "保存后重新载入");
  assert.equal((await status()).extensionConnected, false);
  await toggle.focus();
  await opts.keyboard.press("Space");
  await until(async () => {
    const r = await status();
    return r.extensionConnected && r.contextId === profile;
  }, "初次握手");
  await until(async () => (await stats())?.connected, "设置页状态");
  assert.equal((await stats()).version, "1.0.29");
  const statusText = opts.locator(".opencli-state");
  await until(async () => (await statusText.textContent()).includes("已连接"), "显示连接成功");
  const shot = async (name) => {
    if (shots) await opts.screenshot({ path: path.join(shots, name + ".png"), fullPage: true });
  };
  await shot("opencli-light");
  await opts.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await opts.setViewportSize({ width: 360, height: 840 });
  await opts.reload();
  await statusText.waitFor();
  await until(async () => (await statusText.textContent()).includes("已连接"), "窄屏状态");
  assert(await opts.evaluate(() => document.body.scrollWidth <= innerWidth));
  await shot("opencli-small");
  await opts.setViewportSize({ width: 1160, height: 840 });
  console.log("通过 · 默认为关、键盘、选用的配置、握手版本、窄屏和深色");
  const site = { surface: "adapter", session: "site:example", siteSession: "ephemeral" };
  const fail = await command({ ...site, action: "cookies" });
  assert.equal(fail.errorCode, "air_scope");
  const bad = await command({ surface: "browser", action: "bind", session: "personal" });
  assert.equal(bad.errorCode, "air_scope");
  const badNative = await command({
    surface: "browser",
    action: "chrome-call",
    chromeMethod: "tabs.remove",
    chromeArgs: [1],
  });
  assert.equal(badNative.errorCode, "air_scope");
  const other = await ctx.newPage();
  await other.goto(baseURL + "opencli/idle.html");
  assert(
    !(await other.evaluate(
      async () =>
        await chrome.runtime
          .sendMessage({ type: "air.summary.opencli", action: "toggle", value: false })
          .catch(() => null),
    )),
  );
  await other.close();
  assert((await stats()).connected);
  console.log("通过 · 拒绝 Cookie、借用用户页、任意删标签及伪冒设置消息");
  const go = await command({ ...site, action: "navigate", url: "https://sample.test/read" });
  assert(go.ok, JSON.stringify(go).slice(0, 191));
  const same = crypto.randomUUID();
  const inc = {
    ...site,
    page: go.page,
    action: "exec",
    code: "window.fixtureCount=(window.fixtureCount||0)+1",
  };
  assert.equal((await command(inc, same)).data, 1);
  assert.equal((await command(inc, same)).data, 1);
  const head = await command({
    ...site,
    page: go.page,
    action: "exec",
    code: "document.querySelector('h1').innerText",
  });
  assert.equal(head.data, "合成站点");
  assert((await command({ ...site, action: "close-window" })).ok);
  const idleGone = () =>
    until(async () => await opts.evaluate(async () =>
      !(await chrome.tabs.query({})).some(t => t.url?.includes("/opencli/idle.html") ||
        t.pendingUrl?.includes("/opencli/idle.html") || t.url === "https://sample.test/read")), "临时页回收");
  await idleGone();
  assert(!opts.isClosed());
  console.log("通过 · 其他站点的临时页读取、同一任务去重和空窗回收");
  const browser = { surface: "browser", session: "soota-baidu-" + "6".repeat(16) };
  const disk = await command({ ...browser, action: "navigate", url: "https://pan.baidu.com/pfile/video" });
  assert(disk.ok, JSON.stringify(disk).slice(0, 173));
  assert.equal(
    (await command({ ...browser, action: "exec", page: disk.page, code: "location.hostname" })).data,
    "pan.baidu.com",
  );
  assert((await command({ ...browser, action: "close-window" })).ok);
  await idleGone();
  console.log("通过 · Soota 网盘只读会话");
  const session = "soota-captions-" + "7".repeat(16),
    playback = { surface: "browser", session };
  const native = async (chromeMethod, ...chromeArgs) => {
    const resp = await command({ surface: "browser", action: "chrome-call", chromeMethod, chromeArgs });
    assert(resp.ok, chromeMethod + " " + JSON.stringify(resp).slice(0, 141));
    return resp.data;
  };
  const [{ windowId }] = await native("tabs.query", { active: true, lastFocusedWindow: true });
  const blankUrl = "data:text/html,<title>" + session + "</title>";
  const owned = await native("tabs.create", { windowId, url: blankUrl, active: true });
  const muted = await native("tabs.update", owned.id, { muted: true });
  assert.equal(muted.mutedInfo.muted, true);
  await until(async () => (await native("tabs.get", owned.id)).url?.includes(session), "临时播放页");
  const bound = await command({ ...playback, action: "bind" });
  assert(bound.ok, JSON.stringify(bound).slice(0, 186));
  const target = "https://v.qq.com/x/cover/fixture";
  const player = await command({ ...playback, action: "navigate", url: target });
  assert(player.ok, JSON.stringify(player).slice(0, 180));
  assert.equal(
    (await command({ ...playback, action: "exec", page: player.page, code: "location.href" })).data,
    target,
  );
  assert.equal((await native("tabs.get", owned.id)).mutedInfo.muted, true);
  assert((await command({ ...playback, action: "close-window" })).ok);
  await native("tabs.remove", owned.id);
  assert(!opts.isClosed());
  console.log("通过 · Soota 临时视频页先静音再绑定、读取与退出");
  for (const part of [1, 2]) {
    const rows = await cli("bilibili", "subtitle", bvid, "--page", String(part));
    assert.equal(rows[0]?.content, "示例片段/" + (100 + part));
  }
  assert.deepEqual(changes, ["101", "102"]);
  await idleGone();
  assert(!JSON.stringify(await store()).includes("示例片段"));
  assert(
    !(await opts.evaluate(async () =>
      JSON.stringify(await chrome.storage.session.get()).includes("示例片段"),
    )),
  );
  console.log("通过 · 原版 CLI 取第一、二分 P，模拟站点回执与选集一致");
  await stop();
  await until(async () => !(await stats())?.connected, "离线");
  await start();
  await until(async () => (await stats())?.connected, "自动重连");
  assert.equal((await status()).profiles.length, 1);
  assert.equal((await status()).contextId, profile);
  console.log("通过 · 进程重启后自动连回相同配置");
  await opts.bringToFront();
  const off = () => until(async () => !(await status()).extensionConnected, "关停");
  await local.uncheck();
  await off();
  await local.check();
  await until(async () => (await stats())?.connected, "本机连接恢复");
  await master.uncheck();
  await off();
  await master.check();
  await until(async () => (await stats())?.connected, "父开关恢复");
  await toggle.uncheck();
  await off();
  const alarms = await opts.evaluate(async () => (await chrome.alarms.getAll()).map((a) => a.name));
  assert(alarms.includes("air.unrelated") && !alarms.some((a) => a.startsWith("air.opencli.")));
  assert.equal((await store())["air.unrelated.check"], "retained");
  assert.equal((await store())[ctxKey], profile);
  assert.deepEqual(errors, []);
  console.log("通过 · 父开关、本机开关、子开关断开，保留其他设置和计时器");
} finally {
  await ctx?.close().catch(() => {});
  await stop();
  fs.rmSync(base, { recursive: true, force: true });
}
