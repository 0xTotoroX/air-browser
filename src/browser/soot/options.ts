// [INPUT] Air 选项页、LoreLab 状态与用户的开关操作
// [OUTPUT] 显示、视频封面、本机连接、OpenCLI 和字幕转交的独立选择
// [ROLE] 权限只随主动启用申请，保留原扩展安装与所有数据
import { bridgeSettings } from "./opencli/options";
import { ensureAccess } from "../core/grant";
import { button, el, text, toggle } from "../ui/controls";
import {
  bundled,
  captionsKey,
  frameScript,
  grants,
  hostPermission,
  pageScript,
  readSoot,
  type SootSettings,
} from "./config";

type Commit = (op: () => Promise<unknown>, control?: HTMLInputElement | HTMLButtonElement) => Promise<void>;
async function edit(key: keyof SootSettings, value: boolean) {
  const ask = key === "enabled" ? grants : key === "local" ? hostPermission : null;
  if (value && ask) await ensureAccess(ask);
  const result = await chrome.runtime.sendMessage({ type: "air.summary.edit", key, value });
  if (!result?.ok) throw Error(result?.error || "组件没有应答，请重载 Air 后重试");
}

export async function summarySettings(row: (title: string) => HTMLDivElement, commit: Commit) {
  const host = el("section", { className: "summary-settings" });
  if (!bundled()) {
    host.append(
      text("p", "此安装未包含 LoreLab 组件。", "status"),
      el("a", {
        text: "查看安装说明",
        className: "compact",
        attrs: { href: "https://github.com/0xTotoroX/air-browser#lorelab", target: "_blank", rel: "noopener" },
      }),
    );
    return host;
  }
  const cfg = await readSoot();
  function line(title: string, checked: boolean, save: (on: boolean) => Promise<unknown>) {
    const item = row(title);
    const control = toggle(title, checked);
    control.onchange = () => void commit(() => save(control.checked), control);
    item.append(control);
    host.append(item);
  }
  line("启用 LoreLab", cfg.enabled, (on) => edit("enabled", on));
  if (!cfg.enabled) {
    host.append(
      text("p", "启用后可用 Air 的快捷入口打开总结、对话和引用。主动总结或发送引用时才会传递资料。", "status"),
    );
    return host;
  }
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [pageScript, frameScript] });
  if (scripts.length !== 2 || !(await chrome.permissions.contains(grants)))
    host.append(text("p", "尚未生效，请检查网页和侧栏权限后重新开启。", "website-error"));
  const stored = await chrome.storage.local.get(captionsKey);
  const shortcut = row("总结当前网页或视频");
  shortcut.append(text("span", navigator.platform.startsWith("Mac") ? "⌥ ⇧ Y" : "Alt + Shift + Y", "soot-key"));
  host.append(shortcut);
  line("在 YouTube 和 B 站视频封面显示", cfg.covers, (on) => edit("covers", on));
  line("本机 LoreLab 连接", cfg.local, (on) => edit("local", on));
  if (cfg.local) {
    const inspect = button("检查本机连接", undefined, "检查连接");
    const native = host.lastElementChild!;
    native.insertBefore(inspect, native.lastElementChild);
    inspect.onclick = async () => {
      inspect.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: "air.summary.inspect" });
        inspect.textContent = result?.ready ? (result.summary ? "已连接" : "仅字幕") : "未连接，重试";
      } catch {
        inspect.textContent = "未连接，重试";
      } finally {
        inspect.disabled = false;
      }
    };
    await bridgeSettings(host,row,commit);
    line("允许把 B 站字幕发给 Gemini", stored[captionsKey] === true, (on) =>
      on ? chrome.storage.local.set({ [captionsKey]: true }) : chrome.storage.local.remove(captionsKey),
    );
    host.append(
      text(
        "p",
        "本地总结通过本机 Codex 将正文或字幕发送给模型服务。B 站字幕只在主动总结或引用时交给 Gemini。",
        "status",
      ),
    );
  } else host.append(text("p", "本地总结和 B 站字幕需要单独登记的本机连接。", "status"));
  const actions = row("小煤球快捷操作");
  actions.append(el("a", { className: "compact", text: "设置", attrs: { href: "#keys" } }));
  host.append(actions);
  return host;
}
