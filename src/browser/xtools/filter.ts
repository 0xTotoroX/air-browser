// [INPUT] 已启用的本地规则、当前页面的顶层推文与可见的关注标志
// [OUTPUT] 可逐条或整页撤回的折叠提示和匿名分类计数
// [ROLE] 在记录浏览历史前决定推文是否可见，退出页面时清除全部临时标记
import type { Tweet } from "./model";
import { cleanStatusLink, compileRules, normalized, scope, type Reason, type Rules } from "./rules";

type Fold = {
  id: string;
  reason: Reason;
  bar: HTMLElement;
  label: HTMLButtonElement;
  toggle: HTMLButtonElement;
};
const mark = "data-air-x-folded";
function followed(post: HTMLElement) {
  if (post.dataset.following === "true") return true;
  return [
    ...post.querySelectorAll(
      '[data-following=true],[data-testid$="-unfollow"],button[aria-label="已关注"],button[aria-label="Following"]',
    ),
  ].some((el) => !el.closest('div[role="link"],[data-slot="embedded-tweet-frame"],[data-testid="quoteTweet"]'));
}
function copyLink(event: ClipboardEvent) {
  if (
    !event.isTrusted ||
    event.defaultPrevented ||
    !event.clipboardData ||
    (event.target as Element)?.closest?.("input,textarea,[contenteditable],[role=textbox]")
  )
    return;
  const value = getSelection()?.toString().trim();
  if (!value || /\s/.test(value)) return;
  const clean = cleanStatusLink(value);
  if (clean !== value) {
    event.clipboardData.setData("text/plain", clean);
    event.preventDefault();
  }
}
export function folds(signal: AbortSignal, rules: Rules, queue: () => void) {
  const match = compileRules(rules);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("[" + mark + "]{display:none!important}");
  document.adoptedStyleSheets.push(sheet);
  let path = "",
    all = false;
  const opened = new Set<string>();
  const counted = new Set<string>();
  const seen = new Map<string, string>();
  const bars = new Map<HTMLElement, Fold>();
  const duplicate = new Set<string>();

  function remove(post: HTMLElement) {
    bars.get(post)?.bar.remove();
    bars.delete(post);
    post.removeAttribute(mark);
  }
  function reset() {
    for (const post of bars.keys()) remove(post);
    opened.clear();
    counted.clear();
    seen.clear();
    duplicate.clear();
    all = false;
  }
  function repaint(post: HTMLElement, f: Fold) {
    const hidden = !all && !opened.has(f.id);
    if (hidden !== post.hasAttribute(mark)) post.toggleAttribute(mark, hidden);
    const note = (hidden ? "已折叠 · " : "已展开 · ") + f.reason + (hidden ? "　查看" : all ? "" : "　收起");
    if (f.label.textContent !== note) f.label.textContent = note;
    f.label.setAttribute("aria-expanded", String(!hidden));
    f.label.disabled = all;
    const action = all ? "恢复过滤" : "本页显示全部";
    if (f.toggle.textContent !== action) f.toggle.textContent = action;
  }
  function create(post: HTMLElement, id: string, reason: Reason) {
    const bar = document.createElement("div");
    bar.setAttribute("data-air-x-hint", "");
    const root = bar.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      ":host{display:block;color:inherit}div{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 16px;font:14px/1.5 system-ui,sans-serif}button{font:inherit;cursor:pointer;border:none;color:inherit;background:none;border-radius:12px;padding:5px 8px}button:hover{background:#8882}button:last-child{opacity:.8}button:disabled{cursor:default}";
    const label = document.createElement("button"),
      toggle = document.createElement("button"),
      group = document.createElement("div");
    group.append(label, toggle);
    root.append(style, group);
    label.onclick = (e) => {
      if (!e.isTrusted || all) return;
      if (opened.has(id)) opened.delete(id);
      else opened.add(id);
      queue();
    };
    toggle.onclick = (e) => {
      if (e.isTrusted) {
        all = !all;
        queue();
      }
    };
    const fold = { bar, id, reason, label, toggle };
    bars.set(post, fold);
    return fold;
  }
  if (rules.clean) document.addEventListener("copy", copyLink, { signal });
  signal.addEventListener(
    "abort",
    () => {
      reset();
      const i = document.adoptedStyleSheets.indexOf(sheet);
      if (i >= 0) document.adoptedStyleSheets.splice(i, 1);
    },
    { once: true },
  );
  return {
    update(posts: Iterable<HTMLElement>, get: (el: HTMLElement) => Tweet | null) {
      const route = location.pathname + location.search;
      if (route !== path) {
        reset();
        path = route;
      }
      const section = scope(location.pathname);
      const next = new Set<HTMLElement>(),
        hits: Partial<Record<Reason, number>> = {};
      if (section && rules[section]) {
        for (const post of posts) {
          const t = get(post);
          if (!t || (section === "replies" && location.pathname.split("/").filter(Boolean).at(-1) === t.id))
            continue;
          const body = rules.repeats ? normalized(t.text).slice(0, 1200) : "";
          if (body.length >= 18) {
            const first = seen.get(body);
            if (first && first !== t.id) duplicate.add(t.id);
            if (!first) seen.set(body, t.id);
            if (seen.size > 300) seen.delete(seen.keys().next().value!);
            if (duplicate.size > 600) duplicate.delete(duplicate.keys().next().value!);
          }
          const reason = match(t, {
            followed: followed(post),
            reply: section === "replies",
            duplicate: duplicate.has(t.id),
          });
          if (!reason) continue;
          next.add(post);
          let f = bars.get(post);
          if (f && (f.id !== t.id || f.reason !== reason)) {
            remove(post);
            f = undefined;
          }
          f ??= create(post, t.id, reason);
          if (post.previousSibling !== f.bar) post.before(f.bar);
          repaint(post, f);
          if (!counted.has(t.id)) {
            hits[reason] = (hits[reason] ?? 0) + 1;
            counted.add(t.id);
            if (counted.size > 2000) counted.delete(counted.keys().next().value!);
          }
        }
      }
      for (const post of bars.keys()) if (!next.has(post)) remove(post);
      if (Object.keys(hits).length)
        void chrome.runtime.sendMessage({ type: "air.x.hits", hits }).catch(() => {});
    },
    visible(post: HTMLElement) {
      return !post.hasAttribute(mark);
    },
  };
}
