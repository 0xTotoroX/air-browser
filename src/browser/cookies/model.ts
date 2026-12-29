// [INPUT] 点击 Air 时的网页地址、浏览器返回的 Cookie 和用户草稿
// [OUTPUT] 当前网址与本站范围、只读标记、改名冲突和批量清空核对、导入预览
// [ROLE] 纯规则。身份由名称、域与路径共同确定，值不参与定位
import { sitePattern } from "../core/settings";

export type Scope = { url: string; host: string; path: string; pattern: string; https: boolean };
export type Entry = Pick<
  chrome.cookies.Cookie,
  "domain" | "name" | "path" | "value" | "hostOnly" | "httpOnly" | "sameSite" | "secure" | "expirationDate"
> & { locked?: string };
export type Change = { action: "add" | "replace" | "same"; before?: Entry; after: Entry };
export const sameSites = ["unspecified", "lax", "strict", "no_restriction"] as const;
export function scopeOf(href: string): Scope {
  const u = URL.parse(href),
    pattern = sitePattern(href);
  if (!u || !pattern || u.username || u.password || u.hostname.includes("*"))
    throw Error("请从普通网页打开 Cookie 管理。");
  return {
    url: u.origin + u.pathname,
    host: u.hostname,
    path: u.pathname,
    pattern,
    https: u.protocol === "https:",
  };
}
export function identity(e: Entry) {
  return JSON.stringify([e.name, e.domain, e.hostOnly, e.path]);
}
export function same(a: Entry, b: Entry) {
  return (
    identity(a) === identity(b) &&
    a.value === b.value &&
    a.secure === b.secure &&
    a.httpOnly === b.httpOnly &&
    a.sameSite === b.sameSite &&
    a.expirationDate === b.expirationDate &&
    a.locked === b.locked
  );
}
// 无法通过名称识别所有凭据。普通记录同样默认掩码，只能在扩展页逐条选中。
export function protection(e: Entry) {
  if (e.httpOnly) return "HttpOnly";
  if (
    /(?:token|auth|session|csrf|xsrf|password|passwd|credential|jwt|ticket|(?:^|[-_.])(?:sid|sso|ssid|sess|key|login|secret|bearer)(?:$|[-_.])|^(?:__Host-|__Secure-)?(?:PHPSESSID|JSESSIONID|SIDCC|(?:__Secure-[13]P)?(?:APISID|SAPISID|HSID|LSID)|ct0|c_user|xs|datr|li_at|twid|cf_clearance|NID)$)/i.test(
      e.name,
    ) ||
    /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(e.value)
  )
    return "可能与登录有关";
  if (/^__(?:Host-)?Http-/i.test(e.name)) return "受保护的名称";
}
export function mask(row: Entry, scope: Scope): Entry {
  const { name, domain, path, hostOnly, httpOnly, secure, sameSite, expirationDate } = row;
  const locked =
    protection(row) ||
    (domain.replace(/^\./, "") !== scope.host ? "上级域名共享" : "") ||
    (!name ? "未命名" : "");
  return {
    name,
    domain,
    path,
    hostOnly,
    httpOnly,
    secure,
    sameSite,
    expirationDate,
    value: locked ? "" : row.value,
    ...(locked ? { locked } : {}),
  };
}
export function matchesPath(path: string, current: string) {
  return current === path || current.startsWith(path.endsWith("/") ? path : path + "/");
}
export function ownDomain(domain: string, host: string) {
  return domain === host || domain === "." + host;
}
export function relevant(row: chrome.cookies.Cookie, store: string, scope: Scope, allPaths: boolean) {
  if (row.storeId !== store || row.partitionKey || (row.secure && !scope.https)) return false;
  if (ownDomain(row.domain, scope.host)) return allPaths || matchesPath(row.path, scope.path);
  // 根域共享项只随当前网址显示。不能用字符串后缀把其他站点当成本域。
  return (
    !row.hostOnly &&
    row.domain.startsWith(".") &&
    scope.host.endsWith(row.domain) &&
    matchesPath(row.path, scope.path)
  );
}
export function check(e: Entry, scope: Scope, allPaths = false) {
  if (e.locked || protection(e)) throw Error("受保护的 Cookie 只能查看属性。");
  if (!/^[!#$%&'*+\-.^_\x60|~0-9A-Za-z]+$/.test(e.name))
    throw Error("名称不能为空或包含空格、等号等特殊字符。");
  if (/[\u0000-\u001f\u007f;]/u.test(e.value) || e.value !== e.value.trim())
    throw Error("值不能含首尾空格、分号或控制字符。");
  if (new TextEncoder().encode(e.name + e.value).length > 4096)
    throw Error("名称和值合计不能超过 4096 字节。");
  if (e.domain !== (e.hostOnly ? scope.host : "." + scope.host)) throw Error("只能修改当前主机的 Cookie。");
  if (
    !e.path.startsWith("/") ||
    /[;\u0000-\u001f\u007f]/u.test(e.path) ||
    e.path.length > 1024 ||
    e.path.split("/").some((piece) => piece === "." || piece === "..") ||
    (!allPaths && !matchesPath(e.path, scope.path))
  )
    throw Error(allPaths ? "请填写以 / 开头的有效路径。" : "路径必须匹配当前网页。");
  if (!sameSites.includes(e.sameSite)) throw Error("SameSite 无效。");
  if (e.secure && !scope.https) throw Error("Secure 需要 HTTPS 网页。");
  if (!e.secure && (e.sameSite === "no_restriction" || /^__(?:secure|host)-/i.test(e.name)))
    throw Error("此设置要求开启 Secure。");
  if (/^__host-/i.test(e.name) && (!e.hostOnly || e.path !== "/"))
    throw Error("__Host- 需要仅限当前主机，且路径为 /。");
  if (
    e.expirationDate !== undefined &&
    (!Number.isFinite(e.expirationDate) || e.expirationDate <= Date.now() / 1000)
  )
    throw Error("到期时间必须晚于现在。");
}
export function verifyChange(
  list: Entry[],
  before: Entry | undefined,
  after: Entry | undefined,
  scope: Scope,
  allPaths = false,
) {
  if (!before && !after) throw Error("缺少操作对象。");
  if (before) check(before, scope, allPaths);
  if (after) check(after, scope, allPaths);
  if (before && after && identity(before) !== identity(after)) {
    if (!allPaths) throw Error("更换名称、域名或路径前需要核对本站全部路径。");
    if (list.some((e) => identity(e) === identity(after)))
      throw Error("目标名称、域名和路径已存在，请更换目标。");
  }
  const key = identity((before ?? after)!);
  const found = list.filter((e) => identity(e) === key);
  if (before ? found.length !== 1 || !same(found[0], before) : found.length !== 0)
    throw Error("网站或其他窗口已更新这条记录，请刷新后重试。");
}
export function proposal(list: Entry[], input: Entry[], scope: Scope): Change[] {
  if (!input.length || input.length > 200) throw Error("一次可导入 1 到 200 条记录。");
  const seen = new Set<string>();
  return input.map((after) => {
    check(after, scope);
    const key = identity(after);
    if (seen.has(key)) throw Error("导入内容有重复的名称、域和路径。");
    seen.add(key);
    const before = list.find((e) => identity(e) === key);
    verifyChange(list, before, after, scope);
    if (before?.secure && !after.secure) throw Error("导入不能关闭已有 Cookie 的 Secure。");
    return { action: !before ? "add" : same(before, after) ? "same" : "replace", before, after };
  });
}

export function canClear(entry: Entry, scope: Scope) {
  if (entry.locked || !ownDomain(entry.domain, scope.host)) return false;
  try {
    check(entry, scope, true);
    return true;
  } catch {
    return false;
  }
}
export function verifyBatch(preview: Entry[], current: Entry[], scope: Scope) {
  const allowed = current.filter((e) => canClear(e, scope));
  const keys = new Set(preview.map(identity));
  if (
    !preview.length ||
    keys.size !== preview.length ||
    allowed.length !== keys.size ||
    !allowed.every((e) => keys.has(identity(e)))
  )
    throw Error("本站记录已变化，请返回列表后重新确认。");
  for (const e of preview) verifyChange(allowed, e, undefined, scope, true);
}
