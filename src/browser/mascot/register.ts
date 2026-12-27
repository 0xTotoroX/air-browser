// [INPUT] 悬浮开关、页面授权和已登记的 Air 工具
// [OUTPUT] 顶层小煤球脚本与动作分派，按文档转交 X 账号分析
// [ROLE] 仅处理本扩展顶层文档的可信请求，沿用原工具的启用和文档校验
import { allSites, readAll, sitePattern } from "../core/settings";
import { snapshot, runCommand, selectColor } from "../core/dispatch";
import {
  available,
  hiddenKey,
  isAction,
  isSummary,
  mascotKey,
  mascotScript,
  parseMascot,
  type Mascot,
} from "./actions";
import { catalog, readSite } from "../enhancements/config";
import { inspectable } from "../xtools/profile";
import { readSoot } from "../soot/config";
const ids = [mascotScript];
async function register(on: boolean) {
  const old = (await chrome.scripting.getRegisteredContentScripts({ ids }))[0];
  if (!on) {
    if (old) await chrome.scripting.unregisterContentScripts({ ids });
    return;
  }
  const item: chrome.scripting.RegisteredContentScript = {
    id: mascotScript,
    matches: allSites,
    js: ["mascot.js"],
    runAt: "document_idle",
    persistAcrossSessions: true,
  };
  if (!old) await chrome.scripting.registerContentScripts([item]);
  else if (old.js?.[0] !== "mascot.js") await chrome.scripting.updateContentScripts([item]);
}
async function sync(edit?: Partial<Mascot>) {
  return navigator.locks.request(mascotKey, async () => {
    const before = parseMascot((await chrome.storage.local.get(mascotKey))[mascotKey]);
    const next = parseMascot({ ...before, ...edit });
    if (next.enabled && !(await chrome.permissions.contains({ origins: allSites }))) {
      if (edit?.enabled) throw Error("尚未获得网页访问权限");
      next.enabled = false;
    }
    try {
      await register(next.enabled);
      if (JSON.stringify(next) !== JSON.stringify(before))
        await chrome.storage.local.set({ [mascotKey]: next });
      if (
        JSON.stringify(parseMascot((await chrome.storage.local.get(mascotKey))[mascotKey])) !==
        JSON.stringify(next)
      )
        throw Error("悬浮设置未保存");
    } catch (e) {
      const restore = edit && before.enabled && (await chrome.permissions.contains({ origins: allSites }));
      await register(!!restore).catch(() => {});
      await chrome.storage.local.set({ [mascotKey]: { ...before, enabled: !!restore } });
      throw e;
    }
    if (next.enabled && (!edit || !before.enabled)) {
      const tabs = await chrome.tabs.query({ url: allSites });
      void Promise.allSettled(
        tabs
          .filter((t) => t.id != null && !t.incognito && !t.discarded)
          .map((t) => chrome.scripting.executeScript({ target: { tabId: t.id! }, files: ["mascot.js"] })),
      );
    }
  });
}
async function run(id: unknown, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab,
    documentId = sender.documentId;
  if (
    !isAction(id) ||
    isSummary(id) ||
    !tab?.active ||
    tab.incognito ||
    tab.id == null ||
    !documentId ||
    sender.frameId !== 0 ||
    !sitePattern(sender.url)
  )
    throw Error("页面已切换");
  const hidden = hiddenKey(new URL(sender.url!).origin);
  const data = await chrome.storage.local.get([mascotKey, hidden]);
  if (!parseMascot(data[mascotKey]).enabled || data[hidden] === true) throw Error("已关闭悬浮入口");
  if (id === "x-account") {
    const url = new URL(sender.url!);
    if (
      url.protocol !== "https:" ||
      !catalog.x.hosts.includes(url.hostname) ||
      !inspectable(url.pathname) ||
      !(await readSite("x")).enabled
    )
      throw Error("请在已启用增强的 X 账号页打开");
    if (
      !(await chrome.tabs.sendMessage(tab.id, { type: "air.x.inspect" }, { documentId }).catch(() => false))
    )
      throw Error("未找到账号，请刷新 X 页面");
    return;
  }
  const choices = available(await readAll(), await readSoot());
  if (!choices.includes(id)) throw Error("请先开启这个工具");
  const state = await snapshot(tab.id, id === "pip");
  if (state.documentId !== documentId) throw Error("原页面已切换");
  if (id === "panel")
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, documentIds: [documentId] },
      files: ["popup.js"],
    });
  else if (id === "settings") await chrome.runtime.openOptionsPage();
  else if (id === "color") await selectColor(tab.id, state);
  else if (id === "reader" || id === "outline" || id === "image-preview" || id === "pip")
    await runCommand(tab.id, state, id);
}
export function registerMascot() {
  const restore = () => void sync().catch(() => console.warn("Air 无法恢复网页快捷入口"));
  chrome.runtime.onInstalled.addListener(restore);
  chrome.runtime.onStartup.addListener(restore);
  chrome.permissions.onRemoved.addListener(restore);
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    let task: Promise<unknown>;
    if (
      msg?.type === "air.mascot.edit" &&
      sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL("options.html")
    ) {
      if (msg.key === "enabled" && typeof msg.value === "boolean") task = sync({ enabled: msg.value });
      else if ((msg.key === "primary" || msg.key === "secondary") && isAction(msg.value))
        task = sync({ [msg.key]: msg.value });
      else return;
    } else if (msg?.type === "air.mascot.run") task = run(msg.action, sender);
    else return;
    void task.then(
      () => reply({ ok: true }),
      (err) => reply({ ok: false, message: err.message }),
    );
    return true;
  });
}
