// [INPUT] 当前站点、用户选中的单条记录及保存、取消、删除回调
// [OUTPUT] 名称、域名范围和路径编辑，掩码值、只读属性、到期时间与单条删除确认
// [ROLE] 编辑只在内存中进行。取消、切换或退出不会自动提交
import { el, button, text } from "../ui/controls";
import { check, sameSites, type Entry, type Scope } from "./model";
export function field(label: string, node: HTMLElement) {
  node.setAttribute("aria-label", label);
  return el("label", { className: "field" }, [label, node]);
}
export function choices(options: ReadonlyArray<readonly [string, string]>) {
  const box = el("select");
  for (const [value, title] of options) box.append(new Option(title, value));
  return box;
}
const attrs = { autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false" };
const action = (label: string) => button(label, undefined, label);
function localTime(seconds: number) {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}
export function editor(
  scope: Scope,
  initial: Entry | undefined,
  signal: AbortSignal,
  finish: (entry?: Entry) => Promise<void>,
  cancel: () => void,
  run: (task: () => Promise<void>) => void,
) {
  const form = el("form", { className: initial ? "editor" : "editor new", attrs: { autocomplete: "off" } });
  const close = action("取消");
  close.onclick = cancel;
  if (initial?.locked) {
    const attrs = [
      initial.domain,
      initial.path,
      initial.secure ? "Secure" : "",
      initial.httpOnly ? "HttpOnly" : "",
      "SameSite " + initial.sameSite,
      initial.expirationDate ? new Date(initial.expirationDate * 1000).toLocaleString() : "会话结束时过期",
    ];
    close.textContent = "收起";
    close.setAttribute("aria-label", "收起");
    form.append(
      text("p", initial.locked + "，仅显示属性。", "muted"),
      text("p", attrs.filter(Boolean).join(" · "), "meta"),
      el("div", { className: "actions" }, [close]),
    );
    return { form, focus: () => close.focus({ preventScroll: true }) };
  }
  const name = el("input", { value: initial?.name, attrs: { ...attrs, required: "" } });
  const path = el("input", { value: initial?.path ?? "/", attrs: { ...attrs, required: "" } });
  const value = el("input", { value: initial?.value ?? "", attrs: { ...attrs, "aria-label": "值" } });
  const reveal = action("显示");
  function mask(hidden = true) {
    value.classList.toggle("masked", hidden);
    const word = hidden ? "显示" : "隐藏";
    reveal.textContent = word;
    reveal.setAttribute("aria-label", word + "值");
    reveal.setAttribute("aria-pressed", String(!hidden));
  }
  mask();
  reveal.onclick = () => mask(!value.classList.contains("masked"));
  // 不在窗口失焦后保留明文。监听与当前编辑器一起释放。
  const remask = () => mask();
  window.addEventListener("blur", remask, { signal: signal });
  form.addEventListener("focusout", (e) => {
    if (!(e.relatedTarget instanceof Node) || !form.contains(e.relatedTarget)) mask();
  });
  const session = el("input", { type: "checkbox", checked: !initial?.expirationDate });
  const secure = el("input", {
    type: "checkbox",
    checked: initial?.secure ?? scope.https,
    disabled: !scope.https,
  });
  const expires = el("input", { type: "datetime-local", attrs: { step: "1" } });
  if (initial?.expirationDate) expires.value = localTime(initial.expirationDate);
  const expiration = field("到期时间", expires);
  const sameSite = choices(sameSites.map((k, i) => [k, ["默认", "Lax", "Strict", "None"][i]] as const));
  sameSite.value = initial?.sameSite ?? "unspecified";
  const updateTime = () => {
    expires.disabled = expiration.hidden = session.checked;
    expires.required = !session.checked;
    if (!session.checked && !expires.value) expires.value = localTime(Date.now() / 1000 + 86400);
  };
  session.onchange = updateTime;
  updateTime();
  if (!initial) form.append(text("h2", "新建 Cookie"));
  const domains: [string, string][] = [[scope.host, scope.host + "（仅本站）"]];
  if (!scope.host.startsWith("[") && !/^\d+(?:\.\d+){3}$/.test(scope.host) && scope.host.includes("."))
    domains.push(["." + scope.host, "." + scope.host + "（含子域名）"]);
  const domain = choices(domains);
  domain.value = initial?.domain ?? scope.host;
  const shared = text("p", "域名以点开头，子域名也能收到这条 Cookie。", "muted");
  const showScope = () => {
    shared.hidden = !domain.value.startsWith(".");
  };
  domain.onchange = showScope;
  showScope();
  const actions = el("div", { className: "actions" });
  const save = el("button", { type: "submit", className: "primary", text: "保存" });
  const note = text("p", "", "confirm");
  note.hidden = true;
  form.append(
    field("名称", name),
    el("div", { className: "field" }, ["值", el("div", { className: "line-field" }, [value, reveal])]),
    field("域名", domain),
    shared,
    el("div", { className: "pair" }, [field("路径", path), field("SameSite", sameSite)]),
    el("div", { className: "options" }, [
      el("label", {}, [secure, "Secure"]),
      el("label", {}, [session, "仅限会话"]),
    ]),
    expiration,
    note,
    actions,
  );
  if (initial) {
    const remove = action("删除");
    remove.className = "warning";
    const disarm = () => {
      note.hidden = true;
      remove.textContent = "删除";
      remove.setAttribute("aria-label", "删除");
      save.disabled = false;
    };
    form.addEventListener("input", disarm);
    remove.onclick = () => {
      if (!note.hidden) {
        run(() => finish());
        return;
      }
      note.textContent = "只删除这一条，可能改变本站偏好或登录状态。";
      note.hidden = false;
      remove.textContent = "确认删除";
      remove.setAttribute("aria-label", "确认删除");
      save.disabled = true;
      remove.focus();
    };
    actions.append(remove);
  }
  actions.append(close, save);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (save.disabled) return;
    run(async () => {
      const expirationDate = session.checked
        ? undefined
        : initial?.expirationDate && localTime(initial.expirationDate) === expires.value
          ? initial.expirationDate
          : new Date(expires.value).getTime() / 1000;
      const next: Entry = {
        name: name.value,
        value: value.value,
        path: path.value,
        domain: domain.value,
        hostOnly: !domain.value.startsWith("."),
        httpOnly: false,
        secure: secure.checked,
        expirationDate,
        sameSite: sameSite.value as Entry["sameSite"],
      };
      check(next, scope, true);
      await finish(next);
    });
  };
  return {
    form,
    focus: () => {
      const target = initial ? value : name;
      target.focus({ preventScroll: true });
      target.select();
    },
  };
}
