// [INPUT] FeedSieve 的分批采样流程、当前回复页已呈现的公开帖子
// [OUTPUT] 逐轮样本数量、本机结论、可核实的账号统计或停止原因
// [ROLE] 改编自 FeedSieve 0.24.0 ai-check-runner.ts 的采样环节，仅在后台分配的临时页运行
// Copyright (c) 2026 FeedSieve contributors · MIT · LICENSES/FeedSieve-MIT.txt
import { ReplyCollector, type Observation } from "./collector";
import { describe } from "./insights";
import { readProfile, posts, quoteFrame, replySample, type ContextPost } from "./profile";
import type { Tweet } from "./model";

const MAX_SCROLL_STEPS = 20;
function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
export function publicReplies(owner: string, extract: (el: HTMLElement, staged?: Element) => Tweet | null) {
  const samples: Observation[] = [];
  let previous: ContextPost | undefined;
  for (const post of document.querySelectorAll<HTMLElement>(posts)) {
    if (
      post.parentElement?.closest(posts) ||
      post.closest(quoteFrame + ',aside,[role=dialog],[data-testid="sidebarColumn"]')
    )
      continue;
    // 只在用户点选的临时公开回复页中处理 X 的流式首屏。不能放宽首页回看、
    // 单条隐藏、折叠、广告及引用的排除。载入后同一批内容仍会按帖子编号去重。
    const item = post.closest("ul > li[data-index][data-key]");
    const shell = item?.closest('div[id^="S:"][hidden]');
    const staged =
      item &&
      shell &&
      !shell.parentElement?.closest("[hidden]") &&
      [...item.querySelectorAll(posts)].filter(
        (n) => !n.parentElement?.closest(posts) && !n.closest(quoteFrame),
      ).length === 2
        ? shell
        : undefined;
    const t = extract(post, staged);
    if (!t) {
      previous = undefined;
      continue;
    }
    const row = { post, t };
    if (t.handle.toLowerCase() === owner) {
      const entry = replySample(row, previous);
      if (entry) samples.push(entry);
    }
    previous = row;
  }
  return samples;
}
async function collect(
  handle: string,
  signal: AbortSignal,
  send: (data: unknown) => void,
  extract: (el: HTMLElement, staged?: Element) => Tweet | null,
) {
  const collector = new ReplyCollector(handle);
  const alive = () =>
    !signal.aborted && location.pathname.toLowerCase().replace(/\/$/, "") === "/" + handle + "/with_replies";
  const observe = () => {
    collector.observe(publicReplies(handle, extract));
    send({ type: "progress", count: collector.size, targets: collector.authorCount() });
  };
  // 预渲染的公开回复可能在首帧后被虚拟列表替换。趁节点仍存在时取样。
  const firstRows = new MutationObserver(() => {
    if (alive() && !collector.enough && document.querySelector(posts)) {
      collector.observe(publicReplies(handle, extract));
      if (collector.enough) firstRows.disconnect();
    }
  });
  firstRows.observe(document, { childList: true, subtree: true });
  try {
    observe();
    for (let i = 0; i < 12 && alive() && !collector.enough && !document.querySelector(posts); i++)
      await sleep(500, signal);
    if (!alive()) return;
    await sleep(500, signal);
  } finally {
    firstRows.disconnect();
  }
  if (!alive()) return;
  const profile = readProfile(location.pathname)?.facts;
  observe();
  let stale = 0,
    lastSize = collector.size;
  for (
    let step = 0;
    step < MAX_SCROLL_STEPS && !collector.full && !collector.enough && stale < 4 && alive();
    step++
  ) {
    if (!document.querySelector(posts) && !profile) break;
    // 隐藏标签页会暂停平滑滚动，按原版每次 85% 视口的步长即时滚动。
    window.scrollBy({ top: window.innerHeight * 0.85, behavior: "instant" });
    await sleep(1100, signal);
    if (!alive()) return;
    observe();
    stale = collector.size > lastSize ? 0 : stale + 1;
    lastSize = collector.size;
  }
  if (!alive()) return;
  const facts = profile ?? readProfile(location.pathname)?.facts;
  if (!collector.size && !facts && !document.querySelector(posts))
    return send({ type: "failed", why: "empty" });
  const { followers, following, followed, joined, verified } = facts ?? {};
  send({
    type: "done",
    summary: describe(collector),
    facts: { handle, followers, following, followed, joined, verified },
  });
}
export function allowSampling(
  signal: AbortSignal,
  extract: (el: HTMLElement, staged?: Element) => Tweet | null,
) {
  if (!/^\/\w{1,15}\/with_replies\/?$/i.test(location.pathname) || window !== top) return;
  const port = chrome.runtime.connect({ name: "air.x.sampler" });
  const local = new AbortController();
  const stop = () => {
    local.abort();
    signal.removeEventListener("abort", stop);
    port.disconnect();
  };
  port.onDisconnect.addListener(() => {
    local.abort();
    signal.removeEventListener("abort", stop);
  });
  signal.addEventListener("abort", stop, { once: true });
  let started = false;
  port.onMessage.addListener((request) => {
    if (started || request?.type !== "sample" || typeof request.user !== "string") return;
    started = true;
    const send = (data: unknown) => {
      if (!local.signal.aborted) port.postMessage(data);
    };
    const taken = () => {
      if (!document.hidden) {
        send({ type: "failed", why: "taken" });
        stop();
      }
    };
    document.addEventListener("visibilitychange", taken, { signal: local.signal });
    window.addEventListener("pagehide", stop, { signal: local.signal, once: true });
    void collect(request.user, local.signal, send, extract).catch(() =>
      send({ type: "failed", why: "unavailable" }),
    );
  });
}
