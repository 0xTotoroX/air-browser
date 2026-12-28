// [INPUT] X 顶层页推文、过滤统计、账号操作、关注保护和会话评分
// [OUTPUT] 分别核对回看、过滤和按需账号分析，管理临时页与扩展本机设置
// [ROLE] 仅接受授权站点的顶层文档，不向网页返回回看记录或正文
import { catalog, readSite } from "../enhancements/config";
import { tweet } from "./model";
import { saveVisit } from "./store";
import { reasons, scope, statsKey, ruleKey, parseRules } from "./rules";
import { blockLocally, mergeFollows } from "./protection";
import { profileOf } from "./profile";
import { registerSampling } from "./sample-job";
import { registerDrawer } from "./drawer-host";
import { ratings, registerCleanup } from "./session";

export function registerRewind() {
  registerCleanup();
  registerDrawer();
  registerSampling();
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (
      !["air.x.seen", "air.x.open", "air.x.hits", "air.x.follow", "air.x.block", "air.x.ratings"].includes(
        msg?.type,
      )
    )
      return;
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
      if (!cfg.enabled || !(await chrome.permissions.contains({ origins: [url.origin + "/*"] })))
        return false;
      if (["air.x.block", "air.x.follow", "air.x.ratings"].includes(msg.type)) {
        if (!cfg.filter || !(scope(url.pathname) || profileOf(url.pathname))) return false;
        if (msg.type === "air.x.ratings") return ratings(msg.update);
        if (msg.type === "air.x.block")
          return typeof msg.block === "boolean" && blockLocally(msg.handle, msg.block);
        const rules = parseRules((await chrome.storage.local.get(ruleKey))[ruleKey]);
        if (!rules.protect || !rules.remember || !Array.isArray(msg.handles) || msg.handles.length > 300)
          return false;
        await mergeFollows(msg.handles);
        return true;
      }
      if (msg.type === "air.x.hits") {
        if (!cfg.filter || !scope(url.pathname)) return false;
        return navigator.locks.request(statsKey, async () => {
          const prior = ((await chrome.storage.local.get(statsKey))[statsKey] ?? {}) as Record<
            string,
            number
          >;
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
