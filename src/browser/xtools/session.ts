// [INPUT] 本地评分与当前过滤状态，不接受推文、简介和名单
// [OUTPUT] 在已启用的 X 页面间复用本次浏览器会话的判断
// [ROLE] 只缓存受限的统计摘要，关闭功能即清理，不写长期存储
import { minSamples, minTargets, maxSamples, type Insight } from "./insights";
import { key, readSite } from "../enhancements/config";
import { parseRules, ruleKey } from "./rules";

const cacheKey = "air.x.ratings";
const ttl = 6 * 3600_000;
type Rating = { handle: string; at: number; summary: Insight };
function clean(value: Insight) {
  const { count, targets, score, verdict, details, repetition, fast, strong } = value;
  if (
    !Number.isInteger(count) ||
    count < minSamples ||
    count > maxSamples ||
    !Number.isInteger(targets) ||
    targets < minTargets ||
    targets > count ||
    !["suspect_ai", "likely_human", "uncertain"].includes(verdict) ||
    score === undefined ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > 100 ||
    !Number.isInteger(repetition) ||
    repetition < 0 ||
    repetition > 100 ||
    !(fast === null || (Number.isInteger(fast) && fast >= 0 && fast <= 100)) ||
    !Array.isArray(details) ||
    !details.every((s) => typeof s === "string" && s.length <= 120)
  )
    throw Error("无效的统计");
  return {
    count,
    targets,
    score,
    verdict,
    details: details.slice(0, 8),
    repetition,
    fast,
    strong: strong === true,
  };
}
export function ratings(update?: [string, Insight][]) {
  return navigator.locks.request(cacheKey, async () => {
    const cfg = await readSite("x");
    const { ai } = parseRules((await chrome.storage.local.get(ruleKey))[ruleKey]);
    if (!cfg.enabled || !cfg.filter || !ai) {
      await chrome.storage.session.remove(cacheKey);
      return [];
    }
    const now = Date.now();
    const previous = (await chrome.storage.session.get(cacheKey))[cacheKey] as Rating[] | undefined;
    const rows = new Map<string, Rating>();
    for (const entry of previous ?? []) if (entry.at + ttl > now) rows.set(entry.handle, entry);
    if (update) {
      if (!Array.isArray(update) || update.length > 160) return false;
      for (const [handle, summary] of update) {
        if (typeof handle !== "string" || !/^\w{1,15}$/.test(handle)) return false;
        const result = clean(summary);
        rows.delete(handle);
        rows.set(handle, { handle, summary: result, at: now });
      }
    }
    const fresh = [...rows.values()].slice(-160);
    if (update || fresh.length !== (previous?.length ?? 0))
      await chrome.storage.session.set({ [cacheKey]: fresh });
    return update ? true : fresh;
  });
}
export function registerCleanup() {
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes[ruleKey] || changes[key("x")]) void ratings().catch(() => {});
  });
}
