// [INPUT] 扩展页面或后台已校验的回看记录
// [OUTPUT] 按最近浏览时间读取首屏或完整历史，维护容量限制
// [ROLE] 跨窗口使用同一 IndexedDB 事务去重和裁剪，网页没有读取入口
import { caps, combine, type Visit } from "./model";

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  work: (rows: IDBObjectStore, meta: IDBObjectStore) => Promise<T>,
) {
  const open = indexedDB.open("air-x-rewind", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("visits", { keyPath: "id" }).createIndex("last", "last");
    open.result.createObjectStore("meta");
  };
  const db = await request(open);
  try {
    const tx = db.transaction(["visits", "meta"], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? Error("写入已撤回"));
    });
    try {
      const result = await work(tx.objectStore("visits"), tx.objectStore("meta"));
      await done;
      return result;
    } catch (err) {
      try {
        tx.abort();
      } catch {}
      await done.catch(() => {});
      throw err;
    }
  } finally {
    db.close();
  }
}
const limitOf = async (meta: IDBObjectStore): Promise<number> => (await request(meta.get("limit"))) ?? 30000;

async function trim(rows: IDBObjectStore, limit: number) {
  const extra = (await request(rows.count())) - limit;
  if (extra > 0) for (const id of await request(rows.index("last").getAllKeys(null, extra))) rows.delete(id);
}
export function saveVisit(v: Visit, update = false) {
  return transaction("readwrite", async (rows, meta) => {
    const old = (await request(rows.get(v.id))) as Visit | undefined;
    if (update && !old) return;
    const next = combine(old, v, !update);
    if (update && old) next.last = old.last;
    rows.put(next);
    if (!old) await trim(rows, await limitOf(meta));
  });
}
export function importHistory(items: Visit[]) {
  return transaction("readwrite", async (rows, meta) => {
    const limit = await limitOf(meta);
    const keys = new Set(await request(rows.getAllKeys()));
    let added = 0;
    for (const v of items) if (!keys.has(v.id)) added++;
    if (keys.size + added > limit) throw Error("合并后将超过 " + limit + " 条，请先调高上限");
    const existing = await Promise.all(
      items.map((v) => (keys.has(v.id) ? request(rows.get(v.id)) : undefined)),
    );
    items.forEach((v, i) => rows.put(combine(existing[i], v)));
    return added;
  });
}
export function readHistory() {
  return transaction("readonly", async (rows, meta) => ({
    items: ((await request(rows.index("last").getAll())) as Visit[]).reverse(),
    limit: await limitOf(meta),
  }));
}
export function changeLimit(limit: number) {
  if (!caps.includes(limit)) throw Error("无效上限");
  return transaction("readwrite", async (rows, meta) => {
    meta.put(limit, "limit");
    await trim(rows, limit);
  });
}
export function removeHistory(id?: string) {
  return transaction("readwrite", async (rows) => {
    if (id === undefined) rows.clear();
    else rows.delete(id);
  });
}

/** 抽屉先读第一屏，只有筛选或继续浏览时才需要完整索引。 */
export function recentHistory(size: number) {
  return transaction("readonly", async (rows) => {
    const count = request(rows.count());
    const items = await new Promise<Visit[]>((resolve, reject) => {
      const records: Visit[] = [];
      const req = rows.index("last").openCursor(null, "prev");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(records);
        records.push(cursor.value);
        if (records.length >= size) resolve(records);
        else cursor.continue();
      };
    });
    return { items, count: await count };
  });
}
