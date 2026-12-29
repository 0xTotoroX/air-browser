// [INPUT] 工具栏触发的标签和顶层文档、用户授权、未提交的编辑或导入
// [OUTPUT] 当前网址的非分区 Cookie、安全预览、修改与回读结果
// [ROLE] 仅在独立的扩展页使用 cookies 接口。值不经消息传递、不进日志或持久存储
import { ensureAccess } from "../core/grant";
import { identity, mask, same, scopeOf, verifyChange, type Change, type Entry, type Scope } from "./model";

const stale = "来源网页已关闭或切换，请回到网页重新打开 Air。";
export type Binding = { tabId: number; documentId: string };
export function binding(hash: string): Binding {
  const params = new URLSearchParams(hash.slice(1));
  const tabId = Number(params.get("tab")),
    documentId = params.get("doc") ?? "";
  if (!Number.isSafeInteger(tabId) || tabId <= 0 || !/^[\da-f-]{32,36}$/i.test(documentId))
    throw Error(stale);
  return { tabId, documentId };
}
async function documentScope({ tabId, documentId }: Binding) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.incognito || tab.discarded || tab.pendingUrl) throw Error(stale);
    const [proof] = await chrome.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      world: "ISOLATED",
      func: () => location.origin + location.pathname,
    });
    if (!proof?.result || proof.frameId !== 0 || proof.documentId !== documentId) throw Error(stale);
    return scopeOf(proof.result);
  } catch {
    throw Error(stale);
  }
}
export async function connect(hash: string) {
  const target = binding(hash);
  const scope = await documentScope(target);
  return new SiteCookies(target, scope);
}
export class SiteCookies {
  private storeId?: string;
  private closed = false;
  constructor(
    readonly target: Binding,
    readonly scope: Scope,
  ) {}
  private get permissions(): chrome.permissions.Permissions {
    return { permissions: ["cookies"], origins: [this.scope.pattern] };
  }
  granted() {
    return chrome.permissions.contains(this.permissions);
  }
  async grant() {
    if (this.closed) throw Error(stale);
    await ensureAccess(this.permissions);
  }
  close() {
    this.closed = true;
  }
  async current() {
    if (this.closed || !(await this.granted())) throw Error("请重新授权后查看。");
    const live = await documentScope(this.target);
    if (this.closed || live.url !== this.scope.url) throw Error(stale);
    const stores = await chrome.cookies.getAllCookieStores().catch(() => []);
    const id = stores.find((s) => s.tabIds.includes(this.target.tabId))?.id;
    if (!id || this.closed || (this.storeId !== undefined && this.storeId !== id)) throw Error(stale);
    this.storeId = id;
    return { url: this.scope.url, storeId: id };
  }
  async list(): Promise<Entry[]> {
    const filter = await this.current();
    const rows = await chrome.cookies.getAll(filter).catch(() => {
      throw Error("未能读取，请检查本站权限。");
    });
    if (this.closed) throw Error(stale);
    return rows
      .filter((row) => !row.partitionKey && row.storeId === filter.storeId)
      .map((row) => mask(row, this.scope))
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path),
      );
  }
  async selected(items: Entry[]) {
    const fresh = await this.list();
    for (const row of items) verifyChange(fresh, row, row, this.scope);
    return items;
  }
  async edit(before?: Entry, after?: Entry) {
    return navigator.locks.request("air.cookies.write", () => this.write(before, after));
  }
  async import(plan: Change[]) {
    return navigator.locks.request("air.cookies.write", async () => {
      const pending = plan.filter((c) => c.action !== "same");
      const snapshot = await this.list();
      for (const row of pending) verifyChange(snapshot, row.before, row.after, this.scope);
      let count = 0;
      for (const row of pending) {
        try {
          await this.write(row.before, row.after);
          count++;
        } catch {
          throw Error("已确认 " + count + " / " + pending.length + " 条。已停止导入，请刷新核对。");
        }
      }
      return count;
    });
  }
  private async write(before?: Entry, after?: Entry) {
    const list = await this.list();
    verifyChange(list, before, after, this.scope);
    const record = (after ?? before)!;
    const { name, domain, hostOnly, path, secure, sameSite } = record;
    // remove 只按 URL 和名称定位。让指定域和路径的这一条过期，避免误删其他同名项。
    const request: chrome.cookies.SetDetails = {
      url: this.scope.url,
      storeId: this.storeId,
      name,
      path,
      secure,
      sameSite,
      ...(!hostOnly ? { domain } : {}),
      value: after?.value ?? "",
      ...(after
        ? after.expirationDate === undefined
          ? {}
          : { expirationDate: after.expirationDate }
        : { expirationDate: 1 }),
    };
    await chrome.cookies.set(request).catch(() => {
      throw Error("浏览器拒绝修改，请核对属性和网站权限。");
    });
    const saved = (await this.list()).find((e) => identity(e) === identity(record));
    if (after ? !saved || !same(saved, after) : !!saved) throw Error("浏览器回读与预期不一致，请刷新核对。");
  }
}
