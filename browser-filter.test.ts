// [INPUT] 合成账号、推文、个人规则与导出格式
// [OUTPUT] 过滤、白名单、组合特征、隐私和导入边界
// [ROLE] 不访问浏览器个人设置、网络或真实推文
import { test, expect } from "bun:test";
import {
  compileRules,
  defaults,
  expression,
  normalized,
  parseRules,
  scope,
  cleanStatusLink,
  importRules,
} from "./src/browser/xtools/rules";
import { parseSite } from "./src/browser/enhancements/config";
const t = { handle: "Orchid", name: "十二月", text: "普通新闻", quote: "" };
test("旧 X 设置升级不启用过滤，路由范围和历史独立", () => {
  expect(parseSite("x", { enabled: true, record: true }).filter).toBe(false);
  expect(scope("/home")).toBe("home");
  expect(scope("/search")).toBe("search");
  expect(scope("/test/status/22")).toBe("replies");
  for (const p of [
    "/",
    "/messages",
    "/i/chat",
    "/compose/post",
    "/profile",
    "/settings",
    "/test/status/1/photo/1",
  ])
    expect(scope(p)).toBeUndefined();
  expect(defaults.search).toBe(false);
});
test("匹配正文、引用、作者与变体，白名单和已关注优先", () => {
  const rules = parseRules({ quotes: true, words: ["推 广", "Design", "十二月"] });
  const filter = compileRules(rules);
  expect(normalized("推・廣\u200B")).toBe("推广");
  expect(filter(t)).toBe("关键词");
  expect(filter({ ...t, name: "甲", text: "ＤＥＳＩＧＮ" })).toBe("关键词");
  expect(filter({ ...t, name: "甲", quote: "推·廣" })).toBe("关键词");
  expect(filter(t, { followed: true })).toBeUndefined();
  const block = compileRules(parseRules({ blocked: ["@ORCHID"] }));
  expect(block(t)).toBe("指定账号");
  expect(block(t, { followed: true })).toBeUndefined();
  expect(compileRules(parseRules({ blocked: ["Orchid"], allowed: ["orchid"] }))(t)).toBeUndefined();
});
test("受限正则拒绝空匹配、分组及超范围表达式", () => {
  for (const s of ["(a+)+", "a.*b.*c", ".*", "[", "a{20}", "\\1", "a".repeat(120)])
    expect(() => expression(s)).toThrow();
  expect(compileRules(parseRules({ patterns: ["^普通.闻$"] }))(t)).toBe("正则表达式");
  expect(() => parseRules({ blocked: ["bad/name"] })).toThrow();
});
test("嫌疑需要多个特征，普通账号、科普与风险提示保留", () => {
  const f = compileRules(defaults),
    random = { ...t, handle: "bob12345678" };
  expect(f(random, { reply: true })).toBeUndefined();
  expect(f({ ...random, text: "🔥🔥🔥" }, { reply: true })).toBe("疑似批量回复");
  expect(f({ ...t, text: "🔥🔥🔥" }, { reply: true })).toBeUndefined();
  expect(f({ ...random, text: "🔥🔥🔥" })).toBeUndefined();
  expect(f({ ...t, text: "空投 USDT，立即领取奖励，连接钱包" })).toBe("疑似虚假赠送");
  expect(f({ ...t, text: "警惕免费空投骗局，不要连接钱包" })).toBeUndefined();
  expect(f({ ...t, text: "请勿泄露私钥" })).toBeUndefined();
  expect(f({ ...t, text: "私密視頻 加我電報群" })).toBe("疑似引流");
  expect(f(t, { duplicate: true })).toBe("重复灌水");
  expect(f({ ...t, text: "好好学习" })).toBeUndefined();
});
test("规则导入仅合并指定列表，不接管用户开关，FeedSieve 只接受个人词", () => {
  const old = parseRules({ home: false, words: ["精选"] });
  const add = importRules(
    {
      format: "feedsieve-personal-config",
      keywordRules: { customPhrases: ["精选", "示例"] },
      preferences: { enabled: true },
    },
    old,
  );
  expect(add).toEqual({ ...old, words: ["精选", "示例"] });
  const merged = importRules(
    { format: "air-x-rules", version: 1, rules: { blocked: ["@tester"], search: true } },
    old,
  );
  expect(merged.blocked).toEqual(["tester"]);
  expect(merged.search).toBe(false);
  expect(() => importRules({ format: "unknown", items: [] }, old)).toThrow();
  expect(() =>
    importRules({ format: "air-x-rules", version: 1, rules: { blocked: ["abc.com"] } }, old),
  ).toThrow();
});
test("只清理推文链接的追踪参数", () => {
  expect(cleanStatusLink("https://x.com/abc/status/712?s=11&t=tmp&lang=zh#part")).toBe(
    "https://x.com/abc/status/712?lang=zh#part",
  );
  for (const s of [
    "https://x.com/home?s=42",
    "https://x.com.example.org/abc/status/71?t=5",
    "https://x.com/abc/status/1?lang=en",
    "示例",
  ])
    expect(cleanStatusLink(s)).toBe(s);
});
