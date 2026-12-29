// [INPUT] 本仓库发布目录、上次公开的 1.0.0 包、临时配置和合成收藏
// [OUTPUT] 解压可用性、原地升级、扩展身份、分组顺序、权限和两个版本的设置入口
// [ROLE] 只用独立用户目录，安装包不改源码。旧版数据只写入可丢弃副本。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { browserManifest, browserFiles } from "../../browser-package.mjs";
import { readComponent } from "../../lorelab-package.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.AIR_VIDEO_PLAYWRIGHT || "playwright");
const [dir, prior] = process.argv.slice(2);
assert(dir && prior, "请传入发布目录和旧版 ZIP");
const version = browserManifest.version;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "air-release-check-")));
const ext = path.join(home, "extension");
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const expectedId = createHash("sha256")
  .update(ext)
  .digest("hex")
  .slice(0, 32)
  .replace(/[a-f0-9]/g, (x) => String.fromCharCode(97 + parseInt(x, 16)));
const collection = {
  lists: [
    { title: "测试甲组", items: [{ name: "示例甲", url: "https://a.example.org/" }] },
    { title: "测试乙组", items: [{ name: "示例乙", url: "https://b.example.org/" }] },
  ],
};
const order = collection.lists.map((g) => JSON.stringify([g.title, 0])).reverse();
const checksum = fs.readFileSync(path.join(dir, "SHA256SUMS.txt"), "utf8").trim().split("\n");
function unpack(file, target, digest) {
  assert.equal(hash(file), digest);
  const list = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).trim().split("\n");
  assert.equal(new Set(list).size, list.length);
  for (const p of list) assert(!p.startsWith("/") && !p.includes("\\") && !p.split("/").includes(".."));
  fs.mkdirSync(target, { recursive: true });
  execFileSync("unzip", ["-qq", file, "-d", target]);
}
async function probe(old, summary, profile) {
  const ctx = await chromium.launchPersistentContext(path.join(home, profile), {
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home },
    executablePath: process.env.AIR_VIDEO_CHROMIUM,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--no-first-run",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-component-update",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  try {
    const errors = [];
    ctx.on("weberror", (e) => errors.push(e.error().message));
    const page = ctx.pages()[0];
    page.setDefaultTimeout(14000);
    await page.goto("chrome-extension://" + expectedId + "/newtab.html?verify");
    await page.locator("h2:visible").first().waitFor();
    const state = await page.evaluate(() => ({
      id: chrome.runtime.id,
      manifest: chrome.runtime.getManifest(),
      titles: [...document.querySelectorAll("h2")]
        .filter((n) => n.getClientRects().length)
        .map((n) => n.innerText.trim()),
      urls: [...document.querySelectorAll("a[href^='https:']")]
        .filter((n) => n.getClientRects().length)
        .map((n) => n.href),
      order: localStorage.getItem("air.groupOrder.v1"),
    }));
    assert.equal(state.id, expectedId);
    assert.equal(state.manifest.version, old ? "1.0.0" : version);
    if (profile === "upgrade") {
      assert.deepEqual(state.titles, ["测试乙组", "测试甲组"]);
      assert.deepEqual(state.urls, ["https://b.example.org/", "https://a.example.org/"]);
      assert.deepEqual(JSON.parse(state.order), order);
    } else {
      assert.deepEqual(state.titles, ["大模型", "工作"]);
    }
    if (old) return;
    assert.deepEqual(state.manifest.permissions, browserManifest.permissions);
    assert(!state.manifest.key && !state.manifest.host_permissions);
    const action = page.getByRole("button", { name: "编辑收藏" });
    await action.click();
    await page.getByRole("button", { name: "导出", exact: true }).waitFor();
    if (profile === "upgrade") {
      const first = page.locator(".edit-title").first();
      await first.press("Alt+ArrowDown");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await action.waitFor();
      await page.reload();
      await page.locator("h2:visible").first().waitFor();
      assert.deepEqual(await page.locator("h2:visible").allInnerTexts(), ["测试甲组", "测试乙组"]);
      assert.equal(
        await page.evaluate(() => JSON.parse(localStorage.getItem("air.bookmarks.v1")).lists.length),
        2,
      );
    } else {
      await page.getByRole("button", { name: "完成", exact: true }).click();
    }
    await page.goto("chrome-extension://" + expectedId + "/options.html#summary");
    await page.locator(".summary-settings").waitFor();
    if (summary) {
      assert(!(await page.getByLabel("启用 LoreLab").isChecked()));
    } else {
      assert((await page.locator(".summary-settings").innerText()).includes("未包含 LoreLab"));
    }
    assert.equal(await page.getByLabel("OpenCLI 浏览器连接").count(), 0);
    const health = await page.evaluate(async () => ({
      scripts: (await chrome.scripting.getRegisteredContentScripts()).length,
      debugger: !!chrome.debugger,
      stored: !!(await chrome.storage.local.get("air.summary.v1"))["air.summary.v1"]?.enabled,
      errors: !!document.querySelector("#notice:not([hidden])"),
    }));
    assert.deepEqual(health, { scripts: 0, debugger: false, stored: false, errors: false });
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}
try {
  assert(checksum.length >= 1 && checksum.length <= 2);
  const packs = checksum.map((line) => {
    const [digest, name] = line.split("  ");
    assert(["Air-Browser-" + version + ".zip", "Air-Browser-LoreLab-" + version + ".zip"].includes(name));
    const tmp = path.join(home, name + ".dir");
    unpack(path.join(dir, name), tmp, digest);
    const summary = name.includes("-LoreLab-");
    const source = summary ? path.join(tmp, "extension") : tmp;
    const files = [...browserFiles, "bookmarks.json", "THIRD_PARTY_NOTICES.md"];
    if (summary) {
      const bundle = readComponent(path.join(source, "lorelab"));
      files.push(...[...bundle.keys()].map((k) => "lorelab/" + k));
      assert.deepEqual(fs.readdirSync(path.join(tmp, "native")).sort(), [
        "LICENSE",
        "host.py",
        "install.py",
        "public_captions.py",
      ]);
      assert.deepEqual(fs.readdirSync(tmp).sort(), ["README.md", "extension", "native"]);
    }
    const list = fs
      .readdirSync(source, { recursive: true, withFileTypes: true })
      .filter((p) => p.isFile())
      .map((p) => path.relative(source, path.join(p.parentPath, p.name)));
    assert.deepEqual(list.sort(), files.sort());
    return { source, summary };
  });
  const standard = packs.find((p) => !p.summary);
  assert(standard);
  unpack(prior, ext, "78504cdf5ee83ae465898772794474ab68b9d0961f7f1b050de3abab6e4f8c92");
  fs.writeFileSync(path.join(ext, "bookmarks.json"), JSON.stringify(collection));
  fs.writeFileSync(path.join(ext, "group-order.json"), JSON.stringify(order));
  await probe(true, false, "upgrade");
  fs.cpSync(standard.source, ext, { recursive: true, filter: (p) => path.basename(p) !== "bookmarks.json" });
  await probe(false, false, "upgrade");
  console.log("通过 · 1.0.0 原目录升级后 ID、收藏、网址和自定义顺序一致");
  for (const { source, summary } of packs) {
    fs.rmSync(ext, { recursive: true });
    fs.cpSync(source, ext, { recursive: true });
    await probe(false, summary, summary ? "with-module" : "fresh");
    console.log("通过 · " + (summary ? "LoreLab 版" : "标准版") + "，全新安装、编辑入口、权限和默认状态");
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
