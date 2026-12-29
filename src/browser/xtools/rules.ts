// [INPUT] 个人规则、公开资料、已关注关系、回复内容依据和账号分析
// [OUTPUT] 已验证的设置、内容匹配结果和可解释的折叠理由
// [ROLE] 不联网，不读取账号私有数据，不执行 X 的屏蔽操作
import type { Tweet } from "./model";
import { replyFinding, replyReasons, type ReplyFinding } from "./reply-content";
import { normalized, contentSignal } from "./language";
import { matchAccount, parseConditions, suggestedRule, type AccountRule, type Facts } from "./account";
export { normalized } from "./language";

export const ruleKey = "air.x.filter.rules.v1";
export const statsKey = "air.x.filter.counts.v1";
export const reasons = [
  "指定账号",
  "关键词",
  "正则表达式",
  "疑似引流",
  "疑似虚假赠送",
  "重复灌水",
  "疑似批量回复",
  "账号条件",
  "疑似 AI 回复",
  ...replyReasons,
] as const;
export type Reason = (typeof reasons)[number];
export const switches = {
  home: "首页",
  replies: "推文下的回复",
  search: "搜索结果",
  protect: "保护已关注账号",
  remember: "记住页面确认的关注关系",
  quotes: "关键词也检查引用内容",
  accounts: "检查账号资料",
  ai: "分析公开回复习惯",
  strictAI: "加强识别 AI 回复",
  foldAI: "自动折叠高度疑似 AI 的回复",
  bait: "识别色情引流",
  scams: "识别虚假赠送",
  repeats: "识别重复与相似回复",
  robots: "识别疑似批量回复",
  clean: "复制选中的推文链接时去掉追踪参数",
};
export const lists = { words: "关键词", blocked: "过滤账号", allowed: "始终显示", patterns: "正则表达式" };
export type Lists = keyof typeof lists;
export const modes = { mark: "仅标记", fold: "自动折叠", manual: "手动屏蔽" } as const;
export type Mode = keyof typeof modes;
export type Rules = Record<keyof typeof switches, boolean> &
  Record<Lists, string[]> & {
    mode: Mode;
    conditions: AccountRule[];
  };
export const defaults: Rules = {
  home: true,
  replies: true,
  search: false,
  protect: true,
  remember: true,
  quotes: false,
  accounts: true,
  conditions: [suggestedRule],
  ai: true,
  strictAI: false,
  foldAI: false,
  mode: "fold",
  bait: true,
  scams: true,
  repeats: true,
  robots: true,
  clean: false,
  words: [],
  blocked: [],
  allowed: [],
  patterns: [],
};
export function scope(path: string): "home" | "replies" | "search" | undefined {
  if (path === "/home") return "home";
  if (path === "/search") return "search";
  if (/^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(path)) return "replies";
}
// 限制为无分组、无回溯引用、每行至多一个量词的短表达式，拒绝空匹配。
export function expression(s: string) {
  if (s.length > 96 || /[(){}]|\\(?:[1-9]|k)/.test(s) || (s.match(/[+*?]/g)?.length ?? 0) > 1)
    throw Error("正则表达式最长 96 个字符，不支持分组、重复次数、反向引用或多个量词");
  let re: RegExp;
  try {
    re = new RegExp(s, "iu");
  } catch {
    throw Error("正则表达式格式错误");
  }
  if (re.test("")) throw Error("正则表达式不能匹配空文本");
  return re;
}
export function entries(type: Lists, values: unknown) {
  if (!Array.isArray(values) || values.length > 15000) throw Error("规则需为有效列表");
  const unique = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== "string" || /[\r\n]/.test(raw)) throw Error("每行只能填写一条规则");
    let s = raw.trim();
    if (!s) continue;
    if (type === "patterns") expression(s);
    else if (type === "words") {
      if (s.length > 100 || !normalized(s)) throw Error("关键词最长 100 个字符，不能仅有标点");
    } else {
      s = s.replace(/^@/, "").toLowerCase();
      if (!/^\w{1,15}$/.test(s)) throw Error("账号需为 @用户名，最多 15 个英文字母、数字或下划线");
    }
    unique.add(s);
  }
  const max = type === "patterns" ? 16 : type === "words" ? 1000 : 5000;
  if (unique.size > max) throw Error(lists[type] + "最多 " + max + " 条");
  return [...unique];
}
export function parseRules(value: unknown): Rules {
  const input = value as Partial<Rules> | null;
  const rules = { ...defaults };
  if (input?.mode !== undefined) {
    if (typeof input.mode !== "string" || !Object.hasOwn(modes, input.mode))
      throw Error("无法识别的过滤方式");
    rules.mode = input.mode;
  }
  rules.conditions = parseConditions(input?.conditions ?? defaults.conditions);
  for (const key of Object.keys(switches) as (keyof typeof switches)[]) {
    if (typeof input?.[key] === "boolean") rules[key] = input[key]!;
  }
  for (const key of Object.keys(lists) as Lists[]) rules[key] = entries(key, input?.[key] ?? []);
  return rules;
}
export function importRules(source: unknown, current: Rules) {
  const raw = source as {
    format?: string;
    version?: number;
    rules?: Rules;
    keywordRules?: { customPhrases?: string[] };
  };
  const incoming =
    raw?.format === "air-x-rules" && raw.version === 1
      ? raw.rules
      : raw?.format === "feedsieve-personal-config" && Array.isArray(raw.keywordRules?.customPhrases)
        ? { words: raw.keywordRules.customPhrases }
        : null;
  if (!incoming || !Object.keys(lists).some((k) => Object.hasOwn(incoming, k)))
    throw Error("请选择 Air 过滤规则或 FeedSieve 个人配置");
  const add = parseRules(incoming);
  const merged = { ...current };
  for (const key of Object.keys(lists) as Lists[]) merged[key] = entries(key, [...current[key], ...add[key]]);
  if (raw.format === "air-x-rules" && raw.rules?.conditions !== undefined) {
    const seen = new Set(current.conditions.map((row) => JSON.stringify(row)));
    merged.conditions = parseConditions([
      ...current.conditions,
      ...add.conditions.filter((row) => {
        const value = JSON.stringify(row);
        if (seen.has(value)) return false;
        seen.add(value);
        return true;
      }),
    ]);
  }
  return merged;
}
export function cleanStatusLink(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !["x.com", "twitter.com", "mobile.twitter.com"].includes(url.hostname) ||
    !/^\/(?:\w+|i\/web)\/status\/\d+(?:\/(?:photo|video)\/\d+)?\/?$/.test(url.pathname)
  )
    return value;
  let changed = false;
  for (const k of [...url.searchParams.keys()])
    if (/^(?:s|t|ref_src|ref_url|utm_\w+)$/i.test(k)) {
      url.searchParams.delete(k);
      changed = true;
    }
  return changed ? url.href : value;
}
export type Context = {
  followed?: boolean;
  duplicate?: boolean;
  reply?: boolean;
  replyDelayMs?: number;
  parentText?: string;
  finding?: ReplyFinding | null;
  facts?: Facts;
  suspect?: boolean;
};
export function disposition(rules: Rules, reason: Reason, strongAI = false) {
  if (reason === "指定账号") return "fold";
  if (rules.mode !== "fold") return "mark";
  if (reason === "疑似 AI 回复" || replyReasons.some((key) => key === reason)) {
    if (!rules.ai || !rules.foldAI) return "mark";
    if (!rules.strictAI && !(reason === "疑似 AI 回复" && strongAI)) return "mark";
  }
  return "fold";
}
export function compileRules(rules: Rules) {
  const allowed = new Set(rules.allowed),
    blocked = new Set(rules.blocked);
  const words = [...new Set(rules.words.map(normalized))];
  const regexps = rules.patterns.map(expression);
  return (t: Pick<Tweet, "handle" | "text" | "name" | "quote">, ctx: Context = {}): Reason | undefined => {
    const user = t.handle.toLowerCase();
    if (ctx.facts?.self || allowed.has(user) || (rules.protect && (ctx.followed || ctx.facts?.followed)))
      return;
    if (blocked.has(user)) return "指定账号";
    if (rules.mode === "manual") return;
    const body = normalized(t.text);
    if (words.length) {
      const fields = [body, normalized(t.name), normalized(user), rules.quotes ? normalized(t.quote) : ""];
      if (words.some((word) => fields.some((field) => field.includes(word)))) return "关键词";
    }
    if (regexps.some((re) => re.test(t.text.slice(0, 2048)))) return "正则表达式";
    const signal = contentSignal(t.text, ctx.facts?.bio ?? "", rules.bait, rules.scams);
    if (signal) return signal;
    if (rules.accounts && ctx.facts && matchAccount(ctx.facts, rules.conditions)) return "账号条件";
    if (rules.ai && ctx.reply) {
      if (ctx.suspect) return "疑似 AI 回复";
      if (rules.strictAI) {
        const clue =
          ctx.finding === undefined ? replyFinding(t.text, ctx.parentText, ctx.replyDelayMs) : ctx.finding;
        if (clue) return clue.reason;
      }
    }
    if (
      rules.repeats &&
      (ctx.duplicate || (/(.{2,18})\1{4,}/u.test(body.slice(0, 1024)) && body.length >= 18))
    )
      return "重复灌水";
    if (rules.robots && ctx.reply && /\d{6,}$/.test(user)) {
      const short = body.length > 0 && body.length < 48;
      if (
        (short &&
          /^(?:[\p{Extended_Pictographic}\u200d]+|followback|互关回关|关注必回|回关必回)$/u.test(body)) ||
        (short && /加我|私信我|看主页|点主页/.test(body) && /https?:|@/.test(t.text))
      )
        return "疑似批量回复";
    }
  };
}
