// [INPUT] 本地规则、关注名单、组合条件、试算原帖与回复和未保存草稿
// [OUTPUT] 试算内容及账号规则，联动 AI 识别与折叠选项，合并导入并在锁内核对草稿
// [ROLE] 只编辑个人配置，不自动切换过滤或读取其他扩展
import { key, parseSite } from "../enhancements/config";
import { conditionEditor, previewFacts } from "./condition-editor";
import { followKey, handles, importedFollows } from "./protection";
import { el, toggle, text, dismiss, showError } from "../ui/controls";
import {
  ruleKey,
  modes,
  disposition,
  type Mode,
  statsKey,
  parseRules,
  switches,
  lists,
  reasons,
  entries,
  compileRules,
  importRules,
  type Lists,
  type Rules,
} from "./rules";
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = get<HTMLFormElement>("rules"),
  file = get<HTMLInputElement>("file"),
  report = get("report");
const names = Object.keys(lists) as Lists[],
  keys = Object.keys(switches) as (keyof typeof switches)[];
const checks = new Map<string, HTMLInputElement>(),
  inputs = new Map<Lists, HTMLTextAreaElement>();
const following = get<HTMLTextAreaElement>("following"),
  followingFile = get<HTMLInputElement>("followingFile");
const conditions = conditionEditor(changed);
const modeInputs = new Map<Mode, HTMLInputElement>();
let initialFollowing = "",
  initial = "",
  dirty = false,
  saving = false;
function mark(value: boolean, message = "") {
  dirty = value;
  get<HTMLButtonElement>("apply").disabled = !dirty;
  get<HTMLButtonElement>("reset").disabled = !dirty;
  report.textContent = message;
  dismiss();
}
function stats(value: Record<string, number> = {}) {
  get("stats").replaceChildren(
    ...reasons.map((label) => el("div", {}, [label, text("span", String(value[label] ?? 0))])),
  );
}
function state(value: unknown) {
  const site = parseSite("x", value);
  get("state").textContent = site.enabled && site.filter ? "已开启" : "未开启";
}
function followDraft() {
  return handles(following.value.split(/\r?\n/).filter((x) => x.trim()));
}
function setFollow(value: unknown, commit = false) {
  const list = handles(value ?? []);
  following.value = list.join("\n");
  get("protectCount").textContent = list.length + " 个";
  if (commit) initialFollowing = JSON.stringify(list);
}
const modeDescriptions: Record<Mode, string> = {
  mark: "保留原帖，显示命中原因。",
  fold: "折叠命中的内容，可以随时展开。",
  manual: "仅折叠手动屏蔽的账号。",
};
function chosen() {
  return [...modeInputs].find(([, input]) => input.checked)?.[0] ?? "fold";
}
function visibility() {
  const mode = chosen();
  get("modeHint").textContent = modeDescriptions[mode];
  checks.get("remember")!.disabled = !checks.get("protect")!.checked;
  const ai = checks.get("ai")!.checked;
  const strict = checks.get("strictAI")!;
  strict.closest("label")!.hidden = !ai;
  const fold = checks.get("foldAI")!;
  const label = fold.closest("label")!;
  label.hidden = mode !== "fold" || !ai;
  const wording = strict.checked ? "自动折叠疑似 AI 回复和套话" : switches.foldAI;
  label.querySelector("strong")!.textContent = wording;
  fold.setAttribute("aria-label", wording);
  get("strictHint").hidden = !ai || !strict.checked;
}
function load(rules: Rules) {
  modeInputs.get(rules.mode)!.checked = true;
  conditions.load(rules.conditions);
  for (const k of keys) checks.get(k)!.checked = rules[k];
  for (const k of names) inputs.get(k)!.value = rules[k].join("\n");
  visibility();
}
function draft() {
  const data = parseRules({ mode: chosen(), conditions: conditions.value() });
  for (const k of keys) data[k] = checks.get(k)!.checked;
  for (const k of names) data[k] = entries(k, inputs.get(k)!.value.split(/\r?\n/));
  return data;
}
function reflect(value: unknown) {
  const rules = parseRules(value);
  initial = JSON.stringify(rules);
  load(rules);
  mark(false);
}
function changed() {
  visibility();
  mark(true, "有未保存的修改");
  get("result").textContent = "";
}
async function start() {
  const data = await chrome.storage.local.get([ruleKey, statsKey, key("x"), followKey]);
  for (const id of Object.keys(modes) as Mode[]) {
    const input = el("input", { type: "radio", attrs: { name: "mode", value: id } });
    input.onchange = changed;
    modeInputs.set(id, input);
    get("modes").append(el("label", {}, [input, text("span", modes[id])]));
  }
  for (const k of keys) {
    const input = toggle(switches[k], false);
    checks.set(k, input);
    const label = el("label", { className: "line" }, [text("strong", switches[k]), input]);
    if (k === "clean") label.title = "手动复制整段选中的 X 推文网址时生效";
    get(
      ["home", "replies", "search"].includes(k)
        ? "places"
        : ["protect", "remember"].includes(k)
          ? "protect"
          : ["accounts", "ai", "strictAI", "foldAI"].includes(k)
            ? "analysis"
            : "checks",
    ).append(label);
    input.onchange = changed;
  }
  for (const k of names) {
    const field = el("textarea", {
      attrs: { rows: k === "words" ? "4" : "2", "aria-label": lists[k], spellcheck: "false" },
    });
    field.placeholder = k === "words" ? "词语或短句" : "@用户名";
    if (k === "patterns") field.placeholder = "例如 ^抽奖通知|限时赠送";
    field.oninput = changed;
    inputs.set(k, field);
    const label = el("label", { className: "entry" }, [text("span", lists[k]), field]);
    if (k === "patterns") {
      const more = el("details", {}, [
        el("summary", { text: "高级规则" }),
        label,
        text("p", "仅匹配正文前 2,048 个字符。每行最多 96 个字符和一个量词，不支持分组、反向引用与花括号。"),
      ]);
      get("lists").append(more);
    } else get("lists").append(label);
  }
  state(data[key("x")]);
  stats(data[statsKey] as Record<string, number> | undefined);
  setFollow(data[followKey], true);
  reflect(data[ruleKey]);
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes[key("x")]) state(changes[key("x")].newValue);
    if (changes[statsKey]) stats(changes[statsKey].newValue as Record<string, number> | undefined);
    if (changes[followKey] && !saving) {
      if (following.value === JSON.parse(initialFollowing).join("\n"))
        setFollow(changes[followKey].newValue, true);
      else showError(Error("关注名单已更新，请先导出草稿或撤销编辑"));
    }
    if (changes[ruleKey] && !saving) {
      if (dirty) showError(Error("其他页面已更新规则，请先导出草稿或撤销编辑"));
      else reflect(changes[ruleKey].newValue);
    }
  });
}
form.onsubmit = (e) => {
  e.preventDefault();
  if (saving || !dirty) return;
  saving = true;
  void navigator.locks
    .request(ruleKey, () =>
      navigator.locks.request(followKey, async () => {
        const next = draft();
        const users = followDraft();
        const snapshot = await chrome.storage.local.get([ruleKey, followKey]);
        const current = parseRules(snapshot[ruleKey]);
        if (JSON.stringify(handles(snapshot[followKey] ?? [])) !== initialFollowing)
          throw Error("关注名单已更新，请先导出草稿或撤销编辑");
        if (JSON.stringify(current) !== initial) throw Error("规则已在其他页面更新，请先导出草稿或撤销编辑");
        await chrome.storage.local.set({ [ruleKey]: next, [followKey]: users });
        const result = await chrome.storage.local.get([ruleKey, followKey]);
        const stored = parseRules(result[ruleKey]);
        if (JSON.stringify(result[followKey]) !== JSON.stringify(users)) throw Error("未能保存关注名单");
        initialFollowing = JSON.stringify(users);
        if (JSON.stringify(stored) !== JSON.stringify(next)) throw Error("规则未能保存");
        initial = JSON.stringify(stored);
        if (
          JSON.stringify(next) === JSON.stringify(draft()) &&
          initialFollowing === JSON.stringify(followDraft())
        ) {
          setFollow(users, true);
          reflect(stored);
          mark(false, "已保存");
        } else mark(true, "有未保存的修改");
      }),
    )
    .catch(showError)
    .finally(() => {
      saving = false;
    });
};
get("reset").onclick = () =>
  void chrome.storage.local
    .get([ruleKey, followKey])
    .then((v) => {
      setFollow(v[followKey], true);
      reflect(v[ruleKey]);
    })
    .catch(showError);
get("clear").onclick = () =>
  void navigator.locks.request(statsKey, () => chrome.storage.local.remove(statsKey)).catch(showError);
following.oninput = () => {
  changed();
  get("protectCount").textContent = following.value.split(/\r?\n/).filter((x) => x.trim()).length + " 个";
};
get("emptyFollowing").onclick = () => {
  setFollow([]);
  changed();
};
get("addFollowing").onclick = () => followingFile.click();
followingFile.onchange = async () => {
  const file = followingFile.files?.[0];
  followingFile.value = "";
  if (!file) return;
  try {
    if (file.size > 3000000) throw Error("文件过大");
    const raw = await file.text(),
      old = followDraft();
    const users = importedFollows(
      /^[\s\uFEFF]*[\[{]/.test(raw) ? JSON.parse(raw) : raw.split(/\r?\n/).filter((x) => x.trim()),
    );
    const list = [...new Set([...old, ...users])];
    setFollow(list);
    mark(true, "新增 " + (list.length - old.length) + " 个保护账号，请核对后保存");
  } catch (e) {
    showError(e);
  }
};
get("load").onclick = () => file.click();
file.onchange = async () => {
  const f = file.files?.[0];
  file.value = "";
  if (!f) return;
  try {
    if (f.size > 3000000) throw Error("文件过大");
    const data = JSON.parse(await f.text()),
      old = draft(),
      next = importRules(data, old);
    const before = followDraft();
    const users =
      data.format === "air-x-rules" ? [...new Set([...before, ...handles(data.following ?? [])])] : before;
    setFollow(users);
    load(next);
    mark(
      true,
      "已合并 " +
        names.reduce(
          (n, k) => n + next[k].length - old[k].length,
          users.length - before.length + next.conditions.length - old.conditions.length,
        ) +
        " 条，请核对后保存",
    );
  } catch (e) {
    showError(e);
  }
};
get("export").onclick = () => {
  try {
    const data = JSON.stringify(
      { format: "air-x-rules", version: 1, rules: draft(), following: followDraft() },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    el("a", { attrs: { href: url, download: "Air-X-rules.json" } }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) {
    showError(e);
  }
};
const testReply = get<HTMLInputElement>("reply");
testReply.onchange = () => {
  get("parentText").hidden = !testReply.checked;
  get("result").textContent = "";
};
get("try").onclick = () => {
  get("result").textContent = "";
  try {
    const handle = get<HTMLInputElement>("author").value.trim().replace(/^@/, "");
    const facts = previewFacts(handle),
      rules = draft();
    const result = compileRules(rules)(
      { handle, text: get<HTMLTextAreaElement>("body").value, name: facts.name ?? "", quote: "" },
      {
        reply: testReply.checked,
        parentText: testReply.checked ? get<HTMLTextAreaElement>("parentText").value : undefined,
        facts,
        followed: followDraft().includes(handle.toLowerCase()),
      },
    );
    dismiss();
    get("result").textContent = result
      ? (disposition(rules, result) === "fold" ? "将折叠" : "将标记") + " · " + result
      : "会正常显示";
  } catch (e) {
    showError(e);
  }
};
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
void start().catch(showError);
