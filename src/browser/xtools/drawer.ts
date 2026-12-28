// [INPUT] 顶层 Air 入口的一次性确认、本机回看数据库
// [OUTPUT] 右侧搜索、筛选、浏览时段、分页与完整管理页
// [ROLE] 改编自 Rewind for X 0.2.1 的 setFilter、render 和抽屉操作。未确认来源时不读取历史
// Copyright (c) 2026 yetone · MIT · LICENSES/Rewind-for-X-MIT.txt
import { el } from "../../utils";
import { key, parseSite, readSite } from "../enhancements/config";
import { categories, matches, type Visit } from "./model";
import { readHistory, recentHistory } from "./store";
import { card, sessionLabel } from "./cards";

const pageSize = 40;
const close = () => parent.postMessage("air.x.drawer.close", "*");
async function start() {
  if (window === top || chrome.extension.inIncognitoContext) return;
  const [token, appearance] = location.hash.slice(1).split("/");
  if (!token || !(await chrome.runtime.sendMessage({ type: "air.x.drawer.authorize", token }))) return;
  const site = await readSite("x");
  if (!site.enabled || !site.record) return close();
  document.documentElement.dataset.theme = ["light", "dark", "dim"].includes(appearance)
    ? appearance
    : "light";
  history.replaceState(null, "", location.pathname);
  const panel = document.querySelector<HTMLElement>(".panel")!;
  const search = document.querySelector<HTMLInputElement>(".search")!;
  const list = document.querySelector<HTMLElement>(".list")!;
  const chips = document.querySelector<HTMLElement>(".chips")!;
  const count = document.querySelector<HTMLElement>(".count")!;
  const pref = "air.x.drawer.filter";
  let kind: string = categories[0],
    total = 0,
    end = 0,
    revision = 0;
  let source: Visit[] = [],
    shown: Visit[] = [],
    complete = false,
    pending: Promise<Visit[]> | undefined;
  function append() {
    const batch = document.createDocumentFragment();
    const upper = Math.min(end + pageSize, shown.length);
    while (end < upper) {
      const it = shown[end],
        prev = shown[end - 1];
      if (!prev || prev.last - it.last > 600000)
        batch.append(el("div", { className: "sep", text: sessionLabel(it.last) }));
      batch.append(card(it));
      end++;
    }
    list.append(batch);
  }
  function render(reset = true) {
    const q = search.value.trim();
    shown = kind === "全部" && !q ? source : source.filter((i) => matches(i, kind, q));
    const found = complete ? shown.length : total;
    count.textContent = String(found);
    const top = reset ? 0 : list.scrollTop,
      locked = reset ? 0 : end;
    list.replaceChildren();
    end = 0;
    do {
      append();
    } while (end < Math.min(locked, shown.length));
    if (!found) {
      const note = el("div", { className: "note" }, [
        el("p", { text: total ? "没有匹配的记录" : "在 X 首页看过的帖子会出现在这里" }),
      ]);
      if (total) {
        const reset = el("button", { className: "reset", text: "显示全部" });
        reset.onclick = () => {
          search.value = "";
          setFilter("全部");
        };
        note.append(reset);
      }
      list.append(note);
    }
    list.scrollTop = top;
  }
  function fail() {
    list.replaceChildren(el("div", { className: "note", text: "无法读取历史，请重新打开或到管理页查看。" }));
  }
  async function refresh(reset: boolean, more = false) {
    const id = ++revision;
    if (!complete) {
      pending ??= readHistory().then((r) => r.items);
      const data = await pending;
      if (id !== revision) return;
      source = data;
      total = data.length;
      complete = true;
      pending = undefined;
    }
    if (more) {
      shown = source;
      append();
    } else render(reset);
  }
  function select(value: string) {
    kind = value;
    for (const c of chips.children) c.setAttribute("aria-pressed", String(c.textContent === kind));
  }
  function setFilter(value: string) {
    select(value);
    void chrome.storage.local.set({ [pref]: value }).catch(() => {});
    void refresh(true).catch(fail);
  }
  for (const name of categories) {
    const chip = el("button", { className: "chip", text: name });
    chip.onclick = () => setFilter(name);
    chips.append(chip);
  }
  const saved = (await chrome.storage.local.get(pref))[pref];
  select(typeof saved === "string" && categories.includes(saved) ? saved : "全部");
  panel.hidden = false;
  panel.getBoundingClientRect();
  panel.classList.add("open");
  parent.postMessage("air.x.drawer.ready", "*");
  document.querySelector<HTMLButtonElement>(".close")!.onclick = close;
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" || (e.altKey && e.shiftKey && e.code === "KeyR")) {
      e.preventDefault();
      close();
    }
  });
  let timer = 0;
  search.oninput = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void refresh(true).catch(fail), 90);
  };
  list.addEventListener(
    "scroll",
    () => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight > 320 || pending) return;
      if (!complete) void refresh(false, true).catch(fail);
      else if (end < shown.length) append();
    },
    { passive: true },
  );
  chrome.storage.local.onChanged.addListener((changes) => {
    const change = changes[key("x")];
    if (!change) return;
    const x = parseSite("x", change.newValue);
    if (!x.enabled || !x.record) close();
  });
  const changes = new BroadcastChannel("air.x.history");
  changes.onmessage = () => {
    pending = undefined;
    complete = false;
    void refresh(false).catch(fail);
  };
  window.addEventListener("pagehide", () => changes.close(), { once: true });
  const id = ++revision;
  if (kind !== "全部") return refresh(true);
  const first = await recentHistory(pageSize);
  if (id !== revision) return;
  source = first.items;
  total = first.count;
  complete = total === source.length;
  render();
}
void start().catch(() => parent.postMessage("air.x.drawer.failed", "*"));
