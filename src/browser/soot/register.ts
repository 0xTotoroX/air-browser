// [INPUT] LoreLab 开关、用户授权和当前扩展 ID
// [OUTPUT] 两项内容脚本、专属侧栏和仅限本扩展发起的 Gemini 子框架规则
// [ROLE] 串行切换并校验实际注册，停用时只撤销本模块的资源
import { installed as hasOpenCLI } from "./opencli/config";
import {
  bundled,
  frameOrigin,
  frameScript,
  grants,
  hostPermission,
  origins,
  pageScript,
  pageURL,
  readSoot,
  sootKey,
  type SootSettings,
} from "./config";

const ids = [pageScript, frameScript];
declare function importScripts(...urls:string[]):void;
const ruleId = 14251;
export function frameRule(extensionId: string): chrome.declarativeNetRequest.Rule {
  return {
    id: ruleId,
    priority: 1,
    condition: {
      initiatorDomains: [extensionId],
      requestDomains: ["gemini.google.com"],
      urlFilter: "|https://gemini.google.com/",
      resourceTypes: ["sub_frame" as chrome.declarativeNetRequest.ResourceType],
    },
    action: {
      type: "modifyHeaders" as chrome.declarativeNetRequest.RuleActionType,
      responseHeaders: [
        "x-frame-options",
        "content-security-policy",
        "content-security-policy-report-only",
      ].map((header) => ({
        header,
        operation: "remove" as chrome.declarativeNetRequest.HeaderOperation,
      })),
    },
  };
}

async function configure(enabled: boolean) {
  const dnr = chrome.declarativeNetRequest,
    side = chrome.sidePanel;
  const previous = await chrome.scripting.getRegisteredContentScripts({ ids });
  if (!enabled) {
    if (previous.length)
      await chrome.scripting.unregisterContentScripts({ ids: previous.map((item) => item.id) });
    if (dnr) await dnr.updateSessionRules({ removeRuleIds: [ruleId] });
    if (side) {
      await side.setOptions({ enabled: false });
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(
        tabs.filter((t) => t.id != null).map((t) => side.setOptions({ tabId: t.id!, enabled: false })),
      );
    }
    return;
  }
  if (!dnr || !side?.open) throw Error("浏览器暂不支持LoreLab 侧栏或未授予权限");
  await dnr.updateSessionRules({ removeRuleIds: [ruleId], addRules: [frameRule(chrome.runtime.id)] });
  const scripts: chrome.scripting.RegisteredContentScript[] = [
    {
      id: pageScript,
      js: ["lorelab/page.js"],
      matches: origins,
      excludeMatches: [frameOrigin],
      runAt: "document_idle",
      persistAcrossSessions: true,
    },
    {
      id: frameScript,
      js: ["lorelab/frame.js"],
      css: ["lorelab/frame.css"],
      matches: [frameOrigin],
      allFrames: true,
      runAt: "document_idle",
      persistAcrossSessions: true,
    },
  ];
  const missing = scripts.filter((s) => !previous.some((p) => p.id === s.id));
  const existing = scripts.filter((s) => previous.some((p) => p.id === s.id));
  if (missing.length) await chrome.scripting.registerContentScripts(missing);
  if (existing.length) await chrome.scripting.updateContentScripts(existing);
  await side.setPanelBehavior({ openPanelOnActionClick: false });
  await side.setOptions({ enabled: true, path: "lorelab/sidepanel.html" });
  const active = await chrome.scripting.getRegisteredContentScripts({ ids });
  const verified = (await dnr.getSessionRules()).some(
    (rule) => rule.id === ruleId && rule.condition.initiatorDomains?.[0] === chrome.runtime.id,
  );
  if (active.length !== ids.length || !verified) throw Error("LoreLab 注册不完整");
}

async function attach() {
  const tabs = await chrome.tabs.query({ url: origins });
  await Promise.allSettled(
    tabs.flatMap((tab) =>
      tab.id == null || tab.discarded || tab.incognito || !pageURL(tab.url)
        ? []
        : [chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["lorelab/page.js"] })],
    ),
  );
}

async function change(edit?: { key: keyof SootSettings; value: boolean }) {
  return navigator.locks.request(sootKey, async () => {
    const before = await readSoot();
    const next = edit ? { ...before, [edit.key]: edit.value } : { ...before };
    if (next.enabled && !(await chrome.permissions.contains(grants))) {
      if (edit?.key === "enabled") throw Error("尚未取得网页和侧栏权限");
      next.enabled = false;
    }
    if (next.local && !(await chrome.permissions.contains(hostPermission))) {
      if (edit?.key === "local" && edit.value) throw Error("授权后才能连接本机 LoreLab");
      next.local = false;
    }
    const reconfigure = !edit || next.enabled !== before.enabled;
    try {
      if (reconfigure && next.enabled) await configure(true);
      if (JSON.stringify(next) !== JSON.stringify(before)) await chrome.storage.local.set({ [sootKey]: next });
      if (
        reconfigure &&
        !next.enabled &&
        (before.enabled || (await chrome.scripting.getRegisteredContentScripts({ ids })).length)
      )
        await configure(false);
      if (JSON.stringify(next) !== JSON.stringify(await readSoot())) throw Error("设置回读不一致");
      if (reconfigure && next.enabled) void attach().catch(() => {});
    } catch (e) {
      const restore = !!edit && before.enabled && (await chrome.permissions.contains(grants));
      await chrome.storage.local.set({ [sootKey]: { ...before, enabled: !!restore } });
      if (reconfigure) await configure(!!restore).catch(() => {});
      throw e;
    }
  });
}
export function registerSoot() {
  if (!bundled()) return;
  // 在事件监听器注册前同步装入随包发布的本地组件。故障只影响该功能。
  try {
    importScripts("lorelab/background.js");
  } catch {
    console.warn("LoreLab 组件无法加载，请重新安装组件");
    return;
  }
  if (hasOpenCLI()) {
    try {
      importScripts("opencli/bridge.js");
    } catch {
      console.warn("OpenCLI 组件无法加载，请检查 Air 专用安装");
    }
  }
  const restore = () => void change().catch(() => console.warn("Air 未能恢复 LoreLab，请检查权限"));
  chrome.runtime.onInstalled.addListener(restore);
  chrome.runtime.onStartup.addListener(restore);
  chrome.permissions.onRemoved.addListener(restore);
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (
      msg?.type !== "air.summary.edit" ||
      sender.id !== chrome.runtime.id ||
      sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL("options.html") ||
      !["enabled", "covers", "local"].includes(msg.key) ||
      typeof msg.value !== "boolean"
    )
      return;
    void change({ key: msg.key, value: msg.value }).then(
      () => reply({ ok: true }),
      (err) => reply({ ok: false, error: err.message }),
    );
    return true;
  });
}
