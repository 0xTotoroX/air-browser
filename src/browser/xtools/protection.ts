// [INPUT] 明确的已关注账号、本地规则、用户点选的单个账号
// [OUTPUT] 仅含用户名的关注保护名单及可撤销的本地屏蔽
// [ROLE] 在扩展源内串行合并。没有调用 X 的拉黑、静音或关注接口
import { entries, parseRules, ruleKey } from "./rules";

export const followKey = "air.x.protected.v1";
export const limit = 15000;
export function handles(items: unknown): string[] {
  if (!Array.isArray(items) || items.length > limit) throw Error("关注保护最多 15,000 个账号");
  const result = new Set<string>();
  for (const item of items) {
    const name = typeof item === "string" ? item : item?.handle;
    if (typeof name !== "string" || !/^@?\w{1,15}$/.test(name.trim())) throw Error("关注名单中有无效账号");
    result.add(name.trim().replace(/^@/, "").toLowerCase());
  }
  return [...result];
}

export function importedFollows(value: unknown) {
  const config = value as { format?: string; handles?: string[] };
  const list = Array.isArray(value)
    ? value
    : config?.format === "air-x-protection"
      ? config.handles
      : undefined;
  if (!Array.isArray(list) || !list.length) throw Error("请选择关注名单 JSON 或每行一个账号的文本文件");
  return handles(list);
}
export async function mergeFollows(incoming: unknown) {
  const add = handles(incoming);
  return navigator.locks.request(followKey, async () => {
    const stored = handles((await chrome.storage.local.get(followKey))[followKey] ?? []);
    const merged = [...new Set([...stored, ...add])];
    if (merged.length > limit) throw Error("关注保护最多 15,000 个账号");
    if (merged.length > stored.length) await chrome.storage.local.set({ [followKey]: merged });
    return merged.length - stored.length;
  });
}
export async function blockLocally(handle: unknown, block: boolean) {
  if (typeof handle !== "string") return false;
  const [user] = handles([handle]);
  return navigator.locks.request(ruleKey, async () => {
    const data = await chrome.storage.local.get([ruleKey, followKey]);
    const rules = parseRules(data[ruleKey]);
    if (
      block &&
      (rules.allowed.includes(user) || (rules.protect && handles(data[followKey] ?? []).includes(user)))
    )
      return false;
    if (rules.blocked.includes(user) === block) return true;
    rules.blocked = entries(
      "blocked",
      block ? [...rules.blocked, user] : rules.blocked.filter((x) => x !== user),
    );
    await chrome.storage.local.set({ [ruleKey]: rules });
    return parseRules((await chrome.storage.local.get(ruleKey))[ruleKey]).blocked.includes(user) === block;
  });
}
