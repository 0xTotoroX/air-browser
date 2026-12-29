// [INPUT] 工具栏绑定的源文档、可选权限、当前网址的 Cookie 与真实操作
// [OUTPUT] 当前网址与本站路径切换、实时刷新、编辑与转移、清空确认和撤权
// [ROLE] 非网页资源。来源关闭或导航时清空当前视图，不向原网页发送记录
import { button, el, icon, text } from "../ui/controls";
import { binding, connect, type SiteCookies } from "./access";
import { identity, matchesPath, type Entry } from "./model";
import { editor } from "./editor";
import { clearView, exportView, importView } from "./transfer";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const result = get("result"),
  transfer = get("transfer"),
  gate = get("gate"),
  toolbar = get("toolbar");
const search = get<HTMLInputElement>("search"),
  footer = document.querySelector("footer")!;
const add = get<HTMLButtonElement>("add"),
  download = get<HTMLButtonElement>("export");
const paths = get<HTMLInputElement>("paths"),
  coverage = get("coverage");
const refresh = button("刷新列表", "refresh"),
  close = button("关闭窗口", "close");
get("nav").append(refresh, close);
get("tool").prepend(icon("cookies"));
add.prepend(icon("plus"));
let editScope: AbortController | undefined;
let site: SiteCookies | undefined,
  entries: Entry[] = [],
  view: Entry[] = [];
let busy = false,
  stopped = false,
  editing = false,
  restore: HTMLElement | undefined;
const main = document.querySelector("main")!;
const setMessage = (id: string, value: string) => {
  get(id).hidden = !value;
  get(id).textContent = value;
};
function status(value = "") {
  if (!stopped) {
    setMessage("notice", "");
    setMessage("status", value);
  }
}
function fail(e: unknown) {
  if (stopped) return;
  const message =
    e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message : "操作未完成，请刷新后重试。";
  setMessage("status", "");
  setMessage("notice", message);
}
let detach: (() => void) | undefined;
let pending = false,
  updating = false,
  generation = 0,
  timer = 0;
// 变更通知只触发本站回读，合并 Chrome 覆盖时连续的移除和新增。编辑、传输和确认期间不重绘。
function queueRefresh() {
  if (stopped || !pending || busy || editing || !transfer.hidden || updating || timer) return;
  timer = window.setTimeout(async () => {
    timer = 0;
    if (stopped || busy || editing || !transfer.hidden || !pending || !site) return;
    const version = generation;
    pending = false;
    updating = true;
    try {
      const fresh = await site.list(paths.checked);
      if (stopped) return;
      if (version !== generation || busy || editing || !transfer.hidden) {
        pending = true;
        return;
      }
      const top = result.scrollTop;
      const focused = document.activeElement?.closest<HTMLElement>(".row")?.dataset.key;
      entries = fresh;
      paint(focused);
      result.scrollTop = top;
    } catch (e) {
      fail(e);
    } finally {
      updating = false;
      queueRefresh();
    }
  }, 140);
}
function changed() {
  if (stopped) return;
  pending = true;
  if (editing || !transfer.hidden) {
    if (!busy && get("notice").hidden) status("本站记录有变化，已保留当前操作，返回后刷新。");
  } else queueRefresh();
}
function halt(message: string) {
  if (stopped) return;
  stopped = true;
  window.clearTimeout(timer);
  detach?.();
  detach = undefined;
  coverage.hidden = true;
  site?.close();
  editScope?.abort();
  gate.hidden = toolbar.hidden = transfer.hidden = footer.hidden = refresh.hidden = true;
  search.value = "";
  result.hidden = false;
  result.replaceChildren();
  transfer.replaceChildren();
  entries = [];
  view = [];
  restore = undefined;
  editing = false;
  get("count").textContent = "";
  setMessage("status", "");
  setMessage("notice", message);
}
function run(action: () => Promise<void>) {
  if (busy || stopped) return;
  busy = true;
  generation++;
  status();
  main.setAttribute("aria-busy", "true");
  void action()
    .catch(fail)
    .finally(() => {
      busy = false;
      main.removeAttribute("aria-busy");
      queueRefresh();
    });
}
function header() {
  paths.disabled = add.disabled = refresh.disabled = search.disabled = editing;
  footer.hidden = editing || !transfer.hidden;
  get("count").hidden = !transfer.hidden;
  coverage.hidden = toolbar.hidden = editing || !transfer.hidden;
  refresh.hidden = gate.hidden === false || !transfer.hidden;
}
function paint(focusId?: string) {
  if (stopped) return;
  const term = search.value.trim().toLowerCase();
  view = entries.filter((e) => [e.name, e.domain, e.path].some((s) => s.toLowerCase().includes(term)));
  get("count").textContent = (term ? view.length + " / " : "") + entries.length + " 条";
  download.disabled = !view.some((e) => !e.locked);
  const list = document.createDocumentFragment();
  let focus: HTMLButtonElement | undefined;
  for (const e of view) {
    const row = button(e.name || "无名称");
    row.className = "row";
    row.dataset.key = identity(e);
    row.setAttribute("aria-expanded", "false");
    const meta = [e.domain, e.path, e.locked ?? (e.expirationDate ? "持久" : "会话")].join(" · ");
    row.setAttribute("aria-label", (e.name || "无名称") + " · " + meta);
    const name = text("strong", e.name || "无名称");
    row.append(el("span", { className: "caption" }, [name, text("small", meta)]), icon("next"));
    const cell = el("div", { className: "cell" }, [row]);
    row.onclick = () => {
      if (!editing && !busy) edit(cell, row, e);
    };
    if (identity(e) === focusId) focus = row;
    list.append(cell);
  }
  if (!view.length) list.append(text("p", term ? "没有匹配的记录" : "当前网址没有可显示的 Cookie", "empty"));
  result.replaceChildren(list);
  if (focus) focus.focus({ preventScroll: true });
}
async function load(message = "", focusId?: string) {
  const rows = await site!.list(paths.checked);
  if (!stopped && !detach) detach = site!.watch(() => paths.checked, changed);
  if (stopped) return;
  editScope?.abort();
  entries = rows;
  gate.hidden = transfer.hidden = true;
  transfer.replaceChildren();
  result.hidden = false;
  editing = false;
  restore = undefined;
  header();
  paint(focusId);
  status(message);
}
function cancel() {
  if (stopped) return;
  editScope?.abort();
  const target = restore;
  transfer.hidden = true;
  transfer.replaceChildren();
  result.hidden = false;
  editing = false;
  header();
  result.querySelector(".editor")?.remove();
  result.querySelectorAll<HTMLButtonElement>(".row").forEach((row) => {
    row.disabled = false;
    row.setAttribute("aria-expanded", "false");
  });
  restore = undefined;
  status();
  target?.focus({ preventScroll: true });
  queueRefresh();
}
function edit(cell: HTMLElement, anchor: HTMLElement, entry?: Entry) {
  if (!site || editing || busy || stopped) return;
  status();
  editing = true;
  restore = anchor;
  header();
  for (const row of result.querySelectorAll<HTMLButtonElement>(".row")) {
    if (row === anchor) row.setAttribute("aria-expanded", "true");
    else row.disabled = true;
  }
  editScope = new AbortController();
  const { form, focus } = editor(
    site.scope,
    entry,
    editScope.signal,
    async (next) => {
      await site!.edit(entry, next);
      if (stopped) return;
      if (!entry || (next && identity(next) !== identity(entry))) search.value = "";
      if (next && !matchesPath(next.path, site!.scope.path)) paths.checked = true;
      await load(next ? "已保存。" : "已删除。", next ? identity(next) : undefined);
      if (!next) search.focus();
    },
    cancel,
    run,
  );
  form.addEventListener("input", () => {
    if (!busy) setMessage("notice", "");
  });
  if (entry) cell.append(form);
  else cell.prepend(form);
  focus();
  form.scrollIntoView({ block: "nearest" });
}
function openTransfer(kind: "import" | "export" | "clear") {
  if (!site || busy || stopped || editing) return;
  restore = get(kind);
  status();
  result.hidden = true;
  transfer.hidden = false;
  header();
  const actions = { box: transfer, site, cancel, done: (message: string) => load(message), run, status };
  if (kind === "import") importView(actions);
  else
    run(async () => {
      try {
        if (kind === "clear") await clearView(actions);
        else await exportView(actions, view);
      } catch (e) {
        cancel();
        throw e;
      }
    });
}

get("cancel").onclick = close.onclick = () => window.close();
refresh.onclick = () => run(() => load("已刷新。"));
search.oninput = () => {
  if (!editing && !busy) {
    status();
    paint();
  }
};
add.onclick = () => edit(result, add);
get("import").onclick = () => openTransfer("import");
get("clear").onclick = () => openTransfer("clear");
download.onclick = () => openTransfer("export");
paths.onchange = () =>
  run(async () => {
    try {
      await load();
    } catch (e) {
      paths.checked = !paths.checked;
      throw e;
    }
  });
get("allow").onclick = () =>
  run(async () => {
    await site!.grant();
    if (stopped) return;
    if (!chrome.cookies) {
      location.reload();
      return;
    }
    await load();
  });
get("revoke").onclick = () =>
  run(async () => {
    if (
      !(await chrome.permissions.remove({ permissions: ["cookies"] })) ||
      (await chrome.permissions.contains({ permissions: ["cookies"] }))
    )
      throw Error("撤销失败，请在扩展设置中核对权限。");
    halt("已撤销 Cookie 权限。");
  });
document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.key !== "Escape") return;
  e.preventDefault();
  if (busy) return;
  if (editing || !transfer.hidden) cancel();
  else if (search.value) {
    search.value = "";
    paint();
    search.focus();
  } else window.close();
});
main.addEventListener(
  "click",
  (e) => {
    if (!e.isTrusted || busy) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);
window.addEventListener("pagehide", () => halt("窗口已失效，请从原网页重新打开。"), { once: true });
run(async () => {
  gate.hidden = toolbar.hidden = transfer.hidden = footer.hidden = refresh.hidden = true;
  get("host").textContent = "Cookie 管理";
  const target = binding(location.hash);
  const leave = () => halt("来源网页已关闭或切换，请回到网页重新打开 Air。");
  chrome.tabs.onRemoved.addListener((id) => {
    if (id === target.tabId) leave();
  });
  chrome.tabs.onReplaced.addListener((_, id) => {
    if (id === target.tabId) leave();
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id !== target.tabId) return;
    if (change.status === "loading") return leave();
    if (change.url && site) {
      const url = URL.parse(change.url);
      if (!url || url.origin + url.pathname !== site.scope.url) leave();
    }
  });
  chrome.permissions.onRemoved.addListener((p) => {
    if (p.permissions?.includes("cookies")) halt("已撤销 Cookie 权限。");
    else if (p.origins?.length && site)
      void site.granted().then((ok) => {
        if (!ok) halt("本站权限已失效。");
      });
  });
  const connected = await connect(location.hash);
  if (stopped) return;
  site = connected;
  get("host").textContent = site.scope.host;
  if (!(await site.granted())) {
    if (!stopped) {
      gate.hidden = false;
      get("allow").focus();
    }
    return;
  }
  refresh.hidden = false;
  await load();
  if (!stopped) search.focus();
});
