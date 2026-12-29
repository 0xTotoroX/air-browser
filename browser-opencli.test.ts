// [INPUT] 示例命令和临时安装，所有权限与会话均为测试数据
// [OUTPUT] 专用版的权限、升级、撤回、限制与来源检查
// [ROLE] 禁止连接实际守护进程或访问浏览器个人目录
import { test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { browserManifest } from "./browser-package.mjs";
import { moduleFiles } from "./lorelab-package.mjs";
import { allowed, dispatcher } from "./src/browser/soot/opencli/policy";
import { bridgeGrants, pluginVersion } from "./src/browser/soot/opencli/config";

const id = "sample";
const route = { id, surface: "adapter", session: "site:bilibili" };
test("OpenCLI 只供采集页和 Soota 临时会话，不接收浏览器任意管理指令", () => {
  expect(allowed({ ...route, action: "navigate", url: "https://www.bilibili.com/" })).toBe(true);
  for (const action of [
    "cookies",
    "wait-download",
    "chrome-describe",
    "cdp",
    "set-file-input",
    "bind",
    "screenshot",
  ])
    expect(allowed({ ...route, action })).toBe(false);
  expect(allowed({ ...route, action: "exec", code: "document.cookie" })).toBe(false);
  expect(allowed({ ...route, action: "exec", code: "cookieStore.getAll()" })).toBe(false);
  for (const url of [
    "not an address",
    "chrome://settings",
    "file:///tmp",
    "data:text/html,0",
    "https://someone@example.test",
    "javascript:void(0)",
  ])
    expect(allowed({ ...route, action: "navigate", url })).toBe(false);
  for (const session of ["", "user", "site:", "site:name:abc/def"])
    expect(allowed({ ...route, session, action: "exec" })).toBe(false);
  const playback = {
    id,
    session: "soota-captions-" + "a".repeat(16),
    surface: "browser",
    action: "navigate",
  };
  expect(allowed({ ...playback, url: "https://v.qq.com/x" })).toBe(true);
  expect(allowed({ ...playback, url: "https://qq.com.bad.test/x" })).toBe(false);
  expect(allowed({ ...playback, url: "https://notqq.com/x" })).toBe(false);
});

test("拒绝跨配置、已过期和关闭后的请求，采集只用后台窗口", async () => {
  let on = true;
  const forward = dispatcher({ tabs: { onRemoved: { addListener() {} } } } as any, () => on);
  let calls = 0;
  const exec = async (c: any) => {
    calls++;
    expect(c.windowMode).toBe("background");
    return { id, ok: true };
  };
  const cmd = { ...route, action: "exec", code: "location.href", windowMode: "foreground" as const };
  expect((await forward({ ...cmd, contextId: "other" }, "self", exec)).ok).toBe(false);
  expect((await forward({ ...cmd, deadlineAt: 1 }, "self", exec)).ok).toBe(false);
  expect(
    (
      await forward(
        { ...cmd, action: "chrome-call", surface: "browser", chromeMethod: "tabs.remove", chromeArgs: [156] },
        "self",
        exec,
      )
    ).ok,
  ).toBe(false);
  expect((await forward(cmd, "self", exec)).ok).toBe(true);
  on = false;
  expect((await forward(cmd, "self", exec)).ok).toBe(false);
  expect(calls).toBe(1);
});

test("通用版不带调试权限，专用安装只增加调试并可保留或移除组件", () => {
  expect(browserManifest.permissions).not.toContain("debugger");
  expect(browserManifest.optional_permissions).not.toContain("debugger");
  expect(bridgeGrants.permissions).toEqual(["tabs", "tabGroups", "alarms"]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "air-bridge-install-"));
  try {
    const source = path.join(root, "source");
    fs.cpSync(import.meta.dir, source, {
      recursive: true,
      filter: (p) =>
        ![".git", "build", "artifacts", "node_modules"].includes(path.relative(import.meta.dir, p)),
    });
    const target = path.join(root, "installed"),
      component = path.join(root, "lore");
    const run = (script: string, ...args: string[]) =>
      execFileSync(
        process.execPath.includes("/bun") ? "node" : process.execPath,
        [path.join(source, script), "browser", ...args],
        { stdio: "pipe", env: { ...process.env, TMPDIR: root } },
      );
    const install = (...args: string[]) => run("install.mjs", target, ...args);
    const manifest = () => JSON.parse(fs.readFileSync(path.join(target, "manifest.json"), "utf-8"));
    const file = (name: string) => path.join(target, "opencli", name);
    run("build.mjs");
    expect(fs.existsSync(path.join(source, "build/browser/opencli"))).toBe(false);
    expect(() => install("--opencli")).toThrow();
    expect(() => install("--remove-opencli")).toThrow();
    fs.mkdirSync(component);
    const files: Record<string, string> = {};
    for (const name of moduleFiles) {
      fs.writeFileSync(path.join(component, name), name);
      files[name] = createHash("sha256").update(name).digest("hex");
    }
    fs.writeFileSync(
      path.join(component, "module.json"),
      JSON.stringify({ id: "lorelab.summary", api: 1, version: "1.0.0", files }),
    );
    install("--lorelab", component);
    const previous = manifest();
    expect(previous.permissions).not.toContain("debugger");
    expect(fs.existsSync(file("bridge.js"))).toBe(false);
    const orders = path.join(target, "group-order.json");
    fs.writeFileSync(orders, "[2,1]");
    fs.mkdirSync(path.dirname(file("x")));
    fs.writeFileSync(file("x"), "unrelated");
    expect(() => install("--upgrade", "--opencli")).toThrow();
    fs.unlinkSync(file("x"));
    install("--upgrade", "--opencli");
    const next = manifest();
    expect(next.permissions).toEqual([...previous.permissions, "debugger"]);
    expect(next.optional_permissions).toEqual(previous.optional_permissions);
    expect(next.optional_host_permissions).toEqual(previous.optional_host_permissions);
    expect(fs.readFileSync(file("NOTICE.txt"), "utf-8")).toContain(pluginVersion);
    expect(fs.readFileSync(file("LICENSE"), "utf-8")).toContain("Apache License");
    fs.unlinkSync(file("idle.html"));
    install("--upgrade");
    expect(fs.existsSync(file("idle.html"))).toBe(true);
    expect(manifest()).toEqual(next);
    expect(() => install("--upgrade", "--opencli", "--remove-opencli")).toThrow();
    install("--upgrade", "--remove-opencli");
    expect(manifest()).toEqual(previous);
    expect(fs.existsSync(file("bridge.js"))).toBe(false);
    expect(fs.readFileSync(orders, "utf8")).toBe("[2,1]");
    expect(fs.existsSync(path.join(target, "lorelab", "background.js"))).toBe(true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
