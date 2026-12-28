// [INPUT] 合成的网页工具设置、网站名称和响应状态
// [OUTPUT] 生产开关、图标、按钮与错误提示的离线交互
// [ROLE] 仅复现设置行外层和授权响应，无扩展 API
// [PROTOCOL] 与 options/index.ts 的开关、授权及失败恢复保持一致
import { button, el, icon, showError, dismiss, text, toggle } from "../../src/browser/ui/controls";

import { tool, site as siteExample } from "../fixtures/options.mjs";

const { id, state, props } = (window as Window & typeof globalThis & {
  demo: { id: string; state: string; props: { title: string; enabled: boolean; site: string } };
}).demo;
const panel = document.getElementById("root")!;
panel.id = "panel";
const notice = el("div", { id: "notice", attrs: { role: "alert" } });
notice.hidden = true;
const row = el("div", { className: "line" });
const caption = el("div", { className: "caption" });
const heading = text("h2", "");
panel.append(heading, row, notice);
function pending(control: HTMLInputElement | HTMLButtonElement, busy: boolean) {
  control.disabled = busy;
  row.classList.toggle("pending", busy);
  if (busy) control.setAttribute("aria-busy", "true");
  else control.removeAttribute("aria-busy");
}

if (id === "toggle") {
  const title = props.title.trim() || tool.title;
  heading.textContent = "网页工具";
  row.dataset.tool = "reader";
  const control = toggle(title, props.enabled);
  caption.append(text("strong", title));
  row.append(icon("reader"), caption, control);
  pending(control, state === "pending");
  if (state === "failed") showError(new Error(tool.failure));
  control.onchange = () => {
    dismiss();
    pending(control, true);
    setTimeout(() => {
      pending(control, false);
      control.focus();
    }, 500);
  };
} else {
  const site = props.site.trim() || siteExample.name;
  const action = button("授权本站");
  caption.append(text("strong", site));
  row.append(caption, action);
  const render = (allowed: boolean) => {
    heading.textContent = allowed ? "浏览器已授权" : "标签页休眠";
    const label = allowed ? "撤销权限" : "授权本站";
    action.className = allowed ? "subtle revoke" : "subtle";
    action.setAttribute("aria-label", label);
    action.title = label;
    action.textContent = label;
    action.onclick = () => {
      dismiss();
      pending(action, true);
      setTimeout(() => {
        pending(action, false);
        render(!allowed);
        action.focus();
      }, 500);
    };
  };
  render(state === "allowed");
  if (state === "denied") showError(new Error(siteExample.failure));
  pending(action, state === "pending");
}
