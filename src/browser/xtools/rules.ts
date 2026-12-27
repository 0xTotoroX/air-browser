// [INPUT] 用户的本地规则、可见推文和同一页面内的重复文本
// [OUTPUT] 已验证的设置、内容匹配结果和可解释的折叠理由
// [ROLE] 不联网，不读取账号私有数据，不执行 X 的屏蔽操作
import type { Tweet } from "./model";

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
] as const;
export type Reason = (typeof reasons)[number];
export const switches = {
  home: "首页",
  replies: "推文下的回复",
  search: "搜索结果",
  protect: "保护已关注账号",
  bait: "识别色情引流",
  scams: "识别虚假赠送",
  repeats: "折叠重复灌水",
  robots: "识别疑似批量回复",
  clean: "复制选中的推文链接时去掉追踪参数",
};
export const lists = { words: "关键词", blocked: "过滤账号", allowed: "始终显示", patterns: "正则表达式" };
export type Lists = keyof typeof lists;
export type Rules = Record<keyof typeof switches, boolean> & Record<Lists, string[]>;
export const defaults: Rules = {
  home: true,
  replies: true,
  search: false,
  protect: true,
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
const variants: Record<string, string> = {
  廣: "广",
  發: "发",
  紅: "红",
  幣: "币",
  錢: "钱",
  領: "领",
  獎: "奖",
  處: "处",
  區: "区",
  網: "网",
  賺: "赚",
  號: "号",
  詐: "诈",
  騙: "骗",
  聯: "联",
  絡: "络",
  換: "换",
  開: "开",
  頻: "频",
  視: "视",
  鏈: "链",
  點: "点",
  電: "电",
  報: "报",
  贈: "赠",
  禮: "礼",
  認: "认",
  證: "证",
  買: "买",
  賣: "卖",
  約: "约",
  線: "线",
  頁: "页",
  國: "国",
  關: "关",
  鍵: "键",
  說: "说",
  賬: "账",
  戶: "户",
  會: "会",
  員: "员",
  戲: "戏",
  遊: "游",
  進: "进",
  個: "个",
  機: "机",
  資: "资",
  詞: "词",
  軟: "软",
  體: "体",
  風: "风",
  華: "华",
  時: "时",
  優: "优",
  碼: "码",
  氣: "气",
  價: "价",
  無: "无",
  見: "见",
  濾: "滤",
  過: "过",
  費: "费",
  歡: "欢",
  車: "车",
  後: "后",
  聞: "闻",
  賭: "赌",
  與: "与",
  眾: "众",
  學: "学",
  給: "给",
  財: "财",
  務: "务",
  幫: "帮",
  誘: "诱",
};
export function normalized(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{Cf}\p{P}\p{Z}\p{M}\s]/gu, "")
    .replace(/[\u3400-\u9fff]/g, (ch) => variants[ch] ?? ch);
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
export type Context = { followed?: boolean; duplicate?: boolean; reply?: boolean };
export function compileRules(rules: Rules) {
  const allowed = new Set(rules.allowed),
    blocked = new Set(rules.blocked);
  const words = [...new Set(rules.words.map(normalized))];
  const regexps = rules.patterns.map(expression);
  return (t: Pick<Tweet, "handle" | "text" | "name" | "quote">, ctx: Context = {}): Reason | undefined => {
    const user = t.handle.toLowerCase();
    if (allowed.has(user) || (rules.protect && ctx.followed)) return;
    if (blocked.has(user)) return "指定账号";
    const body = normalized(t.text);
    if (words.length) {
      const fields = [body, normalized(t.name), normalized(user), normalized(t.quote)];
      if (words.some((word) => fields.some((field) => field.includes(word)))) return "关键词";
    }
    if (regexps.some((re) => re.test(t.text.slice(0, 2048)))) return "正则表达式";
    if (
      rules.bait &&
      /同城约|私密视频|裸聊|成人资源|看片福利|约炮/.test(body) &&
      /加微|私信我|看主页|点主页|进群|电报群|联系我|加我|telegram|tme\w+/.test(body)
    )
      return "疑似引流";
    if (
      rules.scams &&
      /空投|usdt|比特币|btc|airdrop|solana|以太坊/.test(body) &&
      /授权钱包|领取奖励|领币|助记词|私钥|seedphrase|connectwallet|链接钱包|连接钱包/.test(body) &&
      /免费|限时|送出|领取|立即|claim|giveaway|中奖|奖励|翻倍|https?/.test(body) &&
      !/警惕|骗局|谨防|提醒|防骗|不要|切勿|风险|beware|warning|never/.test(body)
    )
      return "疑似虚假赠送";
    if (rules.repeats && (ctx.duplicate || (/(.{2,18})\1{4,}/u.test(body.slice(0, 1024)) && body.length >= 18)))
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
