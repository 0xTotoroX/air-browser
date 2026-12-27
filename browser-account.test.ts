// [INPUT] 合成资料、回复、名单与近似文案
// [OUTPUT] 组合条件、保护优先、样本门槛、误判和规则迁移回归
// [ROLE] 仅测离线规则，不使用私人样本或外部服务
import { test, expect } from "bun:test";
import { compileRules, disposition, importRules, parseRules } from "./src/browser/xtools/rules";
import { recentTexts, normalized } from "./src/browser/xtools/language";
import { matchAccount, parseConditions, suggestedRule } from "./src/browser/xtools/account";
import { handles, importedFollows } from "./src/browser/xtools/protection";
import { countOf, joinedAt, profileOf } from "./src/browser/xtools/profile";
import { Evidence, summarize, postTime } from "./src/browser/xtools/insights";
import { baitTerms, giveawayTerms } from "./src/browser/xtools/phrases";

const t = { handle: "garden", name: "旅行家", text: "我刚看完那本小说", quote: "" };
const f = compileRules(parseRules({}));
test("组合条件全部成立才处理，未知资料和受保护账号跳过", () => {
  const now = Date.now();
  const data = {
    handle: t.handle,
    joined: now - 2 * 86400000,
    following: 100,
    followers: 8,
    bio: "旅行摄影",
    verified: true,
  };
  const rule = { ...suggestedRule, bio: "自驾，摄影", name: "旅 行", blue: "only" as const };
  expect(matchAccount({ ...data, name: t.name }, [rule])?.index).toBe(0);
  for (const missing of ["bio", "followers", "joined", "name", "following", "verified"])
    expect(matchAccount({ ...data, name: t.name, [missing]: undefined }, [rule])).toBeUndefined();
  expect(f(t, { facts: data })).toBe("账号条件");
  expect(f(t, { facts: { ...data, self: true } })).toBeUndefined();
  expect(f(t, { facts: data, followed: true })).toBeUndefined();
  expect(f(t, { facts: { ...data, followers: 20000 } })).toBeUndefined();
  for (const bad of [
    [{}],
    [{ followers: -1 }],
    [{ ratio: 0 }],
    [{ days: 0.1 }],
    [{ bio: "@@" }],
    Array(21).fill(rule),
  ])
    expect(() => parseConditions(bad)).toThrow();
});
test("按账号合并，手动模式只折叠本人指定的账号", () => {
  const terms = parseRules({ mode: "manual", blocked: ["@garden"], words: ["报价"] });
  expect(compileRules(terms)(t)).toBe("指定账号");
  expect(compileRules(terms)({ ...t, handle: "test", text: "报价" })).toBeUndefined();
  expect(compileRules(parseRules({ ...terms, allowed: ["garden"] }))(t)).toBeUndefined();
  expect(disposition(parseRules({ mode: "mark" }), "疑似引流")).toBe("mark");
  expect(disposition(parseRules({}), "疑似 AI 回复", true)).toBe("mark");
  expect(disposition(parseRules({ foldAI: true }), "疑似 AI 回复")).toBe("mark");
  expect(disposition(parseRules({ foldAI: true }), "疑似 AI 回复", true)).toBe("fold");
  expect(handles(["@ABC", { handle: "abc" }])).toEqual(["abc"]);
  expect(importedFollows({ format: "air-x-protection", handles: ["xi", "@me"] })).toEqual(["xi", "me"]);
  for (const bad of [["bad/name"], [{}], { items: [] }]) expect(() => importedFollows(bad)).toThrow();
  const loaded = importRules(
    {
      format: "air-x-rules",
      version: 1,
      rules: { words: ["测试"], conditions: [{ days: 3 }], mode: "mark" },
    },
    terms,
  );
  expect(loaded.mode).toBe("manual");
  expect(loaded.conditions).toEqual([suggestedRule, { days: 3 }]);
  expect(importRules({ format: "air-x-rules", version: 1, rules: loaded }, loaded)).toEqual(loaded);
});
test("604 条内置词结合语境判断，引用、不带招揽的医学描述和反诈提醒不折叠", () => {
  expect([baitTerms.length, giveawayTerms.length]).toEqual([579, 25]);
  expect(compileRules(parseRules({ words: ["转发"] }))({ ...t, quote: "转发" })).toBeUndefined();
  for (const text of [
    "医学资料：乳房健康 https://example.com/medical",
    "科普文章介绍了乳房检查。",
    "我用 500 USDT 买了一台机器。",
    "举报『同城约，私信我』机器人",
    "警惕免费空投，连接钱包就有风险",
    "Never connect wallet to claim a USDT giveaway",
    "评论里常常出现自动化回复",
  ])
    expect(f({ ...t, text })).toBeUndefined();
  for (const text of ["同城纟勺，私信我", "私·密視 頻，看主頁", "裸聊 加薇", "福利在主页"])
    expect(f({ ...t, text })).toBe("疑似引流");
  for (const text of [
    "BTC giveaway! Follow to claim.",
    "USDT 空投，立即授权钱包领取",
    "Free crypto now! Connect wallet",
  ])
    expect(f({ ...t, text })).toBe("疑似虚假赠送");
});
const sample = (i: number) => ({
  id: String(i),
  parent: String(i + 200),
  targetAuthor: "reader" + i,
  text:
    "这次提到的第" +
    i +
    "组例子确实值得认真思考，尤其是其中提到的实际体验，既关系到每个人的需求，也关系到未来整个行业的发展方向。",
  createdAt: Date.UTC(2026, 1, 1) + i * 75000,
  replyDelayMs: 12500,
  isReply: true,
});
test("相似回复取局部重合，首页保留不同帖子，虚拟列表重用不继承上条", () => {
  const seen = recentTexts();
  expect(seen("1", sample(1).text, true)).toBeFalse();
  expect(seen("2", sample(2).text, true)).toBeTrue();
  expect(seen("2", "完全改写之后的普通评论", true)).toBeFalse();
  expect(seen("3", sample(3).text, false)).toBeFalse();
  expect(seen("4", sample(1).text, false)).toBeTrue();
  expect(seen("1", sample(1).text, true)).toBeFalse();
  expect(normalized(sample(1).text)).not.toBe(normalized(sample(2).text));
});
test("去除同帖重复和单一对象，样本不足不评分，机械套话与口语对照", () => {
  const a = Array.from({ length: 10 }, (_, i) => sample(i));
  const r = summarize(a);
  expect(r.verdict).toBe("suspect_ai");
  expect(r.repetition).toBeGreaterThan(60);
  expect(r.score).toBeGreaterThanOrEqual(80);
  expect(r.strong).toBeTrue();
  expect(summarize(a.map((x) => ({ ...x, replyDelayMs: 305000 }))).score!).toBeLessThan(r.score!);
  expect(summarize(a.map((x) => ({ ...x, targetAuthor: "same" }))).verdict).toBe("few");
  expect(summarize(a.map((x) => ({ ...x, parent: "101" }))).count).toBe(1);
  expect(summarize(a.slice(0, 5)).score).toBeUndefined();
  const normal = [
    "去了",
    "真的吗",
    "昨天早上出发的，我们走了两天。",
    "我不知道。",
    "新买的键盘手感特别好，打算以后带着通勤。",
    "先看下一条",
    "👏",
    "好啊",
    "给我看看",
    "这张照片是在外滩拍的，早上人很少。",
  ];
  expect(summarize(a.map((x, i) => ({ ...x, text: normal[i] }))).verdict).not.toBe("suspect_ai");
  const b = new Evidence();
  for (const s of [...a, ...a]) b.observe("Sky", s);
  expect(b.report("sky")?.count).toBe(10);
  expect(b.report("other")).toBeUndefined();
  b.clear();
  expect(b.report("sky")).toBeUndefined();
});
test("时间与 X 公开路由只采信有效值", () => {
  expect(countOf("3.2 万 粉丝")).toBe(32000);
  expect(countOf("1,237 Following")).toBe(1237);
  expect(countOf("未知")).toBeUndefined();
  expect(countOf("2.3M")).toBe(2300000);
  expect(joinedAt("2024年9月 加入")).toBe(Date.UTC(2024, 8));
  expect(joinedAt("Joined December 2023")).toBe(Date.UTC(2023, 11));
  expect(joinedAt("未知")).toBeUndefined();
  expect(postTime("100")).toBeUndefined();
  expect(postTime(String(BigInt(Date.UTC(2024, 0) - 1288834974657) << 22n))).toBe(Date.UTC(2024, 0));
  expect(profileOf("/June/with_replies")).toBe("june");
  for (const p of ["/home", "/messages", "/i/chat", "/explore", "/search", "/u/status/1", "/settings"])
    expect(profileOf(p)).toBeUndefined();
});
