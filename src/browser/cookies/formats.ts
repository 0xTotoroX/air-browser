// [INPUT] 用户选择的普通 Cookie 或当前主机的导入文本
// [OUTPUT] JSON、Netscape、Cookie 请求头的本机转换和逐行校验
// [ROLE] 拒绝跨域、分区、歧义和失效数据，不接触浏览器权限或剪贴板
import { check, identity, protection, type Entry, type Scope } from "./model";
export type Format = "json" | "netscape" | "header";
export const maxBytes = 512 * 1024;
function parseRow(value: unknown, scope: Scope): Entry | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("需要 Cookie 对象。");
  const v = value as Record<string, unknown>;
  if (typeof v.name !== "string" || typeof v.value !== "string") throw Error("缺少有效的名称或值。");
  if (v.partitionKey != null || v.partitioned || v.firstPartyDomain) throw Error("仅支持非分区 Cookie。");
  if (v.expires !== undefined || v.maxAge !== undefined) throw Error("请用 expirationDate 指定到期时间。");
  for (const k of ["secure", "hostOnly", "session", "httpOnly"])
    if (v[k] !== undefined && typeof v[k] !== "boolean") throw Error("布尔字段无效。");
  if (
    (v.domain !== undefined && typeof v.domain !== "string") ||
    (v.path !== undefined && typeof v.path !== "string")
  )
    throw Error("域或路径无效。");
  const raw = ((v.domain as string | undefined) ?? scope.host).toLowerCase();
  const hostOnly = typeof v.hostOnly === "boolean" ? v.hostOnly : !raw.startsWith(".");
  const host = raw.replace(/^\./, "");
  if (host !== scope.host || (hostOnly && raw.startsWith(".")))
    throw Error("文件含其他主机或域范围不一致的记录。");
  if (v.expirationDate != null && typeof v.expirationDate !== "number") throw Error("到期时间无效。");
  const expirationDate = typeof v.expirationDate === "number" ? v.expirationDate : undefined;
  if (
    (expirationDate !== undefined && v.session === true) ||
    (expirationDate === undefined && v.session === false)
  )
    throw Error("会话状态和到期时间不一致。");
  if (v.sameSite != null && typeof v.sameSite !== "string") throw Error("SameSite 无效。");
  const sameSite = String(v.sameSite ?? "unspecified").toLowerCase();
  const row: Entry = {
    name: v.name,
    value: v.value,
    domain: hostOnly ? host : "." + host,
    hostOnly,
    path: (v.path ?? "/") as string,
    secure: typeof v.secure === "boolean" ? v.secure : scope.https,
    httpOnly: v.httpOnly === true,
    sameSite: (sameSite === "none" ? "no_restriction" : sameSite) as Entry["sameSite"],
    expirationDate,
  };
  if (protection(row)) return;
  check(row, scope);
  return row;
}
function netscape(line: string) {
  const fields = line.split("\t");
  if (
    fields.length !== 7 ||
    !/^(TRUE|FALSE)$/.test(fields[1]) ||
    !/^(TRUE|FALSE)$/.test(fields[3]) ||
    !/^\d+$/.test(fields[4])
  )
    throw Error("Netscape 字段无效。");
  const [domain, shared, path, secure, expires, name, value] = fields;
  return {
    name,
    value,
    domain: domain.replace(/^#HttpOnly_/, ""),
    httpOnly: domain.startsWith("#HttpOnly_"),
    hostOnly: shared === "FALSE",
    path,
    secure: secure === "TRUE",
    expirationDate: expires === "0" ? undefined : Number(expires),
  };
}
export function decode(raw: string, scope: Scope, existing: Entry[] = []) {
  if (new TextEncoder().encode(raw).length > maxBytes) throw Error("文件不能超过 512 KB。");
  const input = raw.replace(/^\uFEFF/, "").replace(/(?:\r?\n)+$/, "");
  if (!input.trim()) throw Error("请粘贴内容或选择文件。");
  let records: unknown[];
  if (/^\s*[\[{]/.test(input)) {
    let parsed;
    try {
      parsed = JSON.parse(input);
    } catch {
      throw Error("JSON 格式错误。");
    }
    records = Array.isArray(parsed) ? parsed : [parsed];
  } else if (input.includes("\t") || input.startsWith("#")) {
    records = input
      .split(/\r?\n/)
      .filter((row) => row && (!row.startsWith("#") || row.startsWith("#HttpOnly_")))
      .map(netscape);
  } else {
    if (/[\r\n]|^\s*set-cookie:/i.test(input)) throw Error("只支持单行 Cookie 请求头。");
    records = input
      .replace(/^\s*cookie:\s*/i, "")
      .split(";")
      .map((pair) => {
        const item = pair.trim(),
          i = item.indexOf("=");
        if (i <= 0) throw Error("请求头应由名称和值组成。");
        const name = item.slice(0, i);
        if (/^(?:domain|path|samesite|expires|max-age|httponly|partitioned|secure)$/i.test(name))
          throw Error("不支持 Set-Cookie 响应头。");
        const possible = existing.filter((e) => e.name === name);
        if (possible.length > 1) throw Error("已有同名 Cookie，请改用 JSON 指定域和路径。");
        if (possible[0]?.locked) return { name, value: "", httpOnly: true };
        return { ...possible[0], name, value: item.slice(i + 1) };
      });
  }
  if (!records.length || records.length > 200) throw Error("一次可导入 1 到 200 条记录。");
  const entries: Entry[] = [];
  for (const [i, item] of records.entries()) {
    try {
      const entry = parseRow(item, scope);
      if (entry && !existing.some((row) => row.locked && identity(row) === identity(entry)))
        entries.push(entry);
    } catch (e) {
      throw Error("第 " + (i + 1) + " 条：" + (e instanceof Error ? e.message : "格式无效。"));
    }
  }
  if (!entries.length) throw Error("没有可导入的普通记录，受保护的 Cookie 已跳过。");
  return { entries, skipped: records.length - entries.length };
}
export function encode(list: Entry[], format: Format) {
  if (!list.length) throw Error("请先勾选要导出的 Cookie。");
  const keys = new Set<string>();
  for (const e of list) {
    if (e.locked || protection(e)) throw Error("不能导出受保护的 Cookie。");
    const key = format === "header" ? e.name : identity(e);
    if (keys.has(key)) throw Error("存在同名项，请选择 JSON 或 Netscape 格式。");
    keys.add(key);
    if (/[\r\n\t]/.test(e.name + e.value + e.domain + e.path)) throw Error("无法安全表示这条记录。");
  }
  if (format === "header") return list.map((e) => e.name + "=" + e.value).join("; ");
  if (format === "netscape")
    return (
      "# Netscape HTTP Cookie File\n" +
      list
        .map((e) =>
          [
            e.domain,
            e.hostOnly ? "FALSE" : "TRUE",
            e.path,
            e.secure ? "TRUE" : "FALSE",
            e.expirationDate ? Math.floor(e.expirationDate) : 0,
            e.name,
            e.value,
          ].join("\t"),
        )
        .join("\n") +
      "\n"
    );
  return JSON.stringify(
    list.map(({ name, value, domain, path, secure, httpOnly, sameSite, hostOnly, expirationDate }) => ({
      name,
      value,
      domain,
      path,
      secure,
      httpOnly,
      sameSite,
      hostOnly,
      session: expirationDate === undefined,
      expirationDate,
    })),
    null,
    2,
  );
}
