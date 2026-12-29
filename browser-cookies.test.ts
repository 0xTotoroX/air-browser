// [INPUT] 合成 Cookie、站点地址、导入文件及扩展打包清单
// [OUTPUT] 验证授权、格式转换、保密、同名路径和冲突处理
// [ROLE] 纯本机测试，不读取浏览器用户数据
import { expect, test } from "bun:test";
import { binding } from "./src/browser/cookies/access";
import { browserManifest, browserFiles } from "./browser-package.mjs";
import {
  check,
  identity,
  mask,
  scopeOf,
  proposal,
  verifyChange,
  type Entry,
} from "./src/browser/cookies/model";
import { decode, encode } from "./src/browser/cookies/formats";

const scope = scopeOf("https://notes.example.test/team/page?secret=not-saved#fragment");
const pref: Entry = {
  name: "theme",
  value: "light=1",
  domain: scope.host,
  hostOnly: true,
  path: "/",
  secure: true,
  httpOnly: false,
  sameSite: "lax",
};
const other = { ...pref, path: "/team", value: "dark" };

test("Cookie 仅按需授权，编辑器不属于网页资源，不登记常驻脚本", () => {
  expect(browserManifest.optional_permissions).toContain("cookies");
  expect(browserManifest.permissions).not.toContain("cookies");
  expect(browserManifest).not.toHaveProperty("host_permissions");
  expect(browserManifest.web_accessible_resources.flatMap((r) => r.resources)).not.toContain("cookies.html");
  expect(browserFiles).toContain("cookies.js");
  expect(browserFiles).toContain("cookies.html");
  expect(browserFiles).toContain("cookies.css");
  expect(scope.url).toBe("https://notes.example.test/team/page");
  expect(scope.pattern).toBe("https://notes.example.test/*");
  for (const url of [
    "chrome://settings/",
    "data:text/plain,test",
    "file:///offline/sample.html",
    "https://evil.test@notes.example.test",
    "https://*.test/",
  ])
    expect(() => scopeOf(url)).toThrow();
});
test("域名、路径、协议、有效期和 Cookie 前缀均须有效", () => {
  check(pref, scope);
  check(other, scope);
  expect(identity(pref)).not.toBe(identity(other));
  expect(identity(pref)).not.toBe(identity({ ...pref, domain: "." + scope.host, hostOnly: false }));
  for (const change of [
    { name: "" },
    { name: "bad token" },
    { name: "a=b" },
    { value: "x; y=7" },
    { value: "x\r\n" },
    { domain: "example.test" },
    { path: "/teams" },
    { path: "x" },
    { path: "/team/" + ".." },
    { name: "__Host-x", path: "/team" },
    { name: "__Secure-x", secure: false },
    { secure: false, sameSite: "no_restriction" },
    { expirationDate: 1000 },
    { expirationDate: NaN },
  ])
    expect(() => check({ ...pref, ...change } as Entry, scope)).toThrow();
  expect(() => check(pref, scopeOf("http://" + scope.host + "/"))).toThrow();
});
test("受保护记录只留属性，不能通过导出、导入或新增同名项取值和覆盖", () => {
  for (const sample of [
    { ...pref, httpOnly: true },
    { ...pref, name: "sessionid" },
    { ...pref, name: "auth_token" },
    { ...pref, name: "__Host-session" },
    { ...pref, domain: ".example.test", hostOnly: false },
  ]) {
    const safe = mask(sample, scope);
    expect(safe.locked).toBeTruthy();
    expect(safe.value).toBe("");
    for (const format of ["json", "netscape", "header"] as const)
      expect(() => encode([safe], format)).toThrow();
    expect(() => proposal([safe], [sample], scope)).toThrow();
  }
  expect(() => proposal([mask({ ...pref, httpOnly: true }, scope)], [pref], scope)).toThrow();
});
test("JSON 和 Netscape 保留标识，Header 保留等号、空值和已有属性", () => {
  const list = [
    pref,
    {
      ...other,
      name: "language",
      value: "",
      domain: "." + scope.host,
      hostOnly: false,
      expirationDate: Math.floor(Date.now() / 1000) + 86400,
    },
  ];
  for (const fmt of ["json", "netscape"] as const) {
    const { entries: decoded } = decode(encode(list, fmt), scope);
    expect(decoded.map(identity)).toEqual(list.map(identity));
    expect(decoded.map((r) => r.value)).toEqual(["light=1", ""]);
    expect(decoded[1].expirationDate).toBe(list[1].expirationDate);
    if (fmt === "json") expect(decoded).toEqual(list);
  }
  expect(decode("Cookie: theme=a=b; lang=", scope).entries.map((c) => c.value)).toEqual(["a=b", ""]);
  expect(encode([pref], "header")).toBe("theme=light=1");
  expect(() => encode([other, pref], "header")).toThrow();
});
test("导入先检查完整文件，再预览新增、覆盖和不变；不接受外站、重复、分区或敏感记录", () => {
  const parts = proposal([pref], [pref, other, { ...pref, name: "color" }], scope);
  expect(parts.map((r) => r.action)).toEqual(["same", "add", "add"]);
  expect(proposal([pref], [{ ...pref, value: "red" }], scope)[0].action).toBe("replace");
  const bad = [
    "",
    "test",
    "[null]",
    "not a valid file",
    "{",
    "[]",
    '[{"name":"test","value":"0","expires":"not a timestamp"}]',
    "Set-Cookie: user=dark; Path=/",
    "a=1; a=2",
    "secret=1\nCookie: a=b",
    "example.test\tTRUE\t/\tFALSE\t0\ttest\tx",
    ...[
      { domain: "notexample.test" },
      { partitionKey: {} },
      { session: "no" },
      { name: "sid" },
      { httpOnly: true },
      { sameSite: "invalid" },
      { value: {} },
    ].map((extra) => JSON.stringify([{ ...pref, ...extra }])),
  ];
  for (const text of bad) expect(() => proposal([], decode(text, scope).entries, scope), text).toThrow();
});
test("保存和删除前核对完整快照，新增、删除和覆盖不会误伤同名记录", () => {
  const next = { ...pref, value: "dark" };
  verifyChange([pref, other], pref, next, scope);
  verifyChange([pref, other], pref, undefined, scope);
  expect(() => verifyChange([other], pref, next, scope)).toThrow();
  expect(() => verifyChange([next], pref, next, scope)).toThrow();
  expect(() => verifyChange([pref], undefined, pref, scope)).toThrow();
  expect(() => verifyChange([pref], pref, other, scope)).toThrow();
});

test("混合导入只预览普通项，JSON、Netscape 和请求头均跳过受保护记录", () => {
  const { entries, skipped } = decode(
    JSON.stringify([pref, { ...other, name: "sessionid", httpOnly: true }]),
    scope,
  );
  expect(entries).toEqual([pref]);
  expect(skipped).toBe(1);
  const input =
    "# Netscape HTTP Cookie File\n#HttpOnly_" +
    scope.host +
    "\tFALSE\t/\tTRUE\t0\tlogin\tblocked\n" +
    scope.host +
    "\tFALSE\t/\tTRUE\t0\ttheme\tlight\n";
  const parsed = decode(input, scope);
  expect(parsed.skipped).toBe(1);
  expect(parsed.entries.map((e) => e.name)).toEqual(["theme"]);
  const existing = [mask({ ...pref, name: "site", httpOnly: true }, scope), other];
  const result = decode("site=ignored; theme=night", scope, existing);
  expect(result.skipped).toBe(1);
  expect(result.entries).toEqual([{ ...other, value: "night" }]);
  expect(() => decode("theme=night", scope, [pref, other])).toThrow();
  expect(() => decode("[", scope)).toThrow();
  expect(() => decode("q=" + "x".repeat(512 * 1024), scope)).toThrow();
  expect(() => decode(JSON.stringify(Array(201).fill(pref)), scope)).toThrow();
  expect(() => proposal([pref], [{ ...pref, secure: false }], scope)).toThrow();
});
test("绑定当前标签和文档编号，拒绝未定位的来源", () => {
  const doc = "6df1454d-92ba-4d36-892b-40ca6f223763";
  expect(binding("#tab=17&doc=" + doc)).toEqual({ tabId: 17, documentId: doc });
  for (const s of ["", "#tab=0&doc=" + doc, "#tab=2&doc=invalid", "#tab=1&host=other.test"])
    expect(() => binding(s)).toThrow();
});
