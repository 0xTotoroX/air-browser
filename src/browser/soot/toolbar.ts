// [INPUT] 当前网页和 Air 网页工具面板内的真实点击
// [OUTPUT] 将总结和对话操作交给已安装的 LoreLab 组件
// [ROLE] 面板只传用户意图，不接触正文、字幕和对话内容
import { button, el } from "../ui/controls";
import { type PanelAction } from "./config";

export function summaryTools(local: boolean, close: () => void, error: (e: unknown) => void) {
  const group = el("section", { className: "soot-tools", attrs: { "aria-label": "LoreLab" } });
  const actions = el("div", { className: "soot-actions" });
  const labels: Partial<Record<PanelAction, string>> = {
    summarize: "智能总结",
    chat: "打开 Gemini",
    local: "本地总结",
    "new-chat": "新建对话",
  };
  for (const [action, label] of Object.entries(labels)) {
    if (action === "local" && !local) continue;
    const btn = button(label, undefined, label);
    btn.onclick = async (event) => {
      if (!event.isTrusted || btn.disabled) return;
      btn.disabled = true;
      try {
        const response = await chrome.runtime.sendMessage({ type: "PAGE_PANEL_ACTION", action });
        if (!response?.ok) throw Error(response?.message || "请检查 LoreLab 权限");
        close();
      } catch (e) {
        error(e);
      } finally {
        btn.disabled = false;
      }
    };
    actions.append(btn);
  }
  group.append(actions);
  return group;
}
