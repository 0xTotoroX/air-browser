// [INPUT] 模拟回看快照与新版推文记录
// [OUTPUT] 迁移、回看时间、次数、地址和筛选规则的回归断言
// [ROLE] 仅使用合成数据，不读取实际推文
import { expect, test } from "bun:test";
import { combine, matches, target, unpack, visit } from "./src/browser/xtools/model";
import { parseSite } from "./src/browser/enhancements/config";

const old = {
  id: "7111222333444555666",
  handle: "BlueSky",
  name: "甲",
  text: "阅读",
  seenAt: 1000,
  quote: { name: "乙", text: "示例" },
  context: "转帖",
  url: "javascript:0",
  media: [
    "https://pbs.twimg.com/media/photo",
    "https://pbs.twimg.com/video_thumb/poster",
    "https://pbs.twimg.com.invalid/tracker",
  ],
};
test("旧设置升级不自动开始记录，网址只由规范账号和字符串编号生成", () => {
  expect(parseSite("x", { enabled: true }).record).toBe(false);
  expect(target(visit(old))).toBe("https://x.com/BlueSky/status/7111222333444555666");
  expect(visit(old).media).toHaveLength(2);
  expect(() => unpack([old, { ...old, handle: "path/to" }])).toThrow();
  expect(() => unpack([{ ...old, id: Number(old.id) }])).toThrow();
  expect(() => unpack({})).toThrow();
});
test("去重、跨时间合并与重新导入不虚增浏览次数", () => {
  const [t] = unpack({ items: [old, { ...old, seenAt: 2000 }] });
  expect([t.first, t.last, t.visits]).toEqual([1000, 2000, 1]);
  const later = combine(t, visit({ ...old, seenAt: 3000 }), true);
  expect([later.first, later.last, later.visits]).toEqual([1000, 3000, 2]);
  expect(combine(later, t)).toEqual(later);
  expect(unpack({ items: [later] })).toEqual([later]);
});
test("按媒体和作者、引用、正文筛选", () => {
  const t = visit(old);
  for (const [kind, q] of [
    ["图片", "@bluesky"],
    ["视频", "甲"],
    ["转帖", "阅读"],
    ["引用", "示例"],
    ["全部", "乙"],
  ])
    expect(matches(t, kind, q)).toBe(true);
  expect(matches(t, "全部", "无关")).toBe(false);
});
