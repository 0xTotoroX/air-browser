// [INPUT] 账号条件与编辑回调
// [OUTPUT] 可增加、移除、核验的条件组及试算资料
// [ROLE] 保留未提交输入，空白数值与 0 分开
import { el, text } from "../ui/controls";
import { parseConditions, maxConditions, type AccountRule, type Facts } from "./account";

const fields = {
  days: "注册天数上限",
  followers: "粉丝数上限",
  ratio: "关注 / 粉丝 ≥",
  name: "昵称或账号包含",
  bio: "简介包含",
  blue: "蓝 V",
};
export function conditionEditor(changed: () => void) {
  const list = document.getElementById("conditions")!;
  const add = document.getElementById("addCondition") as HTMLButtonElement;
  function renumber() {
    const groups = [...list.querySelectorAll<HTMLElement>(".condition")];
    groups.forEach((row, i) => {
      row.querySelector("strong")!.textContent = "条件 " + (i + 1);
      row.querySelector("button")!.setAttribute("aria-label", "移除条件 " + (i + 1));
    });
    document.getElementById("conditionCount")!.textContent = groups.length + " 组";
    add.disabled = groups.length >= maxConditions;
  }
  function group(data: AccountRule) {
    const remove = el("button", { type: "button", text: "移除", className: "compact" });
    const form = el("div", { className: "fields" });
    for (const k of Object.keys(fields) as (keyof AccountRule)[]) {
      const input =
        k === "blue" ? el("select") : el("input", { type: k === "name" || k === "bio" ? "text" : "number" });
      if (input instanceof HTMLSelectElement)
        input.append(new Option("不限", ""), new Option("仅蓝 V", "only"), new Option("排除蓝 V", "skip"));
      else if (input.type === "number") {
        input.min = k === "ratio" ? "1" : "0";
        input.max = k === "days" ? "36500" : "1000000000";
        input.placeholder = "不限";
      } else {
        input.maxLength = 180;
        input.placeholder = "多个词用逗号隔开";
      }
      input.dataset.field = k;
      input.value = String(data[k] ?? "");
      input.addEventListener("input", changed);
      form.append(el("label", {}, [fields[k], input]));
    }
    const row = el("div", { className: "condition" }, [
      el("div", { className: "head" }, [text("strong", ""), remove]),
      form,
    ]);
    remove.onclick = () => {
      row.remove();
      renumber();
      changed();
    };
    list.append(row);
    return row;
  }
  add.onclick = () => {
    const row = group({});
    renumber();
    changed();
    row.querySelector("input")?.focus();
  };
  return {
    load(rows: AccountRule[]) {
      list.replaceChildren();
      for (const r of rows) group(r);
      renumber();
    },
    value() {
      return parseConditions(
        [...list.children].map((row) => {
          const result: Record<string, string | number> = {};
          for (const input of row.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-field]")) {
            if (!input.value.trim()) continue;
            result[input.dataset.field!] = input.type === "number" ? Number(input.value) : input.value.trim();
          }
          return result;
        }),
      );
    },
  };
}

export function previewFacts(handle: string): Facts {
  const field = (name: string) => (document.getElementById("test" + name) as HTMLInputElement).value.trim();
  const n = (name: string) => (field(name) === "" ? undefined : Number(field(name)));
  const days = n("Days");
  return {
    handle,
    name: field("Name"),
    bio: field("Bio"),
    verified: field("Verified") ? field("Verified") === "yes" : undefined,
    followers: n("Followers"),
    following: n("Following"),
    joined: days === undefined ? undefined : Date.now() - days * 86400000,
  };
}
