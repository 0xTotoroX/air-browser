// [INPUT] X 新旧布局、详情正文、关注按钮状态、回看与过滤选项、手动账号分析
// [OUTPUT] 与 X 原生导航对齐的回看入口和账号分析，先过滤再记录可见推文
// [ROLE] 监听可见文档，切换路由、停用或重载后撤销观察与入口
import { key, parseSite } from "../enhancements/config";
import { allowSampling } from "./sampler";
import { drawerHost, placeFallback } from "./drawer-host";
import { folds } from "./filter";
import { ruleKey, parseRules, scope, type Rules } from "./rules";
import { tweet, type Tweet } from "./model";

import { posts, quoteFrame, postClock } from "./profile";
import { followKey } from "./protection";
const excluded =
  '[data-testid="placementTracking"],[data-promoted="true"],[data-testid="promotedTweet"],[data-fs-hidden-tweet],[data-fs-custom-fold="1"],[aria-hidden="true"]';
function content(el: Element | null, excludeQuote = false) {
  if (!el) return "";
  const clone = el.cloneNode(true) as Element;
  // 引用有时嵌在正文节点中，正文与引用必须分开交给过滤和回看。
  if (excludeQuote) clone.querySelectorAll(quoteFrame).forEach((node) => node.remove());
  clone
    .querySelectorAll('[class*="immersive-translate-target"],[hidden],script,style')
    .forEach((n) => n.remove());
  clone.querySelectorAll("img[alt]").forEach((n) => n.replaceWith(n.getAttribute("alt") || ""));
  clone.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  return clone.textContent?.trim() ?? "";
}
export function extract(post: HTMLElement, staged?: Element): Tweet | null {
  const hidden = post.closest("[hidden]");
  if (hidden && hidden !== staged) return null;
  if (
    post.closest(excluded) ||
    post.querySelector(
      '[data-ad-id],[data-testid="promotedIndicator"],[id$="-promoted"],a[href*="ads.twitter.com/"] + button,a[href*="/i/ads/"] + button',
    )
  )
    return null;
  const own = (sel: string) => [...post.querySelectorAll(sel)].find((el) => !el.closest(quoteFrame)) ?? null;
  const time = postClock(post);
  if (!time) return null;
  const address = post.dataset.href || time.closest("a")?.getAttribute("href") || "";
  const match = address.match(/^\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,22})(?:[/?#]|$)/);
  if (!match) return null;
  const author = '[data-testid="User-Name"],[id$="-author"]';
  const body = '[data-testid="tweetText"],[id$="-text"]';
  const name = (e: Element | null) =>
    content(e?.querySelector('[dir="auto"]') ?? e?.firstElementChild ?? e).split("\n")[0];
  const quote = post.querySelector(quoteFrame);
  const context = content(own('[data-testid="socialContext"],[id$="-social"]'));
  const video = !!own(
    'video,[data-testid="videoPlayer"],[data-testid="videoComponent"],img[src*="video_thumb"]',
  );
  const image = !!own(
    '[data-testid="tweetPhoto"] img:not([src*="video_thumb"]),[id$="-attachments"] img[src*="/media/"]',
  );
  const media = [
    ...post.querySelectorAll<HTMLImageElement | HTMLVideoElement>(
      '[data-testid="tweetPhoto"] img,[data-testid="card.wrapper"] img,[id$="-attachments"] img:not(.x-avatar img),video[poster],img[src*="video_thumb"]',
    ),
  ]
    .filter((el) => !el.closest(quoteFrame))
    .map((el) => (el instanceof HTMLVideoElement ? el.poster : el.currentSrc || el.src));
  const avatar = own(
    '[data-testid="Tweet-User-Avatar"] img,.x-avatar img,img[alt="@' + match[1] + '" i]',
  )?.getAttribute("src");
  const focused =
    address.toLowerCase().replace(/\/$/, "") === location.pathname.toLowerCase().replace(/\/$/, "");
  // 新版详情主帖的正文可能只有排版标记，页面也可能同时存在翻译按钮和作者简介。
  const detail = focused ? (own('div[dir="auto"].text-lead.whitespace-pre-wrap') ?? own("div[lang]")) : null;
  const text = content(own(body) ?? detail, true);
  const quoted = quote
    ? {
        name: name(quote.querySelector(author) ?? quote.querySelector('[dir="auto"]:not([lang])')),
        text: content(quote.querySelector(body) ?? quote.querySelector("[lang]")),
      }
    : null;
  if (!text && !quoted && !image && !video && !media.length && !focused) return null;
  return tweet({
    id: match[2],
    handle: match[1],
    name: name(own(author)),
    text,
    quote: quoted,
    context,
    image,
    video,
    media,
    avatar,
    postedAt: time.getAttribute("datetime"),
  });
}

function watch(
  signal: AbortSignal,
  record: boolean,
  active: Map<string, string>,
  following: unknown,
  inspect: boolean,
  rules?: Rules,
) {
  const link = document.createElement("button");
  link.type = "button";
  link.dataset.airRewind = "";
  link.title = "浏览历史 · Alt + Shift + R";
  link.setAttribute("aria-label", "浏览历史");
  link.style.cssText =
    "display:flex;align-items:center;box-sizing:border-box;gap:20px;flex-shrink:0;max-width:100%;height:48px;min-width:48px;padding:10px;border-radius:999px;background:transparent;cursor:pointer;color:inherit;font:inherit;font-size:19px;border:none";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  // 复用 Rewind for X 0.2.1 的实心轮廓，按 X 的 24 格画布、20 格图形比例裁掉图标留白。
  // Copyright (c) 2026 yetone · MIT · LICENSES/Rewind-for-X-MIT.txt
  svg.setAttribute("viewBox", "1.8 1.8 20.4 20.4");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "display:block;width:28px;height:28px;fill:currentColor;stroke:none;flex:none";
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute(
    "d",
    "M12 3.5a8.5 8.5 0 1 1-8.3 10.3h2.06A6.5 6.5 0 1 0 7.4 7.4L10 10H3.5V3.5l2.5 2.5A8.47 8.47 0 0 1 12 3.5Zm-1 4.25h1.75v4.27l3.13 1.8-.88 1.52-4-2.31V7.75Z",
  );
  svg.append(path);
  const label = document.createElement("span");
  label.textContent = "浏览历史";
  link.append(svg, label);
  const send = async (msg: object) => {
    try {
      if (await chrome.runtime.sendMessage(msg)) return true;
    } catch {}
    link.title = "回看暂不可用，请检查 Air 权限或刷新网页";
    return false;
  };
  const drawer = record ? drawerHost(signal, link, () => void send({ type: "air.x.open" })) : undefined;
  const open = () => drawer?.toggle();
  const navigationStyle = link.style.cssText;
  link.addEventListener(
    "click",
    (e) => {
      if (e.isTrusted) open();
    },
    { signal },
  );
  link.addEventListener("mouseenter", () => (link.style.background = "rgba(128,128,128,.16)"), { signal });
  link.addEventListener("mouseleave", () => (link.style.background = "transparent"), { signal });
  if (record)
    document.addEventListener(
      "keydown",
      (e) => {
        if (
          !e.isTrusted ||
          e.repeat ||
          e.defaultPrevented ||
          document.getElementById("x-rewind") ||
          !e.altKey ||
          !e.shiftKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.code !== "KeyR" ||
          (e.target as Element)?.closest?.('input,textarea,[contenteditable],[role="textbox"]')
        )
          return;
        e.preventDefault();
        open();
      },
      { signal },
    );
  let frame = 0;
  const tracked = new Set<HTMLElement>();
  const inView = new Set<HTMLElement>();
  const observerView = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        if (entry.isIntersecting && tracked.has(el)) inView.add(el);
        else inView.delete(el);
      }
      queue();
    },
    { threshold: [0, 0.25, 0.5, 0.75, 1] },
  );
  // 仅失效变动推文的快照。时间栏和页面外更新不应重复解析整条信息流。
  let cache = new WeakMap<HTMLElement, Tweet | null>();
  let dirty = true;
  const local = folds(signal, rules, queue, following, inspect);
  let profileNeeded = false;
  function observe() {
    const place = scope(route);
    const needed = profileNeeded || (record && route === "/home") || !!(place && (inspect || rules?.[place]));
    for (const el of tracked)
      if (!el.isConnected || !needed || !el.matches(posts)) {
        observerView.unobserve(el);
        tracked.delete(el);
        cache.delete(el);
        inView.delete(el);
      }
    if (needed)
      for (const el of document.querySelectorAll<HTMLElement>(posts)) {
        if (!tracked.has(el)) {
          tracked.add(el);
          if (record) observerView.observe(el);
        }
      }
  }

  let route = location.pathname;
  let measured: Element | null = null;
  // 跟随导航的原生尺寸变化。回看按钮本身不参与测量，避免布局反馈。
  function syncIcon() {
    if (!measured) return;
    const iconSize = measured.getBoundingClientRect().width;
    const rowHeight = measured.closest("a")?.getBoundingClientRect().height;
    if (!rowHeight || iconSize < 16 || iconSize > 40 || rowHeight < iconSize || rowHeight > 72) return;
    const size = Math.round(iconSize),
      h = Math.round(rowHeight);
    svg.style.width = svg.style.height = size + "px";
    link.style.height = link.style.minWidth = h + "px";
    link.style.padding = (h - size) / 2 + "px";
  }
  const nativeSize = new ResizeObserver(syncIcon);
  function followIcon(reference: Element | null) {
    if (measured === reference) return;
    nativeSize.disconnect();
    measured = reference;
    if (!reference) {
      svg.style.width = svg.style.height = "28px";
      return;
    }
    nativeSize.observe(reference);
    const row = reference.closest("a");
    if (row) nativeSize.observe(row);
    syncIcon();
  }
  function mountNavigation() {
    const home = document.querySelector(
      'header nav a[href="/home"],[data-rail-overflow] nav a[href="/home"],nav[role="navigation"] a[href="/home"]',
    );
    const nav = home?.closest("nav");
    if (record && nav && nav.getClientRects().length) {
      if (link.hasAttribute("data-air-fab")) {
        link.removeAttribute("data-air-fab");
        link.style.cssText = navigationStyle;
      }
      followIcon(home?.querySelector("svg") ?? nav.querySelector('a[href="/explore"] svg'));
      if (!nav.contains(link)) nav.append(link);
      if (label.hidden !== nav.clientWidth < 158) label.hidden = nav.clientWidth < 158;
    } else if (record && route === "/home" && document.body && !document.getElementById("x-rewind")) {
      if (!link.hasAttribute("data-air-fab")) {
        followIcon(null);
        link.dataset.airFab = "";
        link.style.cssText =
          navigationStyle +
          ";position:fixed;z-index:2147482999;box-shadow:0 2px 16px #0002;background:Canvas;color:CanvasText;border:1px solid #8884;border-radius:16px;";
      }
      if (!label.hidden) label.hidden = true;
      if (link.parentElement !== document.body) document.body.append(link);
      placeFallback(link);
    } else {
      followIcon(null);
      link.remove();
    }
  }
  function scan() {
    frame = 0;
    if (signal.aborted || document.hidden) return;
    if (!chrome.runtime?.id) return;
    if (route !== location.pathname) {
      active.clear();
      dirty = true;
      drawer?.close(false);
      route = location.pathname;
      cache = new WeakMap();
    }
    mountNavigation();
    const needsProfile = local.profileNeeded(route);
    if (profileNeeded !== needsProfile) {
      profileNeeded = needsProfile;
      dirty = true;
    }
    if (dirty) {
      dirty = false;
      observe();
    }

    function get(el: HTMLElement) {
      if (
        el.parentElement?.closest(posts) ||
        el.closest('aside,[role="dialog"],[data-testid="sidebarColumn"]')
      )
        return null;
      if (!cache.has(el)) cache.set(el, extract(el));
      return cache.get(el)!;
    }
    local.update(tracked, get);
    if (!record || route !== "/home") return;
    const visible = new Set<string>();
    for (const post of inView) {
      if (!local.visible(post)) continue;
      if (
        post.parentElement?.closest(posts) ||
        post.closest('aside,[role="dialog"],[data-testid="sidebarColumn"]')
      )
        continue;
      const r = post.getBoundingClientRect();
      const height = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
      if (
        r.width <= 0 ||
        r.left >= innerWidth ||
        r.right <= 0 ||
        height <= 0 ||
        height < Math.min(r.height * 0.5, innerHeight * 0.4) ||
        !post.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      const item = get(post);
      if (!item || visible.has(item.id)) continue;
      visible.add(item.id);
      const previous = active.get(item.id),
        data = JSON.stringify(item);
      if (previous === data) continue;
      active.set(item.id, data);
      void send({ type: "air.x.seen", item, update: previous !== undefined }).then((ok) => {
        if (!ok && active.get(item.id) === data) active.delete(item.id);
      });
    }
    for (const id of active.keys()) if (!visible.has(id)) active.delete(id);
  }
  function queue() {
    if (!frame && !signal.aborted && !document.hidden) frame = requestAnimationFrame(scan);
  }
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      const element = change.target instanceof Element ? change.target : change.target.parentElement;
      if (change.attributeName === "aria-label" && !element?.matches("button,[role=button]")) continue;
      const item = element?.closest<HTMLElement>(posts);
      if (item) cache.delete(item);
      // A rerender can replace a whole card in one change, or hide a list via its parent.
      if (!item && change.type === "attributes" && change.attributeName !== "aria-label")
        cache = new WeakMap();
    }
    dirty = true;
    queue();
  });
  observer.observe(document, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "data-href",
      "href",
      "hidden",
      "aria-hidden",
      "aria-label",
      "data-fs-hidden-tweet",
      "data-fs-custom-fold",
      "data-following",
      "data-followers",
      "data-following-count",
      "data-joined",
      "data-verified",
      "data-bio",
      "datetime",
      "data-parent-id",
      "data-reply-to",
      "data-is-reply",
      "data-key",
      "data-profile-handle",
      "data-testid",
      "data-promoted",
      "data-ad-id",
      "src",
      "poster",
    ],
  });
  document.addEventListener("scrollend", queue, { capture: true, passive: true, signal });
  document.addEventListener("visibilitychange", queue, { signal });
  window.addEventListener("resize", queue, { signal });
  window.addEventListener("popstate", queue, { signal });
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener(
    "currententrychange",
    queue,
    {
      signal,
    },
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      observerView.disconnect();
      nativeSize.disconnect();
      cancelAnimationFrame(frame);
      link.remove();
    },
    { once: true },
  );
  mountNavigation();
  queue();
  return local;
}

export function timelineTools(signal: AbortSignal) {
  if (chrome.extension.inIncognitoContext) return;
  allowSampling(signal, extract);
  const active = new Map<string, string>();
  const configKey = key("x");
  let current: AbortController | undefined;
  let local: ReturnType<typeof watch> | undefined;
  let rev = 0,
    prior = "";
  async function sync() {
    const token = ++rev;
    const data = await chrome.storage.local.get([configKey, ruleKey, followKey]);
    if (token !== rev || signal.aborted) return;
    const x = parseSite("x", data[configKey]);
    const record = x.enabled && x.record;
    let rules: Rules | undefined;
    if (x.enabled && x.filter) {
      try {
        rules = parseRules(data[ruleKey]);
      } catch {
        console.warn("Air 未应用无效的本地过滤规则");
      }
    }
    const next = JSON.stringify({ enabled: x.enabled, inspect: x.inspect, record, rules });
    if (next === prior) return;
    prior = next;
    current?.abort();
    if (!record) active.clear();
    local = undefined;
    if (x.enabled) {
      current = new AbortController();
      local = watch(current.signal, record, active, data[followKey], x.inspect, rules);
    }
  }
  const refresh = () =>
    void sync().catch(() => {
      current?.abort();
      prior = "";
    });
  const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (changes[configKey] || changes[ruleKey]) refresh();
    if (changes[followKey]) local?.followed(changes[followKey].newValue);
  };
  chrome.storage.local.onChanged.addListener(changed);
  signal.addEventListener(
    "abort",
    () => {
      current?.abort();
      if (chrome.runtime?.id) chrome.storage.local.onChanged.removeListener(changed);
    },
    { once: true },
  );
  refresh();
}
