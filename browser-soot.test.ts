// [INPUT] 合成的 LoreLab 组件、权限偏好和原 Air 安装
// [OUTPUT] 默认关闭、固定边界、独立注册和损坏拒绝的验证
// [ROLE] 只在临时目录构造本机组件，不使用真实设置或外网
import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { browserManifest } from "./browser-package.mjs";
import { moduleFiles, prepareLoreLab, readComponent } from "./lorelab-package.mjs";
import { frameRule } from "./src/browser/soot/register";
import { parseSoot, pageURL, captionsKey } from "./src/browser/soot/config";
import { dockSettings } from "./src/browser/mascot/options";
import { hiddenKey, positionKey, parseMascot, available, slots } from "./src/browser/mascot/actions";

test("小煤球默认关闭，其他模块已有全站或原生授权不会启动", () => {
  expect(parseSoot()).toEqual({ enabled: false, local: false, covers: true });
  expect(parseSoot({ enabled: "true", local: 1 } as any).enabled).toBe(false);
  for (const url of [
    "chrome://settings",
    "file:///a",
    "https://gemini.google.com/app",
    "https://a.gemini.google.com/app",
    "about:blank",
    "invalid",
  ])
    expect(pageURL(url)).toBeUndefined();
  expect(pageURL("https://news.test/path")?.hostname).toBe("news.test");
  const rule = frameRule("fixture-extension");
  expect(rule.condition.initiatorDomains).toEqual(["fixture-extension"]);
  expect(rule.condition.requestDomains).toEqual(["gemini.google.com"]);
  expect(rule.condition.urlFilter).toBe("|https://gemini.google.com/");
  expect(rule.condition.resourceTypes).toEqual(["sub_frame"]);
});

test("旧悬浮位置导入不接受任意设置、授权、站点路径或个人正文", () => {
  const xy = { x: 1, y: 0.8 };
  const result = dockSettings({
    lorelabSummaryPosition: xy,
    [captionsKey]: true,
    [hiddenKey("https://sample.test")]: true,
    [hiddenKey("https://sample.test/private")]: true,
    secret: "private",
    "air.summary.v1": { enabled: true },
  });
  expect(result).toEqual({ [positionKey]: xy, [hiddenKey("https://sample.test")]: true });
  expect(() => dockSettings({ [positionKey]: { x: 2, y: 1 } })).toThrow();
  expect(() => dockSettings({ [captionsKey]: true })).toThrow();
});

test("离线组件按契约安装，损坏或额外文件拒绝，保持原生分组和快捷键", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "air-bridge-"));
  try {
    const source = path.join(tmp, "fixture"),
      target = path.join(tmp, "Air");
    fs.mkdirSync(source);
    fs.mkdirSync(target);
    const files: Record<string, string> = {};
    for (const file of moduleFiles) {
      const data = "test " + file;
      fs.writeFileSync(path.join(source, file), data);
      files[file] = createHash("sha256").update(data).digest("hex");
    }
    const index = path.join(source, "module.json"),
      meta = { api: 1, id: "lorelab.summary", files, version: "1.2.3" };
    const manifest = path.join(target, "manifest.json");
    const seed = () =>
      new Map([
        [
          manifest,
          JSON.stringify({
            ...browserManifest,
            permissions: [...browserManifest.permissions, "nativeMessaging"],
          }),
        ],
      ]);
    const updates = seed();
    prepareLoreLab(updates, target, null);
    expect(updates.size).toBe(1);
    fs.writeFileSync(index, JSON.stringify({ ...meta, api: 2 }));
    expect(() => prepareLoreLab(updates, target, null, source)).toThrow();
    expect(updates.size).toBe(1);
    fs.writeFileSync(index, JSON.stringify({ ...meta, files: { ...files, "../../private": "" } }));
    expect(() => readComponent(source)).toThrow();
    fs.writeFileSync(index, JSON.stringify(meta));
    prepareLoreLab(updates, target, null, source);
    const config = JSON.parse(updates.get(manifest)!);
    expect(config.optional_permissions).not.toContain("nativeMessaging");
    expect(config.optional_permissions).toContain("sidePanel");
    expect(config.commands["summarize-current-video"]).not.toHaveProperty("suggested_key");
    for (const [k, v] of Object.entries(browserManifest.commands)) expect(config.commands[k]).toEqual(v);
    for (const [name, value] of updates) {
      fs.mkdirSync(path.dirname(name), { recursive: true });
      fs.writeFileSync(name, value);
    }
    const refreshed = seed();
    prepareLoreLab(refreshed, target, config);
    expect(refreshed.size).toBe(1);
    expect(JSON.parse(refreshed.get(manifest)!)).toEqual(config);
    fs.writeFileSync(path.join(source, "page.js"), "corrupted");
    expect(() => readComponent(source)).toThrow();
    fs.rmSync(path.join(target, "lorelab", "page.js"));
    expect(() => prepareLoreLab(seed(), target, config)).toThrow();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("吉祥物和总结独立，只有已启用工具进入主次和更多动作，取消服务后不会误发", () => {
  const base = parseMascot({ enabled: true });
  const settings = { reader: { enabled: true }, outline: { enabled: false }, color: { enabled: true } } as any;
  const basic = available(settings, parseSoot());
  expect(basic).toEqual(["panel", "reader", "color", "settings"]);
  expect(slots(base, basic)).toEqual({ primary: "panel", secondary: "reader", more: ["color", "settings"] });
  const ll = available(settings, parseSoot({ enabled: true }));
  expect(slots(base, ll).primary).toBe("summarize");
  expect(slots(base, ll).secondary).toBe("chat");
  expect(slots(base, ll).more).not.toContain("local");
  expect(slots({ ...base, primary: "reader" }, ll).primary).toBe("reader");
  expect(available(settings, parseSoot({ enabled: true, local: true }))).toContain("local");
  const x=available(settings,parseSoot(),true);
  expect(x).toContain("x-account");
  expect(slots({...base,primary:"x-account"},x).primary).toBe("x-account");
  expect(slots({...base,primary:"x-account"},basic).primary).toBe("panel");
});
