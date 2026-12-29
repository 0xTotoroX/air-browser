// [INPUT] 本地规则、上文及回复、跨作者模板、保护名单与账号分析
// [OUTPUT] 分别控制分析入口和三种过滤方式，先于回看处理可见性
// [ROLE] 在记录浏览历史前决定推文是否可见，退出页面时清除全部临时标记
import type { Tweet } from "./model";
import { cleanStatusLink, compileRules, disposition, scope, type Reason, type Rules } from "./rules";

import { recentTexts } from "./language";
import { review } from "./review";
import { isReply, profileOf, threadContext, type ContextPost } from "./profile";
import { replyFinding, prepareParent, ReplyTemplates, type ReplyFinding } from "./reply-content";
type Fold = {
  id: string;
  reason: Reason;
  basis?: ReplyFinding;
  bar: HTMLElement;
  label: HTMLButtonElement;
  toggle: HTMLButtonElement;
};
const mark = "data-air-x-folded";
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
export function folds(
  signal: AbortSignal,
  rules: Rules | undefined,
  queue: () => void,
  following: unknown,
  inspect: boolean,
) {
  const match = rules && compileRules(rules);
  const info = review(signal, rules, queue);
  info.followed(following);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("[" + mark + "]{display:none!important}");
  document.adoptedStyleSheets.push(sheet);
  let path = "",
    all = false;
  const opened = new Set<string>();
  const counted = new Set<string>();
  let seen = recentTexts();
  const templates = new ReplyTemplates();
  let context = threadContext();
  const strict = rules?.ai && rules.strictAI && rules.mode !== "manual";
  const single = new WeakMap<Tweet, { parent?: string; delay?: number; result?: ReplyFinding }>();

  function checkReply(
    { t, parentText, replyDelayMs }: ContextPost,
    parents: Map<string, ReturnType<typeof prepareParent>>,
  ) {
    if (templates.matches(t.id))
      return { reason: "跨账号模板", basis: "和本页另一位作者的回复使用了高度相似的文案" } as const;
    const prior = single.get(t);
    if (prior && prior.parent === parentText && prior.delay === replyDelayMs) return prior.result;
    let parent;
    if (parentText) {
      parent = parents.get(parentText);
      if (!parent) {
        parent = prepareParent(parentText);
        parents.set(parentText, parent);
      }
    }
    const result = replyFinding(t.text, parent, replyDelayMs);
    single.set(t, { parent: parentText, delay: replyDelayMs, result });
    return result;
  }
  const bars = new Map<HTMLElement, Fold>();

  function remove(post: HTMLElement) {
    bars.get(post)?.bar.remove();
    bars.delete(post);
    post.removeAttribute(mark);
  }
  function reset() {
    for (const post of bars.keys()) remove(post);
    opened.clear();
    counted.clear();
    seen = recentTexts();
    templates.clear();
    context = threadContext();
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
  function create(post: HTMLElement, id: string, reason: Reason, user: string) {
    const bar = document.createElement("div");
    bar.setAttribute("data-air-x-hint", "");
    const root = bar.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      ":host{display:block;color:inherit}div{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 16px;font:14px/1.5 system-ui,sans-serif}button{font:inherit;cursor:pointer;border:none;color:inherit;background:none;border-radius:12px;padding:5px 8px}button:hover{background:#8882}button:last-child{opacity:.8}button:disabled{cursor:default}";
    const label = document.createElement("button"),
      toggle = document.createElement("button"),
      group = document.createElement("div");
    const detail = document.createElement("button");
    detail.type = "button";
    detail.textContent = reason === "指定账号" ? "取消屏蔽" : "查看原因";
    if (reason !== "指定账号") detail.setAttribute("aria-label", "查看原因 · " + reason);
    detail.onclick = async (e) => {
      if (!e.isTrusted || signal.aborted || !bar.isConnected) return;
      if (reason !== "指定账号") {
        info.open(user, detail, reason, false, fold.basis);
        return;
      }
      if (!(await info.edit(user, false).catch(() => false))) detail.textContent = "取消失败，重试";
    };
    group.append(label, detail, toggle);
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
    const fold: Fold = { bar, id, reason, label, toggle };
    bars.set(post, fold);
    return fold;
  }
  if (rules?.clean) document.addEventListener("copy", copyLink, { signal });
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
    followed: info.followed,
    profileNeeded(path: string) {
      const user = profileOf(path);
      return !!user && info.wantsProfile(user);
    },
    update(posts: Iterable<HTMLElement>, get: (el: HTMLElement) => Tweet | null) {
      const route = location.pathname + location.search;
      if (route !== path) {
        reset();
        path = route;
      }
      const section = scope(location.pathname);
      const next = new Set<HTMLElement>(),
        controls = new Set<HTMLElement>(),
        hits: Partial<Record<Reason, number>> = {};
      const rows: ContextPost[] = [];
      if ((section && (inspect || rules?.[section])) || this.profileNeeded(location.pathname))
        for (const post of posts) {
          const t = get(post);
          if (t) rows.push({ post, t });
        }
      info.prepare(rows, section);
      if (section) {
        const focalId =
          section === "replies" ? location.pathname.split("/").filter(Boolean).at(-1) : undefined;
        const candidates = new Set<ContextPost>();
        const parents = new Map<string, ReturnType<typeof prepareParent>>();
        if (strict && rules?.[section]) {
          context(rows, focalId);
          templates.prune(info.protect);
        }
        // 先收集整批，再处理显示。第二个作者出现时，第一条相同模板也能得到提示。
        for (const row of rows) {
          const { t } = row;
          row.reply = !!rules?.[section] && focalId !== t.id && isReply(row, section === "replies");
          if (!strict || !rules?.[section]) continue;
          if (!row.reply || info.protect(t.handle.toLowerCase()) || t.quote || t.image || t.video) {
            templates.forget(t.id);
            continue;
          }
          candidates.add(row);
          templates.add(t);
        }
        for (const row of rows) {
          const { post, t } = row;
          const focal = focalId === t.id;
          const reply = row.reply;
          if (!rules || !rules[section] || !match || focal || (section === "replies" && !reply)) {
            if (inspect) {
              controls.add(post);
              info.decorate(row, "");
            }
            continue;
          }
          const user = t.handle.toLowerCase(),
            facts = info.account(user);
          const score = rules.ai ? info.details(user) : undefined;
          const finding =
            candidates.has(row) && score?.verdict !== "suspect_ai" ? checkReply(row, parents) : undefined;
          const reason = match(t, {
            facts,
            reply,
            finding: finding ?? null,
            suspect: score?.verdict === "suspect_ai",
            duplicate:
              rules.repeats && rules.mode !== "manual" && !info.protect(user) && seen(t.id, t.text, !!reply),
          });
          const basis = reason === finding?.reason ? finding : undefined;
          const fold = reason && disposition(rules, reason, score?.strong) === "fold";
          if ((inspect || reason) && (!fold || opened.has(t.id) || all)) {
            controls.add(post);
            const label = reason === "疑似 AI 回复" ? "疑似 AI · " + score?.score : (reason ?? "");
            info.decorate(row, fold ? "" : label, basis);
          }
          if (!reason) continue;
          if (fold) {
            next.add(post);
            let f = bars.get(post);
            if (f && (f.id !== t.id || f.reason !== reason)) {
              remove(post);
              f = undefined;
            }
            f ??= create(post, t.id, reason, user);
            f.basis = basis;
            if (post.previousSibling !== f.bar) post.before(f.bar);
            repaint(post, f);
          }
          if (!counted.has(t.id)) {
            hits[reason] = (hits[reason] ?? 0) + 1;
            counted.add(t.id);
            if (counted.size > 10000) counted.delete(counted.values().next().value!);
          }
        }
      }
      info.prune(controls);
      for (const post of bars.keys()) if (!next.has(post)) remove(post);
      if (Object.keys(hits).length)
        void chrome.runtime.sendMessage({ type: "air.x.hits", hits }).catch(() => {});
    },
    visible(post: HTMLElement) {
      return !post.hasAttribute(mark);
    },
  };
}
