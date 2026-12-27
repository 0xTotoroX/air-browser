// [INPUT] X 顶层页面的可见推文、打开回看的操作和本机过滤类别计数
// [OUTPUT] 按权限和回看开关确认写入，在独立扩展页面展示
// [ROLE] 后台仅接受 X 站点写入，过滤只记分类数字，不向页面返回记录或搜索结果
import { catalog, readSite } from "../enhancements/config";
import { tweet } from "./model";
import { saveVisit } from "./store";
import { reasons, scope, statsKey } from "./rules";

export function registerRewind() {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!["air.x.seen", "air.x.open", "air.x.hits"].includes(msg?.type)) return;
    if (
      sender.id !== chrome.runtime.id ||
      !sender.tab ||
      sender.tab.incognito ||
      sender.frameId !== 0 ||
      !sender.url
    )
      return;
    const url = new URL(sender.url);
    if (url.protocol !== "https:" || !catalog.x.hosts.includes(url.hostname)) return;
    const now = Date.now();
    void (async () => {
      const cfg = await readSite("x");
      if (!cfg.enabled || !(await chrome.permissions.contains({ origins: [url.origin + "/*"] }))) return false;
      if (msg.type === "air.x.hits") {
        if (!cfg.filter || !scope(url.pathname)) return false;
        return navigator.locks.request(statsKey, async () => {
          const prior = (await chrome.storage.local.get(statsKey))[statsKey] ?? {};
          for (const reason of reasons) {
            const n = msg.hits?.[reason];
            if (Number.isSafeInteger(n) && n > 0 && n < 10000) prior[reason] = (prior[reason] ?? 0) + n;
          }
          await chrome.storage.local.set({ [statsKey]: prior });
          return true;
        });
      }
      if (!cfg.record) return false;
      if (msg.type === "air.x.open") {
        await chrome.tabs.create({ url: chrome.runtime.getURL("rewind.html") });
      } else {
        if (url.pathname !== "/home") return false;
        const row = tweet(msg.item);
        await saveVisit({ ...row, first: now, last: now, visits: 1 }, msg.update === true);
      }
      return true;
    })().then(reply, () => reply(false));
    return true;
  });
}
