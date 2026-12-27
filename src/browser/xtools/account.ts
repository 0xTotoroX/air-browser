// [INPUT] 页面公开资料、已关注关系、用户设置的组合条件
// [OUTPUT] 规范化的账号条件、匹配结果及可见证据
// [ROLE] 未知值不参加数值判断。保护优先，多个条件须同时成立
import { normalized } from "./language";

export type Facts = {
  handle: string;
  name?: string;
  bio?: string;
  followers?: number;
  following?: number;
  joined?: number;
  verified?: boolean;
  followed?: boolean;
  self?: boolean;
};
export type AccountRule = {
  days?: number;
  followers?: number;
  ratio?: number;
  bio?: string;
  name?: string;
  blue?: "only" | "skip";
};
export const suggestedRule: AccountRule = { days: 30, followers: 20, ratio: 10 };
export const maxConditions = 20;
export function parseConditions(value: unknown): AccountRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxConditions) throw Error("最多可用 20 组账号条件");
  return value.map((item, i) => {
    const invalid = () => Error("第 " + (i + 1) + " 组账号条件无效，请核对数值或关键词");
    if (!item || typeof item !== "object") throw invalid();
    const rule: AccountRule = {};
    for (const k of ["days", "followers", "ratio"] as const) {
      const n = item[k];
      if (n === undefined) continue;
      if (!Number.isSafeInteger(n) || n < (k === "ratio" ? 1 : 0) || n > (k === "days" ? 36500 : 1e9))
        throw invalid();
      rule[k] = n;
    }
    for (const k of ["bio", "name"] as const) {
      if (item[k] === undefined) continue;
      if (typeof item[k] !== "string" || item[k].length > 180 || !normalized(item[k])) throw invalid();
      rule[k] = item[k].trim();
    }
    if (item.blue !== undefined) {
      if (!["only", "skip"].includes(item.blue)) throw invalid();
      rule.blue = item.blue;
    }
    if (!Object.keys(rule).length) throw Error("请填写第 " + (i + 1) + " 组的条件或移除空白组");
    return rule;
  });
}
export function daysOld(f: Facts, now = Date.now()) {
  if (f.joined !== undefined && Number.isFinite(f.joined) && f.joined > 0 && f.joined <= now)
    return Math.floor((now - f.joined) / 86400000);
}
export function ratioOf(f: Facts) {
  if (f.followers !== undefined && f.following !== undefined) return f.following / Math.max(1, f.followers);
}
function someWord(s: string, field: string) {
  const haystack = normalized(field);
  return s
    .split(/[,，\n]/)
    .map(normalized)
    .some((w) => w && haystack.includes(w));
}
export function matchAccount(f: Facts, conditions: AccountRule[], now = Date.now()) {
  const age = daysOld(f, now),
    ratio = ratioOf(f);
  for (const [i, c] of conditions.entries()) {
    if (!Object.keys(c).length) continue;
    if (c.days !== undefined && (age === undefined || age > c.days)) continue;
    if (c.followers !== undefined && (f.followers === undefined || f.followers > c.followers)) continue;
    if (c.ratio !== undefined && (ratio === undefined || ratio < c.ratio)) continue;
    if (c.bio && !someWord(c.bio, f.bio || "")) continue;
    if (c.name && !someWord(c.name, f.name || "") && !someWord(c.name, f.handle)) continue;
    if (c.blue && f.verified !== (c.blue === "only")) continue;
    return {
      index: i,
      details: [
        c.days !== undefined && "注册 " + age + " 天",
        c.followers !== undefined && "粉丝 " + f.followers,
        c.ratio !== undefined && "关注与粉丝比 " + Number(ratio!.toFixed(2)),
        c.name && "账号或昵称匹配",
        c.bio && "简介匹配",
        c.blue && (f.verified ? "已认证" : "未认证"),
      ].filter((s): s is string => typeof s === "string" && !!s),
    };
  }
}
