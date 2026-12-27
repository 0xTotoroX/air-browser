// [INPUT] 已启用工具、X 账号页面、小煤球偏好和 LoreLab 任务状态
// [OUTPUT] 拖动吸附、主次点击、更多动作和即时反馈
// [ROLE] 网页只显示一个 Air 吉祥物，按动作归属转交，不读取或上传正文
import { initDockGaze, initDockPosition } from "./position";
import {
  actions,
  available,
  hiddenKey,
  isAction,
  isSummary,
  mascotKey,
  parseMascot,
  slots,
  type Action,
} from "./actions";
import { catalog, key as siteConfigKey, parseSite } from "../enhancements/config";
import { inspectable } from "../xtools/profile";
import { readAll } from "../core/settings";
import { bundled, parseSoot, sootKey } from "../soot/config";
import { icon } from "../ui/controls";
import markup from "./dock.html" with { type: "text" };
import style from "./dock.css" with { type: "text" };
declare const AIR_MASCOT_IMAGE: string;
type DockState = "idle" | "busy" | "complete" | "sent" | "error";
const token = Symbol.for("air.mascot.v1");
const world = globalThis as typeof globalThis & { [key: symbol]: AbortController | undefined };
function display(lifetime: AbortController, layout: ReturnType<typeof slots>, canSummarize: boolean) {
  const host = document.createElement("air-soot-dock");
  host.translate = false;
  host.className = "notranslate";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(style);
  root.adoptedStyleSheets = [sheet];
  const template = document.createElement("template");
  template.innerHTML = markup;
  root.append(template.content);
  root.querySelector<HTMLImageElement>("[data-soot-mark]")!.src = AIR_MASCOT_IMAGE;

  const layer = root.getElementById("dock-layer")!;
  const dock = root.getElementById("floating-dock")!;
  const trigger = root.getElementById("dock-trigger")!;
  const bar = root.getElementById("dock-bar")!;
  const chat = root.getElementById("secondary")!;
  const more = root.getElementById("more-btn")!;
  const menu = root.getElementById("dock-more")!;
  const tip = root.getElementById("dock-tip")!;
  const notice = root.getElementById("dock-notice")!;

  let collapseTimer: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let requesting = false;

  let panelPort: chrome.runtime.Port | undefined;
  const resetGaze = initDockGaze(dock, lifetime.signal);
  const placeDock = initDockPosition(dock, () => setExpanded(false), lifetime.signal);

  function setMore(open: boolean) {
    if (open && !layout.more.length) return;
    tip.hidden = true;
    menu.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
    more.setAttribute("aria-label", open ? "收起操作" : "更多操作");
    if (open) {
      placeDock();
      if (more.matches(":focus-visible")) menu.querySelector("button")?.focus({ preventScroll: true });
    }
  }

  function setExpanded(expanded: boolean) {
    clearTimeout(collapseTimer);
    if (!expanded) {
      if (!dock.dataset.edge || dock.dataset.dragging) resetGaze();
      if (bar.contains(root.activeElement) || menu.contains(root.activeElement))
        trigger.focus({ preventScroll: true });
      setMore(false);
    }
    dock.dataset.expanded = String(expanded);
    trigger.setAttribute("aria-expanded", String(expanded));
    bar.inert = !expanded;
  }

  function clearFeedback() {
    clearTimeout(noticeTimer);
    notice.hidden = true;
    delete dock.dataset.reaction;
  }

  function feedback(state: "complete" | "error", message?: string) {
    clearFeedback();
    dock.dataset.reaction = state;
    if (message) {
      tip.hidden = true;
      notice.textContent = message;
      notice.hidden = false;
    }
    noticeTimer = setTimeout(clearFeedback, message ? 2700 : 900);
  }

  function setState(state: DockState) {
    const previous = dock.dataset.state;
    dock.dataset.state = state;
    if (state !== previous) {
      clearFeedback();
      if (previous === "busy" || previous === "sent") {
        if (state === "complete") feedback("complete");
        if (state === "error") feedback("error", "总结失败，点击查看原因");
      }
    }
    const idle = "智能总结";
    const label = { busy: "查看进度", idle, complete: "查看总结", sent: "查看对话", error: "查看失败原因" };
    const title = layout.primary === "summarize" ? label[state] : actions[layout.primary].label;
    trigger.setAttribute("aria-label", title);
    if (!tip.hidden && trigger.matches(":hover, :focus-visible")) tip.textContent = title;
  }

  // 侧栏关闭后本地任务仍会继续。只取状态，不把结果或字幕带回网页。
  async function refreshState() {
    if (!canSummarize || lifetime.signal.aborted || !chrome.runtime?.id) return;
    try {
      const status = await chrome.runtime.sendMessage({ type: "GET_DOCK_STATE" });
      if (!lifetime.signal.aborted && !panelPort && status?.url === location.href) setState(status.state);
    } catch {
      // 更新扩展时旧文档的消息 API 可能同步失效。
      if (!chrome.runtime?.id) lifetime.abort();
    }
  }

  function onConnect(port: chrome.runtime.Port) {
    if (
      !canSummarize ||
      port.name !== "lorelab-dock-chat" ||
      port.sender?.id !== chrome.runtime.id ||
      port.sender?.url?.split("?")[0] !== chrome.runtime.getURL("lorelab/sidepanel.html")
    )
      return;
    panelPort?.disconnect();
    panelPort = port;
    port.onMessage.addListener(({ state }: { state: DockState }) => {
      if (panelPort === port) setState(state);
    });
    port.onDisconnect.addListener(() => {
      if (port === panelPort) panelPort = undefined;
    });
  }

  chat.replaceChildren(icon(actions[layout.secondary].icon));
  chat.setAttribute("aria-label", actions[layout.secondary].label);
  more.hidden = !layout.more.length;
  for (const action of layout.more) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.action = action;
    btn.append(icon(actions[action].icon), actions[action].label);
    menu.append(btn);
  }
  document.documentElement.append(host);
  if (layer.showPopover) {
    layer.popover = "manual";
    try {
      layer.showPopover();
    } catch {
      layer.removeAttribute("popover");
    }
  }
  setState("idle");
  placeDock();
  void refreshState();
  async function invoke(action: Action) {
    if (lifetime.signal.aborted || requesting || !chrome.runtime?.id) return;
    requesting = true;
    clearFeedback();
    setMore(false);
    try {
      const result = await chrome.runtime.sendMessage({
        type: isSummary(action) ? "PAGE_PANEL_ACTION" : "air.mascot.run",
        action,
      });
      if (!result?.ok) throw Error(result?.message || "无法打开，请检查功能设置");
      if (!isSummary(action)) setExpanded(false);
    } catch (err) {
      feedback(
        "error",
        err instanceof Error && /[一-龥]/.test(err.message) ? err.message : "请刷新页面后重试",
      );
    } finally {
      requesting = false;
    }
  }
  function reveal() {
    if (lifetime.signal.aborted || dock.dataset.dragging) return;
    if (!panelPort && dock.dataset.state === "busy") void refreshState();
    setExpanded(true);
  }
  function showTip(target: HTMLElement) {
    if (!menu.hidden || !notice.hidden || dock.dataset.dragging) return;
    tip.textContent = target.getAttribute("aria-label");
    const box = target.getBoundingClientRect();
    tip.style.top = `${box.top + box.height / 2 - dock.getBoundingClientRect().top}px`;
    tip.hidden = false;
  }
  for (const target of [trigger, more, chat]) {
    target.addEventListener("mouseenter", () => showTip(target));
    target.addEventListener("mouseleave", () => {
      tip.hidden = true;
    });
    target.addEventListener("focus", () => {
      if (target.matches(":focus-visible")) showTip(target);
    });
    target.addEventListener("blur", () => {
      tip.hidden = true;
    });
  }
  dock.addEventListener("mouseenter", reveal);
  dock.addEventListener("mouseleave", () => {
    clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => {
      if (!root.activeElement?.matches(":focus-visible")) setExpanded(false);
    }, 160);
  });
  dock.addEventListener("focusout", (event) => {
    if (!dock.contains(event.relatedTarget as Node | null) && !dock.matches(":hover")) setExpanded(false);
  });
  dock.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (menu.hidden) {
        setExpanded(false);
        trigger.focus({ preventScroll: true });
      } else {
        setMore(false);
        more.focus({ preventScroll: true });
      }
    } else if (event.key === "Tab" && !event.shiftKey && event.target === trigger) reveal();
    event.stopPropagation();
  });
  // 保留用户的网页选区。仅在侧栏主动引用时才由 LoreLab 读取。
  for (const target of [chat, trigger, menu])
    target.addEventListener("mousedown", (event) => event.preventDefault());
  dock.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!event.isTrusted) return;
    const target = (event.target as Element).closest("button");
    if (target === more) setMore(menu.hidden);
    else if (target === trigger) void invoke(layout.primary);
    else if (target === chat) void invoke(layout.secondary);
    else if (target && isAction(target.dataset.action) && menu.contains(target))
      void invoke(target.dataset.action);
  });
  trigger.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    reveal();
    setMore(true);
  });

  chrome.runtime.onConnect.addListener(onConnect);
  lifetime.signal.addEventListener(
    "abort",
    () => {
      clearTimeout(noticeTimer);
      clearTimeout(collapseTimer);
      host.remove();
      if (chrome.runtime?.id) chrome.runtime.onConnect.removeListener(onConnect);
      panelPort?.disconnect();
    },
    { once: true },
  );
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener(
    "currententrychange",
    () => {
      setExpanded(false);
      setState("idle");
      void refreshState();
    },
    { signal: lifetime.signal },
  );
}
async function mount() {
  if (
    window !== top ||
    world[token] ||
    chrome.extension.inIncognitoContext ||
    !/^https?:$/.test(location.protocol)
  )
    return;
  const scope = (world[token] = new AbortController());
  const siteKey = hiddenKey(location.origin);
  let shown: AbortController | undefined,
    serial = 0;
  function stop() {
    scope.abort();
  }
  const xKey = siteConfigKey("x");
  const onX = location.protocol === "https:" && catalog.x.hosts.includes(location.hostname);
  let hasAccount = onX && !!inspectable(location.pathname);
  function navigate() {
    const possible = onX && !!inspectable(location.pathname);
    if (possible === hasAccount) return;
    hasAccount = possible;
    void draw().catch(stop);
  }
  if (onX) {
    (window as Window & { navigation?: EventTarget }).navigation?.addEventListener(
      "currententrychange",
      navigate,
      { signal: scope.signal },
    );
    window.addEventListener("popstate", navigate, { signal: scope.signal });
  }
  async function draw() {
    const ticket = ++serial;
    const [data, configured] = await Promise.all([
      chrome.storage.local.get([mascotKey, siteKey, sootKey, ...(onX ? [xKey] : [])]),
      readAll(),
    ]);
    if (scope.signal.aborted || serial !== ticket) return;
    shown?.abort();
    const prefs = parseMascot(data[mascotKey]);
    if (!prefs.enabled) return stop();
    if (data[siteKey] === true) return;
    const summary = parseSoot(data[sootKey]);
    summary.enabled = summary.enabled && bundled() && !/(^|\.)gemini\.google\.com$/.test(location.hostname);
    shown = new AbortController();
    display(
      shown,
      slots(prefs, available(configured, summary, hasAccount && parseSite("x", data[xKey]).enabled)),
      summary.enabled,
    );
  }
  function changed(changes: Record<string, chrome.storage.StorageChange>) {
    if (
      [mascotKey, siteKey, sootKey, ...(onX ? [xKey] : [])].some((k) => changes[k]) ||
      Object.entries(changes).some(
        ([k, v]) =>
          k.startsWith("air.tools.") &&
          (v.newValue as { enabled?: unknown } | undefined)?.enabled !==
            (v.oldValue as { enabled?: unknown } | undefined)?.enabled,
      )
    )
      void draw().catch(stop);
  }
  chrome.storage.local.onChanged.addListener(changed);
  const check = () => {
    if (!chrome.runtime?.id) stop();
  };
  const tick = setInterval(check, 2200);
  document.addEventListener("visibilitychange", check, { signal: scope.signal });
  window.addEventListener(
    "pagehide",
    (event) => {
      stop();
      if (event.persisted)
        window.addEventListener(
          "pageshow",
          () => {
            if (chrome.runtime?.id) void mount();
          },
          { once: true },
        );
    },
    { signal: scope.signal },
  );
  scope.signal.addEventListener(
    "abort",
    () => {
      clearInterval(tick);
      shown?.abort();
      delete world[token];
      if (chrome.runtime?.id) chrome.storage.local.onChanged.removeListener(changed);
    },
    { once: true },
  );
  await draw().catch(stop);
}
if (document.documentElement instanceof HTMLElement) void mount();
