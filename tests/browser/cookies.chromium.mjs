// [INPUT] 打包后的 Air、临时 Chromium 配置与 .test 合成站点
// [OUTPUT] 验证可选权限、实时刷新、身份迁移、批量清空、默认导出、撤权与冲突
// [ROLE] 使用离线假数据验证真实 cookies 接口，不接触日常网站或个人 Cookie
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "air-cookie-check-")),
  ext = path.join(root, "extension");
const origin = "https://notes.example.test",
  target = origin + "/team/editor?test-only=1";
const shots = process.env.AIR_TEST_SHOTS;
const snap = async (p, file) => {
  if (shots) {
    fs.mkdirSync(shots, { recursive: true });
    await p.screenshot({ path: path.join(shots, "cookie-" + file + ".png") });
  }
};
const errors = [],
  outside = [];
let ctx;
try {
  fs.cpSync(fileURLToPath(new URL("../../build/browser/", import.meta.url)), ext, { recursive: true });
  const manifest = path.join(ext, "manifest.json"),
    mf = JSON.parse(fs.readFileSync(manifest));
  assert(!mf.permissions.includes("cookies") && mf.optional_permissions.includes("cookies"));
  // 临时主机授权仅覆盖合成站点，Cookie 权限仍必须由用户在独立页点击。
  mf.host_permissions = [origin + "/*", "https://example.test/*", "https://other.example.test/*"];
  fs.writeFileSync(manifest, JSON.stringify(mf));
  ctx = await chromium.launchPersistentContext(path.join(root, "profile"), {
    headless: true,
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    viewport: { width: 1160, height: 850 },
    acceptDownloads: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--no-first-run",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--proxy-server=http://127.0.0.1:1",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  ctx.setDefaultTimeout(6800);
  ctx.on("weberror", (e) => errors.push(e.error().name));
  await ctx.route(/^https?:/, (r) => {
    if (
      !r.request().isNavigationRequest() ||
      !r
        .request()
        .url()
        .startsWith(origin + "/")
    ) {
      outside.push(r.request().resourceType());
      return r.abort();
    }
    return r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><title>示例站点</title><main>离线测试页面</main>",
    });
  });
  const web = ctx.pages()[0];
  await web.goto(target);
  await web.bringToFront();
  // ego lite 可能同时有多份同地址的后台。只操作确实能定位合成网页的实例。
  let sw;
  const until = Date.now() + 10000;
  while (!sw && Date.now() < until) {
    for (const worker of ctx.serviceWorkers().filter((w) => w.url().endsWith("/background.js"))) {
      const owns = await worker
        .evaluate(
          async (url) => (await chrome.tabs.query({ url, active: true })).some((t) => t.url === url),
          target,
        )
        .catch(() => false);
      if (owns) {
        sw = worker;
        break;
      }
    }
    if (!sw) await web.waitForTimeout(70);
  }
  assert(sw, "没有与当前隔离网页对应的后台");
  const base = sw.url().replace("background.js", "");
  const open = async () => {
    await web.bringToFront();
    const tabId = await sw.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url, active: true });
      if (!tab?.id) throw Error("未找到测试页");
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["popup.js"] });
      return tab.id;
    }, target);
    await web.locator("[data-air-panel]").waitFor({ state: "attached" });
    const center = await sw.evaluate(async (tabId) => {
      const [answer] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const el = chrome.dom
            .openOrClosedShadowRoot(document.querySelector("[data-air-panel]"))
            .querySelector('[aria-label="管理本站 Cookie"]');
          const r = el.getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2];
        },
      });
      return answer.result;
    }, tabId);
    assert(center?.[0] > 0 && center?.[1] > 0);
    // 同时核对源面板、浏览器实际创建的窗口和页面，避免把其他窗口当作编辑器。
    await snap(web, "toolbar");
    const [editor, opened] = await Promise.all([
      ctx.waitForEvent("page", { timeout: 20000 }),
      (async () => {
        await web.mouse.click(...center);
        const end = Date.now() + 18000;
        do {
          const result = await sw.evaluate(async (tabId) => {
            const [check] = await chrome.scripting.executeScript({
              target: { tabId },
              func: () => {
                const host = document.querySelector("[data-air-panel]");
                if (!host) return "closed";
                const root = chrome.dom.openOrClosedShadowRoot(host);
                if (root.querySelector("[role=alert]:not([hidden])")) return "failed";
                return root.querySelector('[aria-label="管理本站 Cookie"]')?.disabled ? "pending" : "idle";
              },
            });
            const boxes = await chrome.windows.getAll({ windowTypes: ["popup"] });
            return { state: check.result, boxes: boxes.length };
          }, tabId);
          if (result.state === "failed") throw Error("测试站点没有打开编辑器");
          if (result.state === "closed" && result.boxes) return result.boxes;
          await web.waitForTimeout(120);
        } while (Date.now() < end);
        throw Error("来源面板与独立窗口状态不符");
      })(),
    ]);
    assert.equal(opened, 1);
    await editor.waitForURL(base + "cookies.html#*");
    assert(!editor.url().includes("test-only") && !editor.url().includes("notes.example"));
    await editor.setViewportSize({ width: 480, height: 636 });
    await editor.locator("main:not([aria-busy])").waitFor();
    return editor;
  };
  const granted = () => sw.evaluate(() => chrome.permissions.contains({ permissions: ["cookies"] }));
  assert.equal(await granted(), false);
  const make = (name, value, extra = {}) => ({
    name,
    value,
    domain: "notes.example.test",
    path: "/",
    secure: true,
    sameSite: "Lax",
    ...extra,
  });
  await ctx.addCookies([
    make("theme", "forest"),
    make("theme", "iris", { path: "/team" }),
    make("language", "zh-CN"),
    make("sessionid", "test-locked", { httpOnly: true }),
    make("shared", "test-parent", { domain: ".example.test" }),
    make("elsewhere", "not-in-this-path", { path: "/admin" }),
    make("different", "other-host", { domain: "other.example.test" }),
  ]);
  const read = async () => ctx.cookies();
  const value = async (name, route = "/") =>
    (await read()).find((v) => v.name === name && v.path === route)?.value;

  const p = await open();
  const click = async (name) => p.getByRole("button", { name, exact: true }).click();
  const get = (label) => p.getByLabel(label, { exact: true });
  const ready = () => p.locator("main:not([aria-busy])").waitFor();
  const status = async () => {
    await ready();
    assert.equal(await p.locator("#notice").innerText(), "");
  };
  const list = p.locator(".row");
  const row = (name, path) =>
    p
      .locator(".row")
      .filter({ hasText: name })
      .filter({ hasText: " · " + path + " · " });
  await p.locator("#allow").waitFor();
  assert.equal(await p.locator(".row, .editor").count(), 0);
  await snap(p, "access");
  assert.equal(await granted(), false);
  await click("授权查看");
  await ready();
  await snap(p, "first");
  assert.deepEqual(await read().then((r) => r.length), 7);
  await status();
  assert.equal(await granted(), true);
  assert.equal(await list.count(), 5);
  assert.equal(await value("theme"), "forest");
  assert(
    !(await p.evaluate(
      () =>
        document.body.textContent.includes("test-locked") ||
        document.body.textContent.includes("test-parent"),
    )),
  );
  console.log("通过 · 真实工具栏入口、首次授权、主机及路径范围、默认不显示值");

  const names = await list.allInnerTexts();
  assert(names.some((n) => n.includes("shared") && n.includes("上级域名")));
  assert(names.every((n) => !n.includes("forest") && !n.includes("elsewhere") && !n.includes("different")));

  // 网站增删和变更自动显示，输入草稿不被外部变化覆盖。
  await p.locator("#search").fill("auto");
  await ctx.addCookies([make("auto-view", "first")]);
  await row("auto-view", "/").waitFor();
  await ctx.addCookies([make("auto-view", "second")]);
  await p.waitForTimeout(360);
  assert.equal(await p.locator("#search").inputValue(), "auto");
  await row("auto-view", "/").click();
  assert.equal(await get("值").inputValue(), "second");
  await get("值").fill("my draft");
  await ctx.addCookies([make("auto-view", "third")]);
  await p.getByText(/已保留当前操作/).waitFor();
  assert.equal(await get("值").inputValue(), "my draft");
  await click("保存");
  await ready();
  assert.match(await p.locator("#notice").innerText(), /更新/);
  assert.equal(await value("auto-view"), "third");
  await click("取消");
  await ctx.clearCookies({ name: "auto-view" });
  await row("auto-view", "/").waitFor({ state: "detached" });
  await p.locator("#search").fill("");
  console.log("通过 · 实时增删改、保留筛选和输入草稿、提交前拒绝过时值");

  await row("theme", "/team").click();
  await get("路径").fill("/");
  await click("保存");
  await ready();
  assert.match(await p.locator("#notice").innerText(), /已存在/);
  assert.equal(await value("theme", "/team"), "iris");
  assert.equal(await value("theme"), "forest");
  await get("名称").fill("palette");
  await get("路径").fill("/archive");
  await get("域名").selectOption(".notes.example.test");
  await p.setViewportSize({ width: 480, height: 720 });
  await snap(p, "move");
  await click("保存");
  await status();
  assert(
    (await read()).some(
      (e) =>
        e.name === "palette" &&
        e.domain === ".notes.example.test" &&
        e.path === "/archive" &&
        e.value === "iris",
    ),
  );
  assert.equal(await value("theme", "/team"), undefined);
  assert(await get("包含本站其他路径").isChecked());
  await row("palette", "/archive").click();
  await get("名称").fill("theme");
  await get("路径").fill("/team");
  await get("域名").selectOption("notes.example.test");
  await click("保存");
  await status();
  assert.equal(await value("palette", "/archive"), undefined);
  assert.equal(await value("theme", "/team"), "iris");
  await get("包含本站其他路径").uncheck();
  await status();
  await p.setViewportSize({ width: 480, height: 636 });
  console.log("通过 · 更名、域范围、路径迁移及目标冲突");

  await p.locator(".row").filter({ hasText: "sessionid" }).click();
  assert.equal(await p.locator(".editor input").count(), 0);
  await click("收起");
  await p.locator("#search").fill("theme");
  assert.equal(await list.count(), 2);
  await row("theme", "/team").click();
  assert(await get("值").evaluate((e) => getComputedStyle(e).webkitTextSecurity === "disc"));
  await click("显示值");
  assert.equal(await get("值").inputValue(), "iris");
  await get("值").fill("discarded");
  await p.keyboard.press("Escape");
  assert.equal(await value("theme", "/team"), "iris");
  assert.equal(await p.evaluate(() => document.activeElement?.classList.contains("row")), true);
  await row("theme", "/team").click();
  await get("值").fill("summer");
  await click("保存");
  await status();
  assert.equal(await value("theme", "/team"), "summer");
  assert.equal(await value("theme"), "forest");
  await row("theme", "/team").click();
  await click("删除");
  assert.equal(await value("theme", "/team"), "summer");
  await click("确认删除");
  await status();
  assert.equal(await value("theme", "/team"), undefined);
  assert.equal(await value("theme"), "forest");
  console.log("通过 · 敏感项只读、搜索、显示隐藏、Esc 撤销、编辑和确认删除仅影响选中的路径");
  await p.locator("#search").fill("");
  await click("新建");
  await get("名称").fill("layout");
  await get("值").fill("compact");
  await get("SameSite").selectOption("strict");
  await get("仅限会话").uncheck();
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await snap(p, "edit-dark");
  await click("保存");
  await status();
  assert.equal(await value("layout"), "compact");
  assert(
    (await read()).some(
      (e) => e.name === "layout" && e.sameSite === "Strict" && e.expires > Date.now() / 1000,
    ),
  );
  await row("layout", "/").click();
  await get("值").fill("pending");
  await ctx.addCookies([make("layout", "different-window")]);
  await click("保存");
  await ready();
  assert.match(await p.locator("#notice").innerText(), /更新/);
  assert.equal(await value("layout"), "different-window");
  await click("取消");
  await click("刷新列表");
  await status();
  console.log("通过 · 会话与到期时间、SameSite、跨窗口冲突不覆盖");
  const raw = JSON.stringify([
    { name: "layout", value: "grid" },
    { name: "sessionid", httpOnly: true, value: "skip" },
    { name: "region", value: "north", domain: "notes.example.test", secure: true, path: "/team" },
  ]);
  await click("导入");
  await get("导入内容").fill(
    JSON.stringify([{ name: "bad", value: "ignore", domain: "other.example.test" }]),
  );
  await click("预览导入");
  await ready();
  assert.match(await p.locator("#notice").innerText(), /其他主机/);
  assert.equal(await value("bad"), undefined);
  await get("导入内容").fill(raw);
  await click("预览导入");
  await status();
  await snap(p, "preview");
  assert.match(await p.locator("#transfer").innerText(), /排除 1 条受保护/);
  assert(
    !(await p
      .locator("#transfer")
      .innerText()
      .then((t) => t.includes("sessionid"))),
  );
  assert.equal(await p.locator(".plan").count(), 2);
  assert.equal(await value("region", "/team"), undefined);
  await click("返回修改");
  assert.equal(await get("导入内容").inputValue(), raw);
  await click("预览导入");
  await status();
  await click("确认导入 2 条");
  await status();
  assert.equal(await value("layout"), "grid");
  assert.equal(await value("region", "/team"), "north");
  await click("导出");
  assert(
    !(await p
      .locator("#transfer")
      .innerText()
      .then((t) => /sessionid|shared/.test(t))),
  );
  assert(await get("保存文件").isDisabled());
  await p.locator(".pick").filter({ hasText: "region" }).click();
  assert.equal(await get("导出格式").inputValue(), "");
  await get("导出格式").selectOption("json");
  await click("设为默认");
  await status();
  assert.equal(
    await p.evaluate(
      async () =>
        (await chrome.storage.local.get("air.cookies.exportFormat.v1"))["air.cookies.exportFormat.v1"],
    ),
    "json",
  );
  await snap(p, "default");
  const download = p.waitForEvent("download");
  await click("保存文件");
  const file = await download;
  const content = JSON.parse(fs.readFileSync(await file.path(), "utf8"));
  assert.equal(content.length, 1);
  assert.deepEqual([content[0].name, content[0].value, content[0].path], ["region", "north", "/team"]);
  await ready();
  // 使用隔离剪贴板替身，不覆盖桌面剪贴板。
  await p.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copiedText = value;
        },
      },
    }),
  );
  await get("导出格式").selectOption("header");
  await click("复制");
  await status();
  assert.equal(await p.evaluate(() => window.copiedText), "region=north");
  await get("导出格式").selectOption("netscape");
  await click("复制");
  await status();
  assert((await p.evaluate(() => window.copiedText)).includes("\tregion\tnorth"));
  await click("取消");
  await click("导入");
  await get("选择文件").setInputFiles({
    name: "example.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("compact=1; zone=test"),
  });
  await p.waitForFunction(() => document.querySelector("textarea")?.value.includes("compact=1"));
  await click("预览导入");
  await status();
  await click("确认导入 2 条");
  await status();
  assert.equal(await value("compact"), "1");
  assert.equal(await value("zone"), "test");
  console.log("通过 · 跨站导入拒绝、导入预览与确认、勾选导出、文件导入");
  await p.setViewportSize({ width: 340, height: 570 });
  await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await click("新建");
  await get("名称").fill("long_" + "abc".repeat(70));
  await get("值").fill("text".repeat(240));
  await click("保存");
  await status();
  await snap(p, "small");
  assert(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("#result").scrollWidth <= document.querySelector("#result").clientWidth + 1,
    ),
  );
  await p.locator("#search").fill("none_found");
  assert.equal(await list.count(), 0);
  assert(await p.locator(".empty").isVisible());
  await p.keyboard.press("Escape");
  assert((await list.count()) > 0);
  assert.equal(await value("sessionid"), "test-locked");
  assert.equal(await value("shared"), "test-parent");
  assert.equal(await value("different"), "other-host");
  assert.equal(await value("elsewhere", "/admin"), "not-in-this-path");
  assert.equal(await web.evaluate(() => document.body.innerText), "离线测试页面");
  await row("language", "/").click();
  await get("值").fill("no-write");
  await web.goto(origin + "/team/changed");
  await p.locator("#notice").waitFor();
  assert.equal(await p.locator(".row, .editor").count(), 0);
  assert.equal(await value("language"), "zh-CN");
  await p.close();
  await web.goto(target);
  const another = await open();
  await another.locator(".row").first().waitFor();
  await another.locator("#export").click();
  assert.equal(await another.getByLabel("导出格式", { exact: true }).inputValue(), "json");
  await another.getByRole("button", { name: "恢复每次询问", exact: true }).click();
  await another.locator("main:not([aria-busy])").waitFor();
  await another.keyboard.press("Escape");

  // 先取消，再故意制造冲突，最后在临时配置中确认。清空不受搜索筛选影响。
  await another.setViewportSize({ width: 350, height: 630 });
  await another.locator("#search").fill("language");
  const clear = async () => {
    await another.getByRole("button", { name: "清空本站", exact: true }).click();
    await another.locator(".destructive").waitFor();
  };
  const numberBefore = (await read()).length;
  await clear();
  assert((await another.locator("#transfer").innerText()).includes("/admin"));
  assert(!(await another.locator("#transfer").innerText()).includes("sessionid"));
  await another.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await read()).length, numberBefore);
  await clear();
  await ctx.addCookies([make("late", "new")]);
  await another.locator(".destructive").click();
  await another.locator("#notice").waitFor();
  assert.equal((await read()).length, numberBefore + 1);
  await another.keyboard.press("Escape");
  await clear();
  await snap(another, "clear");
  assert(await another.evaluate(() => document.body.scrollWidth <= innerWidth));
  await another.locator(".destructive").click();
  await another.getByText(/已清空本站/).waitFor();
  assert.equal(await value("theme"), undefined);
  assert.equal(await value("elsewhere", "/admin"), undefined);
  assert.equal(await value("late"), undefined);
  assert.equal(await value("sessionid"), "test-locked");
  assert.equal(await value("shared"), "test-parent");
  assert.equal(await value("different"), "other-host");
  console.log("通过 · 清空所有路径、确认前重验、保留只读和外域、窄屏无裁切");
  await another.getByRole("button", { name: "撤销权限", exact: true }).click();
  await another.locator("#notice").waitFor();
  assert.equal(await granted(), false);
  assert.equal(await another.locator(".row").count(), 0);
  await another.close();
  const denied = await open();
  await denied.locator("#allow").waitFor();
  const cancelled = denied.waitForEvent("close");
  await denied.getByRole("button", { name: "取消", exact: true }).click();
  await cancelled;
  assert(!(await granted()));
  const reopened = await open();
  await reopened.locator("#allow").click();
  await reopened.locator(".row").first().waitFor();
  const privacy = await ctx.newPage();
  await privacy.goto(base + "options.html#privacy");
  const preferred = privacy.getByLabel("默认导出格式", { exact: true });
  assert.equal(await preferred.inputValue(), "ask");
  await preferred.selectOption("netscape");
  await privacy.waitForFunction(
    async () =>
      (await chrome.storage.local.get("air.cookies.exportFormat.v1"))["air.cookies.exportFormat.v1"] ===
      "netscape",
  );
  await privacy.getByRole("button", { name: "撤销 Cookie 权限", exact: true }).click();
  await reopened.locator("#notice").waitFor();
  assert(!(await granted()));
  assert.equal(await reopened.locator(".row, .editor").count(), 0);
  await privacy.close();
  await reopened.close();
  console.log("通过 · 网络与隐私设置撤权、未授权取消、请求头和 Netscape 复制");
  assert(
    await sw.evaluate(async (pattern) => chrome.permissions.contains({ origins: [pattern] }), origin + "/*"),
  );
  const stored = await sw.evaluate(async () =>
    JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]),
  );
  assert(!/test-locked|test-parent|no-write|different-window/.test(stored));
  console.log("通过 · 窄屏和长名称、空状态、导航后清空、撤权不移除其他网站能力");

  for (const file of ["popup.js", "background.js", "options.js"])
    assert.doesNotMatch(
      fs.readFileSync(path.join(ext, file), "utf8"),
      /chrome\.cookies\.(?:getAll|set|remove)\(/,
    );
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
} finally {
  await ctx?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
