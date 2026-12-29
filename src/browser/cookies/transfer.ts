// [INPUT] 当前主机的可见条目、用户主动选取的文件或粘贴文本
// [OUTPUT] 本地导入预览与确认，导出前逐条勾选、复核并生成文件
// [ROLE] 编辑器窗口内的短暂操作，不自动读剪贴板，不把明文写入扩展存储
import { el, button, text } from "../ui/controls";
import { field, choices } from "./editor";
import { decode, encode, maxBytes, type Format } from "./formats";
import { proposal, type Entry } from "./model";
import type { SiteCookies } from "./access";
type Actions = {
  site: SiteCookies;
  box: HTMLElement;
  cancel: () => void;
  done: (message: string) => Promise<void>;
  status: (value: string) => void;
  run: (job: () => Promise<void>) => void;
};
const action = (label: string) => button(label, undefined, label);
const footer = (...items: HTMLElement[]) => el("div", { className: "actions" }, items);
export function importView({ site, box, cancel, done, run, status }: Actions) {
  const body = el("textarea", {
    placeholder: "粘贴 JSON、Netscape 或 Cookie 请求头",
    attrs: { rows: "7", autocomplete: "off", spellcheck: "false", autocorrect: "off", autocapitalize: "off" },
  });
  const file = el("input", { type: "file", attrs: { accept: ".txt,.json,text/plain,application/json" } });
  const exit = action("取消"),
    preview = action("预览导入");
  preview.className = "primary";
  exit.onclick = cancel;
  file.onchange = () => {
    const source = file.files?.[0];
    if (!source) return;
    run(async () => {
      if (source.size > maxBytes) throw Error("文件不能超过 512 KB。");
      body.value = await source.text();
      status("文件已读取，尚未写入。");
    });
  };
  const compose = () => {
    status("");
    box.replaceChildren(
      text("h2", "导入 Cookie"),
      text("p", "只导入信任的本站数据。请求头格式缺少属性，新记录按会话保存。", "muted"),
      field("选择文件", file),
      field("导入内容", body),
      footer(exit, preview),
    );
    body.focus();
  };
  preview.onclick = () =>
    run(async () => {
      const list = await site.list();
      const { entries, skipped } = decode(body.value, site.scope, list);
      const plan = proposal(list, entries, site.scope);
      const counts = (action: string) => plan.filter((item) => item.action === action).length;
      const change = plan.length - counts("same");
      const back = action("返回修改"),
        apply = action("确认导入 " + change + " 条");
      apply.className = "primary";
      apply.disabled = !change;
      back.onclick = compose;
      apply.onclick = () =>
        run(async () => {
          const count = await site.import(plan);
          await done("已导入 " + count + " 条。");
        });
      const descriptions = { add: "新增", replace: "覆盖", same: "不变" };
      box.replaceChildren(
        text("h2", "确认导入"),
        text(
          "p",
          "新增 " +
            counts("add") +
            " 条，覆盖 " +
            counts("replace") +
            " 条，不变 " +
            counts("same") +
            " 条。",
          "muted",
        ),
        ...(skipped ? [text("p", "已排除 " + skipped + " 条受保护记录。", "muted")] : []),
        ...(entries.some((e) => !e.hostOnly)
          ? [text("p", "以点开头的域名也会影响它的子域名。", "muted")]
          : []),
        ...plan.map(({ action, after: e }) =>
          el("div", { className: "plan" }, [
            text("span", e.name + " · " + e.domain + " " + e.path),
            text("span", descriptions[action]),
          ]),
        ),
        footer(back, apply),
      );
      box.scrollTop = 0;
      back.focus({ preventScroll: true });
    });
  compose();
}
export function exportView({ site, box, cancel, run, status }: Actions, visible: Entry[]) {
  const entries = visible.filter((e) => !e.locked),
    selected = new Set<Entry>();
  const format = choices([
    ["json", "JSON"],
    ["netscape", "Netscape"],
    ["header", "Cookie 请求头"],
  ]);
  const hint = text("p", "", "muted");
  hint.hidden = true;
  format.onchange = () => {
    hint.hidden = format.value === "json";
    hint.textContent =
      format.value === "header"
        ? "请求头只含名称和值，不保留域、路径或到期时间。"
        : "Netscape 格式不保留 SameSite 设置。";
  };
  const all = el("input", { type: "checkbox" });
  const toggle = el("label", { className: "pick" }, [all, "全选可导出的记录"]);
  const exit = action("取消"),
    copy = action("复制"),
    save = action("保存文件");
  save.className = "primary";
  exit.onclick = cancel;
  function update() {
    save.disabled = copy.disabled = !selected.size;
    all.checked = selected.size === entries.length && !!entries.length;
    all.indeterminate = !!selected.size && !all.checked;
    save.textContent = "保存文件" + (selected.size ? " · " + selected.size : "");
  }
  const inputs: HTMLInputElement[] = [];
  const items = entries.map((e) => {
    const check = el("input", { type: "checkbox" });
    inputs.push(check);
    check.onchange = () => {
      if (check.checked) selected.add(e);
      else selected.delete(e);
      update();
    };
    return el("label", { className: "pick" }, [
      check,
      el("span", { className: "caption" }, [
        text("strong", e.name),
        text("small", e.domain + " · " + e.path),
      ]),
    ]);
  });
  all.onchange = () => {
    inputs.forEach((item, i) => {
      item.checked = all.checked;
      if (item.checked) selected.add(entries[i]);
      else selected.delete(entries[i]);
    });
    update();
  };
  const submit = async (download: boolean) => {
    const selectedFormat = format.value as Format;
    const fresh = await site.selected(entries.filter((e) => selected.has(e)));
    const body = encode(fresh, selectedFormat);
    if (!download) {
      try {
        await navigator.clipboard.writeText(body);
      } catch {
        throw Error("无法写入剪贴板，请使用保存文件。");
      }
      status("已复制 " + fresh.length + " 条，请妥善保管。");
      return;
    }
    const json = selectedFormat === "json";
    const url = URL.createObjectURL(
      new Blob([body], { type: json ? "application/json" : "text/plain;charset=utf-8" }),
    );
    const a = el("a", { attrs: { href: url, download: "cookies." + (json ? "json" : "txt") } });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status("已请求保存 " + fresh.length + " 条，请核对下载。");
  };
  save.onclick = () => run(() => submit(true));
  copy.onclick = () => run(() => submit(false));
  box.replaceChildren(
    text("h2", "导出 Cookie"),
    text("p", "导出内容为明文，可能含私人信息。仅勾选需要的记录，不要分享文件或剪贴板内容。", "muted"),
    field("导出格式", format),
    hint,
    toggle,
    ...items,
    footer(exit, copy, save),
  );
  update();
  box.scrollTop = 0;
  format.focus();
}
