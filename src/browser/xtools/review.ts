// [INPUT] 本页公开帖、用户关系、单条回复依据、主动采样操作与临时回复页返回的统计
// [OUTPUT] 按作者合并的资料、关注保护、回复归属、会话评分与分析入口
// [ROLE] 控制取样生命周期；未开启过滤时只按需分析，不自动读写会话判断
import { type Facts, matchAccount } from "./account";
import { Evidence, type Insight } from "./insights";
import {
  readProfile,
  confirmedFollows,
  replySample,
  tweetFacts,
  userCards,
  selfHandle,
  profileOf,
  inspectable,
  postClock,
  type ContextPost,
} from "./profile";
import type { ReplyFinding } from "./reply-content";
import { handles } from "./protection";
import { reportPanel, trigger, type ReportProgress } from "./report";
import { scope, type Rules } from "./rules";

export function review(signal: AbortSignal, rules: Rules | undefined, queue: () => void) {
  const evidence = new Evidence(),
    facts = new Map<string, Facts>(),
    rated = new Map<string, { summary: Insight; at: number }>();
  const triggers = new Map<
    HTMLElement,
    ReturnType<typeof trigger> & { handle: string; id: string; flag: string; basis?: ReplyFinding }
  >();
  const allowed = new Set(rules?.allowed),
    blocked = new Set(rules?.blocked);
  const pending = new Set<string>();
  const checked = new Set<string>();
  const auto = !!rules?.ai && rules.mode !== "manual";
  let saved = new Set<string>(),
    self: string | undefined,
    route = "",
    requested = "",
    profileButton: ReturnType<typeof trigger> | undefined;
  let serial = 0,
    profileUser = "",
    explanation = "";
  let template: ReplyFinding | undefined;
  const causes: Record<string, string> = {
    关键词: "匹配个人关键词",
    正则表达式: "正文匹配高级规则",
    疑似引流: "引流词与招揽信息相符",
    疑似虚假赠送: "出现赠送话术和领取或转账引导",
    重复灌水: "与近期内容重复或高度相似",
    疑似批量回复: "用户名和短回复同时符合批量回复特征",
  };
  function protect(user: string) {
    const f = facts.get(user);
    if (user === self || f?.self) return "自己的账号";
    if (allowed.has(user)) return "始终显示";
    if (rules?.protect && (saved.has(user) || f?.followed)) return "已关注";
    return "";
  }
  function details(user: string, partial = false) {
    const current = evidence.report(user, partial);
    if (current && current.verdict !== "few") return current;
    const r = rated.get(user);
    if (!r || Date.now() - r.at >= 6 * 3600_000) return current;
    return current && r.summary.verdict === "few" && current.count >= r.summary.count ? current : r.summary;
  }
  function account(user: string) {
    const row = facts.get(user) ?? { handle: user };
    return { ...row, followed: !!row.followed || saved.has(user), self: user === self || row.self };
  }
  function lookup(handle: string) {
    const row = account(handle);
    const hit = rules?.accounts ? matchAccount(row, rules.conditions) : undefined;
    const matches = hit ? ["符合账号条件 " + (hit.index + 1) + " · " + hit.details.join("、")] : [];
    if (explanation) matches.unshift(explanation);
    return {
      facts: row,
      progress: status,
      analysis: details(handle, true),
      template,
      enabled: !!rules,
      blocked: blocked.has(handle),
      protectedBy: protect(handle),
      matches,
    };
  }
  function edit(handle: string, block: boolean) {
    if (!rules || (block && protect(handle)) || signal.aborted) return Promise.resolve(false);
    return chrome.runtime.sendMessage({ type: "air.x.block", handle, block }) as Promise<boolean>;
  }
  let job: chrome.runtime.Port | undefined,
    launch = 0;
  let status: ReportProgress | undefined;
  function stop() {
    clearTimeout(launch);
    launch = 0;
    const previous = job;
    job = undefined;
    status = undefined;
    previous?.disconnect();
  }
  function update(next?: ReportProgress) {
    status = next;
    panel.refresh();
  }
  function request(user: string, force = false) {
    if (signal.aborted || panel.current() !== user) return;
    stop();
    const previous = details(user, true);
    if (!force && previous && previous.verdict !== "few") return update();
    update({ state: "reading", count: previous?.count ?? 0 });
    const port = (job = chrome.runtime.connect({ name: "air.x.request" }));
    function fail(why: string) {
      if (job !== port) return;
      stop();
      update({ state: "failed", why });
    }
    port.onDisconnect.addListener(() => fail("unavailable"));
    port.onMessage.addListener((msg) => {
      if (job !== port || signal.aborted || panel.current() !== user) return;
      if (msg.type === "progress") {
        update({ state: "reading", count: msg.count });
        return;
      }
      if (msg.type !== "done") return fail(msg.why || "unavailable");
      const summary = msg.summary as Insight;
      if (msg.facts?.handle === user) merge(msg.facts);
      const before = details(user, true);
      if (
        !before ||
        summary.verdict !== "few" ||
        (before.verdict === "few" && summary.count >= before.count)
      ) {
        rated.set(user, { summary, at: Date.now() });
        checked.add(user);
        if (auto && !protect(user) && summary.verdict !== "few")
          void chrome.runtime
            .sendMessage({ type: "air.x.ratings", update: [[user, summary]] })
            .catch(() => {});
      }
      stop();
      update(summary.verdict === "few" ? { state: "short", count: summary.count } : undefined);
      queue();
    });
    port.postMessage({ user });
  }
  const panel = reportPanel(signal, lookup, edit, queue, stop, (user) => request(user, true));
  function open(user: string, source?: HTMLElement, flag = "", collect = true, basis?: ReplyFinding) {
    stop();
    explanation = causes[flag] ?? "";
    template = basis;
    requested = user;
    const known = details(user, true);
    if (collect && (!known || known.verdict === "few"))
      status = { state: "reading", count: known?.count ?? 0 };
    panel.open(user, source);
    // 先让本页完整扫描一次。已有可用结论时不打开新标签。
    if (collect) launch = window.setTimeout(() => request(user), 140);
  }
  function message(
    msg: { type: string },
    sender: chrome.runtime.MessageSender,
    reply: (value: boolean) => void,
  ) {
    if (msg?.type !== "air.x.inspect" || sender.id !== chrome.runtime.id) return;
    const user = inspectable(location.pathname);
    if (!user || document.hidden || signal.aborted) {
      reply(false);
      return;
    }
    open(user);
    reply(true);
  }
  chrome.runtime.onMessage.addListener(message);
  function merge(f: Facts) {
    const handle = f.handle.toLowerCase();
    if (f.followed && rules?.remember && rules.protect && !saved.has(handle)) pending.add(handle);
    facts.set(handle, { ...facts.get(handle), ...f, handle });
    if (facts.size > 600) facts.delete(facts.keys().next().value!);
  }
  async function refresh() {
    const token = ++serial;
    const entries =
      auto && (scope(location.pathname) || profileOf(location.pathname))
        ? await chrome.runtime.sendMessage({ type: "air.x.ratings" }).catch(() => null)
        : null;
    if (token !== serial || signal.aborted || !Array.isArray(entries)) return;
    for (const entry of entries) {
      if ((rated.get(entry.handle)?.at ?? 0) < entry.at) rated.set(entry.handle, entry);
    }
    queue();
  }
  function sync() {
    if (!document.hidden) void refresh();
  }
  if (auto) {
    document.addEventListener("visibilitychange", sync, { signal });
    sync();
  }
  function clearTriggers() {
    for (const { node } of triggers.values()) node.remove();
    triggers.clear();
    profileButton?.node.remove();
    profileButton = undefined;
    profileUser = "";
  }
  signal.addEventListener(
    "abort",
    () => {
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(message);
      clearTriggers();
      evidence.clear();
      facts.clear();
      rated.clear();
    },
    { once: true },
  );
  const parsed = new WeakMap<HTMLElement, { source: ContextPost["t"]; row: Facts }>();
  function prepare(rows: ContextPost[], section: ReturnType<typeof scope>) {
    const path = location.pathname + location.search;
    const profile = readProfile(location.pathname);
    const user = profileOf(location.pathname);
    if (route !== path) {
      if (route) {
        panel.hide();
        requested = "";
        clearTriggers();
        if (!auto) evidence.clear();
      }
      route = path;
    }
    if (!user && !section) {
      return;
    }
    self = selfHandle();
    if (!panel.current()) requested = "";
    if (profile) {
      const name = profile.facts.handle;
      merge(profile.facts);
      if (profileUser !== name || !profileButton) {
        profileButton?.node.remove();
        profileUser = name;
        profileButton = trigger(name, (b) => open(name, b), true);
      }
      if (profileButton.node.parentElement !== profile.header) profile.header.append(profileButton.node);
    } else if (profileButton) {
      profileButton.node.remove();
      profileButton = undefined;
      profileUser = "";
    }
    if (rules && (user || (section && rules[section]))) {
      for (const f of userCards()) merge(f);
      if (rules.protect) for (const handle of confirmedFollows()) merge({ handle, followed: true });
    }
    const rootId = section === "replies" ? location.pathname.split("/").filter(Boolean).at(-1) : undefined;
    const root = rootId ? rows.find((row) => row.t.id === rootId)?.t : undefined;
    const publish = new Map<string, Insight>();
    let previous: ContextPost | undefined;
    const authors = new Set<string>();
    for (const row of rows) {
      const { post, t } = row;
      const handle = t.handle.toLowerCase();
      let item = parsed.get(post);
      if (item?.source !== t) {
        item = { source: t, row: tweetFacts(post, t) };
        parsed.set(post, item);
      }
      merge(item.row);
      if (
        t.id !== rootId &&
        ((auto && !protect(handle) && ((section && rules?.[section]) || handle === user)) ||
          requested === handle)
      ) {
        const sample = replySample(row, previous, root);
        if (sample) {
          row.reply = true;
          row.parentId = sample.parent;
          row.replyDelayMs = sample.replyDelayMs;
          evidence.observe(handle, sample);
          authors.add(handle);
        }
      }
      previous = row;
    }
    if (auto)
      for (const author of authors) {
        if (protect(author)) continue;
        const summary = evidence.report(author);
        if (!summary || summary.verdict === "few" || rated.get(author)?.summary === summary) continue;
        rated.set(author, { summary, at: Date.now() });
        publish.set(author, summary);
      }
    if (publish.size)
      void chrome.runtime.sendMessage({ type: "air.x.ratings", update: [...publish] }).catch(() => {});
    if (pending.size) {
      const list = [...pending].slice(0, 300);
      for (const name of list) {
        saved.add(name);
        pending.delete(name);
      }
      void chrome.runtime
        .sendMessage({ type: "air.x.follow", handles: list })
        .then((ok) => {
          if (!ok) console.warn("Air 未能记住关注关系");
        })
        .catch(() => {});
    }
    while (rated.size > 160) {
      const oldest = rated.keys().next().value!;
      rated.delete(oldest);
      checked.delete(oldest);
    }
    panel.refresh();
  }
  function decorate(row: ContextPost, flag: string, basis?: ReplyFinding) {
    const { post, t } = row;
    let existing = triggers.get(post);
    const handle = t.handle.toLowerCase();
    if (existing && (existing.id !== t.id || existing.handle !== handle)) {
      existing.node.remove();
      triggers.delete(post);
      existing = undefined;
    }
    const time = postClock(post);
    if (!time) return;
    const anchor = time.closest("a,button") ?? time;
    if (!post.contains(anchor) || anchor === post) return;
    if (!existing) {
      existing = {
        ...trigger(handle, (b) => open(handle, b, existing?.flag, true, existing?.basis)),
        flag,
        id: t.id,
        handle,
      };
      triggers.set(post, existing);
    }
    if (!flag && checked.has(handle) && !protect(handle)) {
      const summary = details(handle);
      if (summary?.score !== undefined) flag = "AI 嫌疑 " + summary.score;
    }
    existing.flag = flag;
    existing.basis = basis;
    existing.update(flag);
    if (existing.node.previousSibling !== anchor) anchor.after(existing.node);
  }
  function prune(keep: Set<HTMLElement>) {
    for (const [post, t] of triggers)
      if (!keep.has(post)) {
        t.node.remove();
        triggers.delete(post);
      }
  }
  return {
    prepare,
    decorate,
    prune,
    account,
    details,
    edit,
    open,
    protect,
    wantsProfile: (user: string) => auto || (requested === user && !!panel.current()),
    followed: (value: unknown) => {
      saved = new Set(handles(value ?? []));
      queue();
    },
  };
}
