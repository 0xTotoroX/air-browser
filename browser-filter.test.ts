// [INPUT] 合成账号、推文、个人规则与导出格式
// [OUTPUT] 内容与单条 AI 套话过滤、白名单、组合特征、隐私和导入边界
// [ROLE] 不访问浏览器个人设置、网络或真实推文
import { test, expect } from "bun:test";
import {
  compileRules,
  defaults,
  disposition,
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

test("加强识别单条回复，复用本机句式和时间，独立于账号评分", () => {
  const rules = parseRules({ ai: true, strictAI: true, foldAI: true });
  const f = compileRules(rules);
  const template = "说得太好了！这不仅仅是一次技术升级，更是整个行业迈向未来的重要一步。";
  const english =
    "Great point! This is not just about speed, it's about empowering everyone to build a better future.";
  const self = "作为一个 AI 语言模型，我无法访问实时数据，但我可以为您提供以下建议。";
  for (const body of [
    template,
    english,
    "Great point! This isn't just about speed, it's about unlocking human potential.",
    "Well said. It isn’t about the tools, it’s about empowering the people who use them.",
    "这场变化已经开始。真正拉开差距的不是工具，而是能否融入工作流。这才是长期价值。",
    "以下是三条适合这条推文的回复建议：第一条，可以从这里入手。",
    "As an AI, I cannot access real-time information or browse your X account.",
    self,
    "As an AI language model, I don't have personal opinions, but here's a balanced perspective.",
    "@sample  完全同意！真正的关键不是跑得有多快，而是能否为每个人持续创造价值。",
    'Here\'s a concise reply you can use: "Great point! This is the future."',
    "非\u200b常赞同。首先发展需要创新，其次创新需要行动，最后行动需要坚持。",
  ]) {
    const item = { ...t, text: body };
    expect(f(item, { reply: true })).toBe("疑似 AI 套话");
    expect(f(item)).toBeUndefined();
    expect(f({ ...t, quote: body }, { reply: true })).toBeUndefined();
    expect(f(item, { reply: true, followed: true })).toBeUndefined();
    expect(f(item, { reply: true, facts: { handle: t.handle, self: true } })).toBeUndefined();
  }
  const timing = {
    ...t,
    text: "感谢分享！这场讨论提供了新的视角，帮助我们更加全面地理解一个不断变化的世界。",
  };
  expect(f(timing, { reply: true })).toBeUndefined();
  expect(f(timing, { reply: true, replyDelayMs: 11000 })).toBe("疑似 AI 套话");
  expect(f(timing, { reply: true, replyDelayMs: -10 })).toBeUndefined();
  expect(f(timing, { reply: true, replyDelayMs: 130000 })).toBeUndefined();
  for (const text of [
    "感谢分享！",
    "完全同意，我昨天用这个方法修好了，感谢！",
    "有道理，我也觉得 AI 回复太多了。",
    "不是 AI，是他自己写的。这个模型还没开放。",
    "真正拉开差距的不是型号，而是散热。上一次的测试数据还留着。",
    "版本号看错了。真正的问题不是散热，而是电源。我昨天用新电源验证过了。",
    "它不是没电，而是接口松了。你再试一下。",
    "This isn’t just about price, it’s about maintenance costs too.",
    "He said “as an AI, I cannot browse the web” and we all laughed.",
    "先备份。首先关掉旧扩展，其次加载新版，最后看一下地址栏。",
    "说得太好了！我实测的核心在于把缓存目录挪到另一块硬盘，重启以后终于不卡了。",
    "有人专门留言「作为一个 AI 语言模型，我无法访问实时数据」，真是服了。",
    "“作为一个AI语言模型，我无法访问实时数据” 这类评论能不能少点？",
    "Great point! I tried that yesterday and it took a couple of minutes to get the fonts right.",
    "1. Send logs 2. Reboot the router 3. Retry the download",
    "As an AI engineer, I don't think we should rely on heuristics alone.",
    "这次升级的核心在于减少内存占用，之前说的崩溃问题已经修了。",
    "我的看法——芯片缺货会持续一阵子——今年未必能补足。",
  ])
    expect(f({ ...t, text }, { reply: true })).toBeUndefined();
  for (const override of [{ strictAI: false }, { ai: false }, { mode: "manual" }, { allowed: [t.handle] }])
    expect(
      compileRules(parseRules({ ...rules, ...override }))({ ...t, text: template }, { reply: true }),
    ).toBeUndefined();
  expect(parseRules({ ai: true, foldAI: true }).strictAI).toBe(false);
});

test("加强识别仍遵守处理方式、折叠开关和账号保护", () => {
  const rules = parseRules({ ai: true, foldAI: true, strictAI: true });
  for (const reason of ["疑似 AI 套话", "疑似 AI 回复"] as const) {
    expect(disposition(rules, reason)).toBe("fold");
    expect(disposition({ ...rules, mode: "mark" }, reason, true)).toBe("mark");
    expect(disposition({ ...rules, foldAI: false }, reason, true)).toBe("mark");
    expect(disposition({ ...rules, strictAI: false }, reason)).toBe("mark");
  }
  const check = compileRules(rules);
  expect(check(t, { reply: true, suspect: true })).toBe("疑似 AI 回复");
  expect(check(t, { reply: false, suspect: true })).toBeUndefined();
  expect(check(t, { reply: true, suspect: true, followed: true })).toBeUndefined();
});
