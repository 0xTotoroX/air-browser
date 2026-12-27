// [INPUT] 原始 X 顶层页面的可见推文和用户打开回看的操作
// [OUTPUT] 按权限和回看开关确认写入，在独立扩展页面展示
// [ROLE] 后台仅接受 X 站点写入，不向内容脚本返回记录或搜索结果
import { catalog, readSite } from "../enhancements/config";
import { tweet } from "./model";
import { saveVisit } from "./store";

export function registerRewind() {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "air.x.seen" && msg?.type !== "air.x.open") return;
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
      if (!cfg.enabled || !cfg.record || !(await chrome.permissions.contains({ origins: [url.origin + "/*"] })))
        return false;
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
