// [INPUT] Air 个人规则、手动选择的 JSON 和未保存草稿
// [OUTPUT] 试算、验证、合并导入和带冲突检查的本机保存
// [ROLE] 只编辑个人配置，不自动切换过滤或读取其他扩展
import { key, parseSite } from "../enhancements/config";
import { el, toggle, text, dismiss, showError } from "../ui/controls";
import {
  ruleKey,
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
let initial = "",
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
function load(rules: Rules) {
  for (const k of keys) checks.get(k)!.checked = rules[k];
  for (const k of names) inputs.get(k)!.value = rules[k].join("\n");
}
function draft() {
  const data = parseRules({});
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
  mark(true, "有未保存的修改");
  get("result").textContent = "";
}
async function start() {
  const data = await chrome.storage.local.get([ruleKey, statsKey, key("x")]);
  for (const k of keys) {
    const input = toggle(switches[k], false);
    checks.set(k, input);
    const label = el("label", { className: "line" }, [text("strong", switches[k]), input]);
    if (k === "clean") label.title = "手动复制整段选中的 X 推文网址时生效";
    get(["home", "replies", "search"].includes(k) ? "places" : "checks").append(label);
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
  stats(data[statsKey] as Record<string,number>|undefined);
  reflect(data[ruleKey]);
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes[key("x")]) state(changes[key("x")].newValue);
    if (changes[statsKey]) stats(changes[statsKey].newValue as Record<string,number>|undefined);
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
    .request(ruleKey, async () => {
      const next = draft();
      const current = parseRules((await chrome.storage.local.get(ruleKey))[ruleKey]);
      if (JSON.stringify(current) !== initial) throw Error("规则已在其他页面更新，请先导出草稿或撤销编辑");
      await chrome.storage.local.set({ [ruleKey]: next });
      const stored = parseRules((await chrome.storage.local.get(ruleKey))[ruleKey]);
      if (JSON.stringify(stored) !== JSON.stringify(next)) throw Error("规则未能保存");
      initial = JSON.stringify(stored);
      if (JSON.stringify(next) === JSON.stringify(draft())) {
        reflect(stored);
        mark(false, "已保存");
      } else mark(true, "有未保存的修改");
    })
    .catch(showError)
    .finally(() => {
      saving = false;
    });
};
get("reset").onclick = () =>
  void chrome.storage.local
    .get(ruleKey)
    .then((v) => reflect(v[ruleKey]))
    .catch(showError);
get("clear").onclick = () =>
  void navigator.locks.request(statsKey, () => chrome.storage.local.remove(statsKey)).catch(showError);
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
    load(next);
    mark(true, "已合并 " + names.reduce((n, k) => n + next[k].length - old[k].length, 0) + " 条，请核对后保存");
  } catch (e) {
    showError(e);
  }
};
get("export").onclick = () => {
  try {
    const data = JSON.stringify({ format: "air-x-rules", version: 1, rules: draft() }, null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    el("a", { attrs: { href: url, download: "Air-X-rules.json" } }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) {
    showError(e);
  }
};
get("try").onclick = () => {
  get("result").textContent = "";
  try {
    const handle = get<HTMLInputElement>("author").value.trim().replace(/^@/, "");
    const result = compileRules(draft())(
      { handle, text: get<HTMLTextAreaElement>("body").value, name: "", quote: "" },
      { reply: get<HTMLInputElement>("reply").checked },
    );
    dismiss();
    get("result").textContent = result ? "将折叠 · " + result : "会正常显示";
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
