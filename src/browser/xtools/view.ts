// [INPUT] 扩展本机历史、搜索和管理操作、用户选择的导入文件
// [OUTPUT] X 推文列表、时间分组、筛选和可恢复的 JSON 导出
// [ROLE] 仅在扩展页显示私人数据，纯文本渲染，不加载远程资源
import { el, text, button } from "../ui/controls";
import { readSite } from "../enhancements/config";
import { caps, categories, matches, target, unpack, type Visit } from "./model";
import { readHistory, removeHistory, changeLimit, importHistory } from "./store";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const results = byId("results"),
  filters = byId("filters"),
  more = byId("more");
const query = byId<HTMLInputElement>("query"),
  limit = byId<HTMLSelectElement>("limit"),
  file = byId<HTMLInputElement>("file");
const report = byId("report"),
  notice = byId("notice");
let all: Visit[] = [],
  selected: Visit[] = [],
  kind = categories[0],
  size = 0,
  revision = 0,
  busy = false;
const fmt = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const time = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
function day(ms: number) {
  const date = new Date(ms),
    now = new Date();
  if (date.toDateString() === now.toDateString()) return "今天";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "昨天";
  return date.toLocaleDateString("zh-CN");
}
function showError(e: unknown) {
  notice.hidden = false;
  notice.textContent = e instanceof Error ? e.message : "无法访问历史，请重试";
}
async function refresh() {
  const id = ++revision;
  const [snapshot, cfg] = await Promise.all([readHistory(), readSite("x")]);
  if (id !== revision) return;
  all = snapshot.items;
  limit.value = String(snapshot.limit);
  byId("state").textContent = cfg.enabled && cfg.record ? "正在记录 X 首页" : "记录已暂停";
  render(false);
}
async function perform(work: () => Promise<string>) {
  if (busy) return;
  busy = true;
  revision++;
  notice.hidden = true;
  report.textContent = "";
  try {
    const result = await work();
    await refresh();
    report.textContent = result;
  } catch (e) {
    showError(e);
    await refresh().catch(showError);
  } finally {
    busy = false;
  }
}
function card(t: Visit) {
  const article = el("article");
  const when = text("span", time.format(t.last) + (t.visits > 1 ? " · " + t.visits + " 次" : ""), "when");
  when.title = "首次 " + fmt.format(t.first) + " · 最近 " + fmt.format(t.last);
  const remove = button("删除此条记录", undefined, "删除");
  remove.onclick = () =>
    void perform(async () => {
      await removeHistory(t.id);
      return "已删除这条记录";
    });
  const author = el("div", { className: "author" }, [
    text("strong", t.name),
    text("span", "@" + t.handle),
    when,
    remove,
  ]);
  const link = el("a", {
    className: "body",
    attrs: { href: target(t), target: "_blank", rel: "noopener noreferrer" },
  });
  link.append(t.text || "打开原推文");
  if (t.quote) link.append(text("span", t.quote, "quote"));
  article.append(author, link);
  const tags = [t.image && "图片", t.video && "视频", t.context && "转帖"].filter(Boolean);
  const types = text("p", tags.join(" · "), "types");
  if (t.media.length) {
    const show = button("从原站加载预览", undefined, "查看缩略图");
    show.onclick = () => {
      const previews = el("div", { className: "previews" });
      for (const url of t.media) {
        const img = el("img", {
          attrs: { alt: "原图不可用", referrerpolicy: "no-referrer", loading: "lazy", src: url },
        });
        previews.append(img);
      }
      article.append(previews);
      show.remove();
    };
    types.append(show);
  }
  if (tags.length || t.media.length) article.append(types);
  return article;
}
function append() {
  const batch = document.createDocumentFragment();
  const end = Math.min(size + 60, selected.length);
  for (; size < end; size++) {
    const v = selected[size],
      prev = selected[size - 1];
    if (!prev || prev.last - v.last > 600000 || day(prev.last) !== day(v.last))
      batch.append(text("h2", day(v.last) + " · " + time.format(v.last)));
    batch.append(card(v));
  }
  results.append(batch);
  more.hidden = size >= selected.length;
}
function render(reset = true) {
  const count = reset ? 0 : size,
    q = query.value.trim();
  selected = all.filter((t) => matches(t, kind, q));
  byId("total").textContent = selected.length.toLocaleString() + " 条";
  results.replaceChildren();
  size = 0;
  if (!selected.length)
    results.append(
      text(
        "p",
        all.length ? "没有匹配的记录" : "暂无记录。开启回看后，在 X 首页浏览的推文会显示在这里。",
        "empty",
      ),
    );
  do {
    append();
  } while (size < Math.min(count, selected.length));
  for (const btn of filters.children) btn.setAttribute("aria-pressed", String(btn.textContent === kind));
}
for (const name of categories) {
  const btn = button(name, undefined, name);
  btn.onclick = () => {
    kind = name;
    render();
  };
  filters.append(btn);
}
for (const n of caps) limit.append(new Option(n.toLocaleString() + " 条", String(n)));
limit.onchange = () =>
  void perform(async () => {
    const next = Number(limit.value);
    if (next < all.length && !confirm("仅保留最近 " + next + " 条，其他记录将被删除。继续吗？")) return "";
    await changeLimit(next);
    return "已更新保存上限";
  });
query.oninput = () => render();
more.onclick = append;
byId("manage").onclick = () => {
  const box = byId("settings");
  box.hidden = !box.hidden;
  byId("manage").setAttribute("aria-expanded", String(!box.hidden));
};
byId("load").onclick = () => file.click();
file.onchange = () => {
  const source = file.files?.[0];
  file.value = "";
  if (!source) return;
  void perform(async () => {
    if (source.size > 150 * 1024 * 1024) throw Error("文件过大，请分批导入");
    let raw;
    try {
      raw = JSON.parse(await source.text());
    } catch {
      throw Error("不能读取历史 JSON");
    }
    const rows = unpack(raw);
    const count = await importHistory(rows);
    query.value = "";
    kind = categories[0];
    return "已核对 " + rows.length + " 条，新增 " + count + " 条，合并 " + (rows.length - count) + " 条";
  });
};
byId("save").onclick = () =>
  void perform(async () => {
    const { items } = await readHistory();
    const blob = new Blob([JSON.stringify({ format: "air-x-history", version: 1, items })], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = el("a", {
      attrs: { href: url, download: "Air-X-" + new Date().toISOString().slice(0, 10) + ".json" },
    });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return "已请求导出 " + items.length + " 条";
  });
byId("erase").onclick = () => {
  if (!confirm("清空此配置中的全部 X 浏览历史？此操作无法撤销。")) return;
  void perform(async () => {
    await removeHistory();
    return "已清空历史";
  });
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !busy) void refresh().catch(showError);
});
void refresh().catch(showError);
