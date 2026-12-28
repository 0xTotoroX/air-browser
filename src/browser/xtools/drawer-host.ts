// [INPUT] 已开启回看的 X 顶层文档和用户点击或快捷键
// [OUTPUT] 原位置可退出的右侧抽屉，载入失败回退到独立管理页
// [ROLE] 只挂载扩展框架和核验一次性请求。历史、搜索词、缩略图都不经过网页
const frameURL = () => chrome.runtime.getURL("rewind-drawer.html");

export function registerDrawer() {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (
      msg?.type !== "air.x.drawer.authorize" ||
      sender.id !== chrome.runtime.id ||
      sender.url?.split("#")[0] !== frameURL() ||
      sender.tab?.id == null ||
      sender.tab.incognito ||
      !sender.frameId ||
      typeof msg.token !== "string" ||
      msg.token.length !== 36
    )
      return;
    chrome.tabs
      .sendMessage(sender.tab.id, { type: "air.x.drawer.verify", token: msg.token }, { frameId: 0 })
      .then(
        (ok) => reply(ok === true),
        () => reply(false),
      );
    return true;
  });
}

export function drawerHost(signal: AbortSignal, entry: HTMLButtonElement, fallback: () => void) {
  let panel: HTMLElement | undefined,
    frame: HTMLIFrameElement | undefined,
    token = "",
    restore: HTMLElement | null = null,
    timer = 0;
  const link = frameURL();
  const origin = new URL(link).origin;
  entry.setAttribute("aria-haspopup", "dialog");
  entry.setAttribute("aria-expanded", "false");
  function close(focus = true) {
    if (!panel) return;
    clearTimeout(timer);
    token = "";
    panel.remove();
    panel = frame = undefined;
    entry.setAttribute("aria-expanded", "false");
    if (focus && restore?.isConnected) restore.focus({ preventScroll: true });
    restore = null;
  }
  function authorize(
    msg: { type: string; token: string },
    sender: chrome.runtime.MessageSender,
    reply: (ok: boolean) => void,
  ) {
    if (msg?.type !== "air.x.drawer.verify" || sender.id !== chrome.runtime.id || sender.tab) return;
    const ok = !!token && token === msg.token && !!frame?.isConnected && !signal.aborted;
    if (ok) token = "";
    reply(ok);
  }
  chrome.runtime.onMessage.addListener(authorize);
  function fail() {
    close(false);
    if (!signal.aborted && !document.hidden) fallback();
  }
  window.addEventListener(
    "message",
    (e) => {
      if (!frame || e.source !== frame.contentWindow || e.origin !== origin) return;
      if (e.data === "air.x.drawer.ready" && !token) {
        clearTimeout(timer);
        frame.focus({ preventScroll: true });
      } else if (e.data === "air.x.drawer.close") close();
      else if (e.data === "air.x.drawer.failed") fail();
    },
    { signal },
  );
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (panel && !e.composedPath().includes(panel) && !e.composedPath().includes(entry)) close(false);
    },
    { signal, capture: true },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (panel && e.key === "Escape" && e.isTrusted) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    },
    { signal, capture: true },
  );
  signal.addEventListener(
    "abort",
    () => {
      close(false);
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(authorize);
    },
    { once: true },
  );
  return {
    close,
    toggle() {
      if (panel) {
        close();
        return;
      }
      if (signal.aborted || document.hidden || !chrome.runtime?.id) return;
      restore = document.activeElement instanceof HTMLElement ? document.activeElement : entry;
      panel = document.createElement("air-x-rewind");
      panel.style.cssText =
        "all:initial!important;position:fixed!important;inset:0 0 0 auto!important;width:min(440px,100vw)!important;z-index:2147483647!important;box-shadow:0 0 30px rgba(101,119,134,.22),0 0 4px rgba(101,119,134,.12)!important";
      const root = panel.attachShadow({ mode: "closed" });
      frame = document.createElement("iframe");
      const colors = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number);
      const sum = colors ? colors[0] + colors[1] + colors[2] : 765;
      const appearance = sum > 600 ? "light" : sum < 10 ? "dark" : "dim";
      token = crypto.randomUUID();
      frame.title = "刚刚看过";
      frame.referrerPolicy = "no-referrer";
      frame.style.cssText =
        "display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:normal";
      frame.src = link + "#" + token + "/" + appearance;
      root.append(frame);
      document.documentElement.append(panel);
      entry.setAttribute("aria-expanded", "true");
      timer = window.setTimeout(fail, 4500);
    },
  };
}
// Rewind for X 0.2.1 的窄屏入口避让，Copyright (c) 2026 yetone · MIT。
const DOCK = [
  '[data-testid="GrokDrawerHeader"]',
  '[data-testid="chat-drawer-main"]',
  '[data-testid^="FloatingActionButtons"]',
  '[data-slot="xds-dock-window"]',
  'a[href="/compose/post"]',
].join(", ");
// The tab bar: X's own mark for it, or whatever is fixed across the bottom.
function tabBar(vw: number, vh: number, fab: HTMLElement) {
  const marked = document.querySelector('[data-testid="BottomBar"]');
  if (marked) return marked.getBoundingClientRect();
  for (const entry of document.elementsFromPoint(vw / 2, vh - 2)) {
    if (entry === fab) continue;
    let el: Element | null = entry;
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (getComputedStyle(el).position !== "fixed") continue;
      const r = el.getBoundingClientRect();
      return r.width >= vw * 0.9 && r.height <= 120 ? r : null;
    }
    return null;
  }
  return null;
}
export function placeFallback(fab: HTMLElement) {
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  let top = Infinity;
  let right = 0;
  for (const el of document.querySelectorAll(DOCK)) {
    const r = el.getBoundingClientRect();
    // The sidebar's Post button is on the left; the floating ones on the right.
    if (!r.width || !r.height || r.top < 80 || r.left < vw / 2) continue;
    if (r.top < top) [top, right] = [r.top, r.right];
  }
  let pos =
    top === Infinity ? ["20px", "20px"] : [`${Math.round(vw - right)}px`, `${Math.round(vh - top + 12)}px`];
  if (top === Infinity) {
    const bar = tabBar(vw, vh, fab);
    if (bar?.height && bar.top > vh / 2 && bar.top < vh) pos = ["16px", `${Math.round(vh - bar.top + 16)}px`];
  }
  if (fab.style.right !== pos[0]) fab.style.right = pos[0];
  if (fab.style.bottom !== pos[1]) fab.style.bottom = pos[1];
}
