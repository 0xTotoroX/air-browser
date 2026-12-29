// [INPUT] 当前主机的可见条目、用户主动选取的文件或粘贴文本
// [OUTPUT] 导入预览、默认导出格式、勾选导出和本站清空确认
// [ROLE] 编辑器窗口内的短暂操作，不自动读剪贴板，不把明文写入扩展存储
import { el, button, text } from "../ui/controls";
import { field, choices } from "./editor";
import { decode, encode, maxBytes, type Format } from "./formats";
import { canClear, proposal, type Entry } from "./model";
import { exportDefault, formatLabels, setExportDefault } from "./preferences";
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
export async function exportView({ site, box, cancel, run, status }: Actions, visible: Entry[]) {
  let preferred = await exportDefault();
  if (box.hidden) return;
  const entries = visible.filter((e) => !e.locked),
    selected = new Set<Entry>();
  const format = choices([
    ["", "请选择格式"],
    ...(Object.entries(formatLabels).filter(([key]) => key !== "ask") as [string, string][]),
  ]);
  format.value = preferred === "ask" ? "" : preferred;
  const remember = action("设为默认");
  remember.className = "compact";
  const hint = text("p", "", "muted");
  function reflect() {
    hint.hidden = !format.value || format.value === "json";
    hint.textContent =
      format.value === "header"
        ? "请求头只含名称和值，不保留域、路径或到期时间。"
        : "Netscape 格式不保留 SameSite 设置。";
    remember.disabled = !format.value;
    remember.textContent = preferred === format.value ? "恢复每次询问" : "设为默认";
    remember.setAttribute("aria-label", remember.textContent);
    update();
  }
  remember.onclick = () =>
    run(async () => {
      const next = preferred === format.value ? "ask" : format.value;
      await setExportDefault(next);
      preferred = await exportDefault();
      reflect();
      status(
        preferred === "ask"
          ? "下次导出时重新选择格式。"
          : "默认导出格式已设为 " + formatLabels[preferred] + "。",
      );
    });
  format.onchange = () => {
    status("");
    reflect();
  };
  const all = el("input", { type: "checkbox" });
  const toggle = el("label", { className: "pick" }, [all, "全选可导出的记录"]);
  const exit = action("取消"),
    copy = action("复制"),
    save = action("保存文件");
  save.className = "primary";
  exit.onclick = cancel;
  function update() {
    save.disabled = copy.disabled = !selected.size || !format.value;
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
    if (!format.value) throw Error("请选择导出格式。");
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
    el("div", { className: "format-default" }, [field("导出格式", format), remember]),
    hint,
    toggle,
    ...items,
    footer(exit, copy, save),
  );
  reflect();
  box.scrollTop = 0;
  format.focus();
}

export async function clearView({ site, box, cancel, run, done }: Actions) {
  const list = await site.list(true);
  if (box.hidden) return;
  const candidates = list.filter((item) => canClear(item, site.scope));
  const keep = list.length - candidates.length;
  const exit = action("取消");
  exit.onclick = cancel;
  const apply = action("确认清空 " + candidates.length + " 条");
  apply.disabled = !candidates.length;
  apply.className = "destructive";
  apply.onclick = () =>
    run(async () => {
      const n = await site.clear(candidates);
      await done("已清空本站 " + n + " 条普通 Cookie。");
    });
  box.replaceChildren(
    text("h2", "清空本站 Cookie？"),
    text(
      "p",
      "将删除本站所有路径下的 " +
        candidates.length +
        " 条普通记录，保留 " +
        keep +
        " 条只读记录。搜索不会缩小范围。",
      "muted",
    ),
    ...(candidates.length ? [text("p", "可能重置网站偏好或登录状态，删除后无法撤销。", "confirm")] : []),
    el(
      "div",
      { className: "clear-list", attrs: { role: "region", "aria-label": "待清空的记录", tabindex: "0" } },
      candidates.map((e) =>
        el("div", { className: "plan" }, [text("span", e.name), text("small", e.domain + " · " + e.path)]),
      ),
    ),
    footer(exit, apply),
  );
  box.scrollTop = 0;
  exit.focus({ preventScroll: true });
}
