// [INPUT] 当前作者的公开资料、受保护状态和本地统计
// [OUTPUT] 账号分析按钮、可关闭的报告与可撤回的本地屏蔽操作
// [ROLE] 封闭影子树隔离页面样式。仅可信点击能改变名单或访问公开回复
import { button, el, text } from "../ui/controls";
import { palette } from "../ui/theme.mjs";
import { ratioOf, type Facts } from "./account";
import { minSamples, minTargets, type Insight } from "./insights";
import { profileOf } from "./profile";

const common = `
 :host { ${palette} font:14px/1.5 system-ui,sans-serif; color-scheme:light dark; }
 * { box-sizing:border-box }
 button,a { color:inherit; text-decoration:none; background:none; border:none; cursor:pointer; font:inherit; padding:0; }
 button { display:inline-flex; align-items:center; gap:5px; border-radius:12px }
 button:hover,a:hover { background:var(--hover) }
 :focus-visible { outline:2px solid var(--accent); outline-offset:2px }
 svg{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;width:17px;height:17px;flex:none}
 [hidden] {display:none!important}
`;
const sheets = new Map<string, CSSStyleSheet>();
function host(name: string, style: string) {
  const node = el("span", { attrs: { ["data-air-x-" + name]: "" } });
  const root = node.attachShadow({ mode: "closed" });
  let sheet = sheets.get(style);
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(common + style);
    sheets.set(style, sheet);
  }
  root.adoptedStyleSheets = [sheet];
  return { node, root };
}
export function trigger(handle: string, open: (source: HTMLElement) => void, profile = false) {
  const { node, root } = host(
    profile ? "profile" : "check",
    `
 :host { display:inline-flex; vertical-align:middle; max-width:100%; flex-shrink:0; }
 button { padding:3px 6px; color:inherit; opacity:.75; white-space:nowrap; font-size:14px }
 button:hover { opacity:1;color:var(--accent) }
 button[data-flag] { opacity:1; color:var(--accent); background:var(--selected); padding:3px 9px; }
 `,
  );
  const label = "分析 @" + handle + " 的账号";
  const b = button(label, "account");
  const title = text("span", profile ? "账号分析" : "");
  b.append(title);
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.isTrusted && node.isConnected) open(b);
  });
  root.append(b);
  return {
    node,
    update(flag: string) {
      if (profile || title.textContent === flag) return;
      title.textContent = flag;
      b.toggleAttribute("data-flag", !!flag);
      b.setAttribute("aria-label", flag ? flag + " · " + label : label);
    },
  };
}
export type Report = {
  facts: Facts;
  analysis?: Insight;
  enabled: boolean;
  blocked: boolean;
  protectedBy: string;
  matches: string[];
};
export function reportPanel(
  signal: AbortSignal,
  lookup: (handle: string) => Report,
  edit: (handle: string, block: boolean) => Promise<boolean>,
  queue: () => void,
) {
  const { node, root } = host(
    "report",
    `
 :host{display:block;position:fixed;z-index:2147483647;right:clamp(12px,3vw,36px);top:clamp(12px,8vh,82px);width:min(364px,calc(100vw - 24px));color:var(--ink)}
 section{max-height:min(85dvh,720px);overflow:auto;overscroll-behavior:contain;background:var(--paper);padding:20px;box-shadow:0 12px 38px #0002,0 2px 4px #0001;border:1px solid var(--line);border-radius:20px}
 header,footer,.row,.summary{display:flex;align-items:center;justify-content:space-between;gap:12px}
 h2,p,ul{margin:0} h2{font-size:17px;overflow-wrap:anywhere}
 header button {padding:7px}
 .summary{margin:18px 0 10px;align-items:baseline}
 strong{font-size:20px;letter-spacing:-.02em}
 .score{font-size:19px;font-weight:600;color:var(--accent);font-variant-numeric:tabular-nums}
 p,li,.row span:first-child {color:var(--muted)}
 p{margin:6px 0 10px}
 ul{padding-left:20px;margin:14px 0}li+li{margin-top:5px}
 .row{padding:6px 0;font-variant-numeric:tabular-nums}
 .row span:last-child{text-align:right}
 .list{border-block-start:1px solid var(--line);padding:10px 0;margin-top:14px}
 footer{flex-wrap:wrap;gap:6px;margin-top:8px}
 a,footer button{padding:8px 11px;border-radius:10px;color:var(--accent)}
 footer button{background:var(--selected)}footer button:disabled{opacity:.65;cursor:default}
 .error{color:var(--danger)}
 @media(max-width:430px){:host{top:auto;bottom:12px}section{max-height:calc(100dvh - 24px);padding:16px}}
 `,
  );
  const close = button("关闭账号分析", "close"),
    heading = text("h2", ""),
    score = text("span", "", "score"),
    title = text("strong", "");
  const summary = el("div", { className: "summary" }, [title, score]);
  const hint = text("p", ""),
    reasons = el("ul"),
    list = el("div", { className: "list" }),
    note = text("p", ""),
    err = text("p", "", "error");
  const action = el("button", { type: "button" }),
    link = el("a", { text: "查看公开回复", attrs: { target: "_blank", rel: "noopener noreferrer" } });
  const footer = el("footer", {}, [link, action]);
  const dialog = el("section", { attrs: { role: "dialog", "aria-label": "X 账号分析" } }, [
    el("header", {}, [heading, close]),
    summary,
    hint,
    reasons,
    list,
    note,
    footer,
    err,
  ]);
  root.append(dialog);
  let current = "",
    from: HTMLElement | undefined,
    prior = "",
    busy = false;
  function hide(restore = true) {
    current = "";
    prior = "";
    node.remove();
    if (restore && from?.isConnected) from.focus({ preventScroll: true });
    from = undefined;
  }
  function refresh() {
    if (!current || signal.aborted) return;
    const data = lookup(current);
    const token = JSON.stringify(data);
    if (prior === token) return;
    prior = token;
    const { analysis: a, facts, blocked, protectedBy, matches } = data;
    heading.textContent = "@" + current;
    const few = !a || a.verdict === "few";
    title.textContent = few
      ? "回复样本不足"
      : a.verdict === "suspect_ai"
        ? "疑似 AI 回复"
        : a.verdict === "likely_human"
          ? "未见明显异常"
          : "暂时无法判断";
    score.textContent = a?.score === undefined ? "" : a.score + " / 100";
    score.title = "本地规则的嫌疑分，不代表概率";
    const count = a?.count ?? 0,
      targets = a?.targets ?? 0;
    const viewing = profileOf(location.pathname) === current && location.pathname.includes("/with_replies");
    hint.textContent = few
      ? "已采样 " +
        count +
        " 条，涉及 " +
        targets +
        " 位作者。至少需要 " +
        minSamples +
        " 条回复、" +
        minTargets +
        " 位作者。" +
        (viewing ? "向下浏览可补充样本。" : "")
      : "取自对 " + targets + " 位作者的 " + count + " 条回复。分数表示可疑程度，不是概率。";
    const evidence = [...matches, ...(a?.details ?? [])];
    reasons.replaceChildren(...evidence.map((s) => el("li", { text: s })));
    reasons.hidden = !evidence.length;
    const rows: Array<[string, string | number | undefined]> = [
      ["句式相似度", count >= 3 ? a!.repetition + "%" : undefined],
      ["短时间发出的长回复占比", a?.fast != null ? a.fast + "%" : undefined],
      ["注册时间", facts.joined ? new Date(facts.joined).toISOString().slice(0, 7) : undefined],
      ["粉丝", facts.followers?.toLocaleString()],
      ["正在关注", facts.following?.toLocaleString()],
      ["关注与粉丝比", ratioOf(facts)?.toFixed(2)],
    ];
    list.replaceChildren(
      ...rows
        .filter(([, v]) => v !== undefined)
        .map(([name, value]) =>
          el("div", { className: "row" }, [text("span", name), text("span", String(value))]),
        ),
    );
    list.hidden = !list.childElementCount;
    note.textContent = protectedBy
      ? protectedBy + " · 已保护"
      : !data.enabled
        ? "自动过滤未开启"
        : blocked
          ? "已在 Air 本地屏蔽"
          : "屏蔽仅在 Air 内生效";
    action.hidden = !data.enabled || (!!protectedBy && !blocked);
    action.textContent = blocked ? "取消屏蔽" : "本地屏蔽";
    link.href = "/" + current + "/with_replies";
    link.hidden = viewing;
    footer.hidden = link.hidden && action.hidden;
  }
  action.onclick = async (e) => {
    if (!e.isTrusted || busy || signal.aborted || !current || !node.isConnected) return;
    const user = current,
      data = lookup(user);
    if (!data.enabled || (!!data.protectedBy && !data.blocked)) return;
    busy = true;
    action.disabled = true;
    try {
      const ok = await edit(user, !data.blocked);
      if (!ok) throw Error();
      if (current === user) hide();
    } catch {
      if (current === user) {
        err.hidden = false;
        err.textContent = "未能保存，请检查过滤设置或刷新页面。";
      }
    } finally {
      busy = false;
      action.disabled = false;
    }
  };
  close.onclick = () => hide();
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (current && !e.composedPath().includes(node)) hide(false);
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isTrusted && current && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        hide();
      }
    },
    { signal, capture: true },
  );
  signal.addEventListener("abort", () => hide(false), { once: true });
  return {
    refresh,
    hide: () => hide(false),
    current: () => current,
    open(user: string, source?: HTMLElement) {
      if (signal.aborted || busy) return;
      current = user.toLowerCase();
      from = source;
      prior = "";
      err.hidden = true;
      document.documentElement.append(node);
      refresh();
      close.focus({ preventScroll: true });
      queue();
    },
  };
}
