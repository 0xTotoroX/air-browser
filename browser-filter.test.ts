// [INPUT] 合成账号、推文、个人规则与导出格式
// [OUTPUT] 内容过滤、回复上下文、跨账号模板、白名单、处理方式、隐私和导入边界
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
import { ReplyTemplates } from "./src/browser/xtools/reply-content";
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

const strong = parseRules({ ai: true, strictAI: true, foldAI: true });
const contextCheck = compileRules(strong);
const replyTo = (text: string, parentText?: string) =>
  contextCheck({ ...t, text }, { reply: true, parentText });

test("空洞附和与泛泛而谈：保留提问、经验、异议和普通礼貌回复", () => {
  for (const text of [
    "这个角度很有意思，确实值得我们每个人好好思考。",
    "完全同意，真是说出了我的心声，值得深思。",
    "这个观点真的非常有启发性，感谢分享，让人受益匪浅！",
    "Great perspective, definitely something we should all think about.",
    "This really resonates with me. Thanks for sharing your insights!",
  ])
    expect(replyTo(text), text).toBe("空洞附和");
  for (const text of [
    "说到底，真正拉开差距的不是工具，而是使用工具的人。",
    "看完只有一个感受，未来已来，只是分布得不均匀。",
  ])
    expect(replyTo(text), text).toBe("疑似 AI 套话");
  for (const text of [
    "感谢分享！",
    "非常赞同。",
    "哈哈，有道理",
    "这个角度很有意思。",
    "这个角度很有意思，能发一下原始数据吗？",
    "这个角度很有意思，确实值得思考。我实测后发现温度低了 5 度。",
    "这个角度很有意思，确实值得思考，但你漏了维护成本。",
    "说到底，真正拉开差距的不是工具，而是使用工具的人。我用了两周才弄懂。",
    "完全同意，真是说出了我的心声。具体来说，周五的报价已经低于预期。",
    "请别再刷“未来已来，只是分布得不均匀”了。",
    "Great perspective, but what happens if someone logs out?",
    "Great point! I'm getting 12 ms on my phone, not the 20 ms you measured.",
  ])
    expect(replyTo(text), text).toBeUndefined();
  expect(contextCheck({ ...t, text: "这个角度很有意思，确实值得我们每个人好好思考。" })).toBeUndefined();
});

test("对照原帖的观点和事实，识别同义改写而不拦更正、实测、反例及追问", () => {
  const parent = "这次更新把启动耗时从 3 秒降到了 1 秒，还新增了离线搜索。";
  const paraphrase = "也就是说，新版本把启动时间从3秒缩短到1秒，并且加入了离线搜索功能。";
  expect(replyTo(paraphrase, parent)).toBe("复述原文");
  expect(replyTo("换句话说，这次更新把启动耗时从3秒降到了1秒，还新增了离线搜索。", parent)).toBe("复述原文");
  expect(replyTo("新版支持离线搜索，并把启动时间从3秒降到1秒。", parent)).toBe("复述原文");
  expect(
    replyTo(
      "The update cuts startup time from 3s to 1s and adds offline search.",
      "The new release reduces launch time from 3s to 1s and introduces offline search.",
    ),
  ).toBe("复述原文");
  expect(replyTo("换句话说，上海地铁将在周五延长运营时间。", "周五，上海地铁将延长运营时间。")).toBe(
    "复述原文",
  );
  expect(replyTo(paraphrase)).toBeUndefined();
  expect(replyTo(paraphrase, "新版本的主要变化是修复视频花屏。")).toBeUndefined();
  for (const text of [
    "启动时间从3秒缩短到1秒，还加入了离线搜索功能吗？",
    "这次更新把启动耗时从1秒降到了3秒，还新增了离线搜索。",
    "这次更新把启动耗时从3秒降到了2秒，还新增了离线搜索。",
    "这次更新把启动耗时从3秒降到了1秒，但没新增离线搜索。",
    "这次更新把启动耗时从3秒降到了1秒，还新增了离线搜索。仅限 Mac。",
    "这次更新把启动耗时从3秒降到了1秒，还新增了离线搜索。iOS 会崩溃。",
    "这次更新把启动耗时从3秒降到了1秒，还新增了离线搜索。我这边还是 4 秒。",
    "具体步骤 https://example.com/help",
    "离线搜索",
  ])
    expect(replyTo(text, parent), text).toBeUndefined();
  expect(
    replyTo("甲公司正式收购了乙公司旗下的全部业务。", "乙公司正式收购了甲公司旗下的全部业务。"),
  ).toBeUndefined();
  expect(replyTo("这次更新支持离线搜索。", "这次更新不支持离线搜索。")).toBeUndefined();
});

const variants = [
  "在这个快速变化的时代，独立开发者更需要找到自己的节奏，才能走得更远。",
  "在这个快速变化的时代，传统制造行业更需要找到自己的节奏，才能走得更远。",
  "在这个快速变化的时代，普通读者更需要找到自己的节奏，才能走得更远。",
];
test("不同作者套同一句式，回查首条，滚出视口仍可比对，文章与页面切换不串联", () => {
  const index = new ReplyTemplates();
  const a = { id: "1", handle: "one", text: variants[0] },
    b = { id: "2", handle: "two", text: variants[1] };
  index.add(a);
  index.add(a);
  expect(index.matches("1")).toBe(false);
  index.add({ ...b, handle: "ONE" });
  expect(index.matches("1")).toBe(false);
  index.add(b);
  expect(index.matches("1")).toBe(true);
  expect(index.matches("2")).toBe(true);
  index.add({ ...b, text: "这款相机的电池实际上挺耐用，昨天带着它出去走了一天，还有一半。" });
  expect(index.matches("1")).toBe(false);
  expect(index.matches("2")).toBe(false);
  index.add({ ...b, text: variants[2] });
  expect(index.matches("1")).toBe(true);
  index.forget("1");
  expect(index.matches("2")).toBe(false);
  index.add(a);
  expect(index.matches("2")).toBe(true);
  index.clear();
  expect(index.matches("2")).toBe(false);
});
test("仅话题、短句或实测过程相似时保持可见；不同填词使用相同模板时可识别", () => {
  function pair(a: string, b: string) {
    const index = new ReplyTemplates();
    index.add({ id: "1", handle: "a", text: a });
    index.add({ id: "2", handle: "b", text: b });
    return index.matches("2");
  }
  expect(pair("完全同意", "完全同意")).toBeFalse();
  expect(
    pair(
      "试了一下，小米这款手机我用了3小时，屏幕就黑了。",
      "试了一下，小米这款手机我用了8小时，屏幕就黑了。",
    ),
  ).toBeFalse();
  expect(
    pair(
      "上周看了你写的这篇测评，最想问问屏幕是什么型号？",
      "上周看了你写的这篇测评，最想问问电池是什么型号？",
    ),
  ).toBeFalse();
  expect(
    pair(
      "这次更新我最喜欢的是离线搜索，在地铁没信号时确实方便。",
      "这次更新我最喜欢的是深色模式，夜里看文档不会刺眼。",
    ),
  ).toBeFalse();
  expect(
    pair(
      "The way you explained data analysis makes a complex topic feel effortless. Keep sharing these insights!",
      "The way you explained product design makes a complex topic feel effortless. Keep sharing these insights!",
    ),
  ).toBeTrue();
  expect(
    pair(
      "把这个问题放到更长的时间里看，真正重要的还是判断力和执行力。",
      "把这件事情放到更长的时间里看，真正重要的还是耐心和行动力。",
    ),
  ).toBeTrue();
});
test("新判断沿用加强识别、保护与折叠开关，不能用单条线索封号", () => {
  const t2 = { ...t, text: "这个角度很有意思，确实值得我们每个人好好思考。" };
  for (const opt of [{ mode: "manual" }, { ai: false }, { strictAI: false }, { allowed: ["orchid"] }]) {
    expect(compileRules(parseRules({ ...strong, ...opt }))(t2, { reply: true })).toBeUndefined();
  }
  expect(contextCheck(t2, { reply: true, followed: true })).toBeUndefined();
  for (const key of ["复述原文", "空洞附和", "跨账号模板"] as const) {
    expect(disposition(strong, key)).toBe("fold");
    expect(disposition({ ...strong, mode: "mark" }, key)).toBe("mark");
    expect(disposition({ ...strong, foldAI: false }, key)).toBe("mark");
  }
});

test("理解同义表述，不能把新增条件、转折、不同数字或提问当成重复", () => {
  const news = "市图书馆下周一开始免费开放，周末闭馆时间延长到晚上九点。";
  expect(replyTo("也就是说，市图书馆下周一起免费开放，周末延长到晚上九点闭馆。", news)).toBe("复述原文");
  const launch = "小米今天发布新手机，售价 2999 元，周五开售。";
  expect(replyTo("换句话说，小米今天推出了新手机，定价2999元，将于周五开卖。", launch)).toBe("复述原文");
  for (const text of [
    "换句话说，小米今天推出了新手机，定价2999元，将于周六开卖。",
    "换句话说，小米今天推出了新手机，定价2999元，周五开卖，首批只限上海。",
    "新手机2999元，周五开售。这个价格只限学生。",
    "说得太好了，核心在于怎么买到，周五几点开卖？",
    "不赞同。小米上周就发布了这款手机。",
  ])
    expect(replyTo(text, launch), text).toBeUndefined();
  const p = "这次更新支持离线搜索，启动速度也快了。";
  expect(replyTo("离线搜索这一点真的很重要，值得大家好好思考。", p)).toBe("空洞附和");
  expect(replyTo("离线搜索这一点真的很重要，值得大家好好思考。", "今天下雨了。")).toBeUndefined();
  expect(replyTo("这个角度很有意思，值得思考。离线搜索只能搜标题。", p)).toBeUndefined();
  expect(
    replyTo("The update introduces offline search, but only on Android.", "The update adds offline search."),
  ).toBeUndefined();
  expect(
    replyTo("The city opens a new park next week.", "Will the city open a new park next week?"),
  ).toBeUndefined();
  expect(replyTo("下周能使用离线搜索。", "下周能使用离线搜索吗？")).toBeUndefined();
  expect(
    replyTo("甲公司被乙公司正式收购，计划明年退市。", "甲公司正式收购乙公司，计划明年退市。"),
  ).toBeUndefined();
  expect(replyTo("会员费从每年30元降到每年20元。", "会员费从每年30元涨到每年20元。")).toBeUndefined();
  expect(replyTo("虽然免费，但是不支持离线搜索。", "虽然不免费，但是支持离线搜索。")).toBeUndefined();
  expect(
    replyTo("全新系统不会提高流量消耗，但会增加缓存。", "全新系统会提高流量消耗，但不会增加缓存。"),
  ).toBeUndefined();
});
test("重复的具体数值、反对意见和已保护的作者不能证明是跨账号模板", () => {
  const index = new ReplyTemplates();
  const post = (id: string, text: string) => index.add({ id, handle: "user" + id, text });
  post("1", "这款相机带出去旅行的时候白天用起来效果确实很不错，值得推荐。");
  post("2", "这款相机带出去旅行的时候白天用起来效果其实不怎么样，不值得推荐。");
  expect(index.matches("1")).toBeFalse();
  post("3", variants[0]);
  post("4", variants[1]);
  expect(index.matches("3")).toBeTrue();
  index.prune((name) => name === "user4");
  expect(index.matches("3")).toBeFalse();
  for (let j = 5; j < 169; j++)
    post(
      String(j),
      "关于" + String.fromCodePoint(0x4f1a + j) + "的故事十分有趣，喜欢在晚上读点什么的人都可以看一看。",
    );
  expect(index.matches("3")).toBeFalse();
});
