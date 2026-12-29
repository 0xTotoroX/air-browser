// [INPUT] 专用安装的 LoreLab 设置、用户明确的启用或重连动作
// [OUTPUT] 子开关、本机版本和当前浏览器连接状态
// [ROLE] 连接标识只在停用时由用户核对。页面展示不会启动本机程序
import { ensureAccess } from "../../core/grant";
import { button, el, text, toggle } from "../../ui/controls";
import { bridgeGrants, installed, messageType, optedIn, profileKey, type BridgeState } from "./config";

type Row = (title: string) => HTMLDivElement;
type Commit = (op: () => Promise<unknown>, control?: HTMLInputElement | HTMLButtonElement) => Promise<void>;
const send = async (action: "toggle" | "status" | "retry", value?: boolean): Promise<BridgeState> => {
  const reply = await chrome.runtime.sendMessage({ type: messageType, action, value });
  if (reply?.error || !reply?.version) throw Error(reply?.error || "OpenCLI 没有应答，请重载 Air。");
  return reply;
};

export async function bridgeSettings(host: HTMLElement, row: Row, commit: Commit) {
  if (!installed()) return;
  const label = "OpenCLI 浏览器连接";
  const enabled = await optedIn();
  const root = row(label),
    control = toggle(label, enabled);
  const info = text(
    "p",
    "本机 OpenCLI 通过调试权限读取采集页面，不提供 Cookie 导出。关闭会断开连接，移除组件可撤销权限。",
    "status",
  );
  info.id = "opencli-info";
  control.setAttribute("aria-describedby", info.id);
  control.onchange = () =>
    void commit(async () => {
      const next = control.checked;
      if (next) await ensureAccess(bridgeGrants);
      await send("toggle", next);
    }, control);
  host.append(root, info);
  root.append(control);
  if (!enabled) {
    const details = el("details", { className: "opencli-profile" });
    details.append(el("summary", { text: "沿用原 OpenCLI 浏览器标识" }));
    const current = (await chrome.storage.local.get(profileKey))[profileKey];
    const input = el("input", {
      type: "text",
      className: "zone-input",
      placeholder: "原插件中的 8 位标识",
      attrs: {
        "aria-label": "OpenCLI 浏览器标识",
        maxlength: "8",
        autocomplete: "off",
        spellcheck: "false",
        autocapitalize: "off",
      },
    });
    if (typeof current === "string") input.value = current;
    const save = button("保存 OpenCLI 标识", undefined, "保存标识");
    save.className = "compact";
    save.onclick = () =>
      void commit(async () => {
        const id = input.value.trim();
        if (!/^[a-z0-9]{8}$/.test(id)) throw Error("请输入原插件显示的 8 位小写字母或数字。");
        const result = await chrome.runtime.sendMessage({
          type: messageType,
          action: "profile",
          value: id,
          previous: current,
        });
        if (!result?.ok) throw Error("未能保存标识，请关闭连接后重新核对。");
      }, save);
    details.append(
      el("div", { className: "zone-form" }, [input, save]),
      text("p", "未使用过独立插件可留空。先停用同一标识的旧插件，再开启连接。", "status"),
    );
    host.append(details);
    return;
  }
  const status = text("span", "检查连接中…", "opencli-state");
  status.setAttribute("role", "status");
  const retry = button("重新连接 OpenCLI", undefined, "重新连接");
  root.insertBefore(status, control);
  root.insertBefore(retry, control);
  let pending = false;
  const update = async (manual = false) => {
    if (pending) return;
    pending = true;
    if (manual) {
      retry.disabled = true;
      status.textContent = "正在连接…";
    }
    try {
      const result = await send(manual ? "retry" : "status");
      status.textContent = !result.enabled
        ? "请检查权限"
        : result.connected
          ? (result.busy ? "采集中" : "已连接") + (result.daemon ? " · " + result.daemon : "")
          : "未连接";
      status.title = "浏览器组件 " + result.version;
      retry.textContent = result.connected ? "检查连接" : "重新连接";
      retry.setAttribute("aria-label", result.connected ? "检查 OpenCLI 连接" : "重新连接 OpenCLI");
      if (manual && !result.connected) status.textContent = "尚未连接";
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : "暂时无法检查";
    } finally {
      pending = false;
      retry.disabled = false;
    }
  };
  retry.onclick = () => void update(true);
  const events = new AbortController();
  const visible = () => {
    if (!root.isConnected) {
      events.abort();
      window.clearInterval(timer);
    } else if (!document.hidden) void update();
  };
  const timer = window.setInterval(visible, 5000);
  document.addEventListener("visibilitychange", visible, { signal: events.signal });
  // Opening the socket may finish just after the first status request.
  void update();
  window.setTimeout(() => {
    if (root.isConnected && status.textContent === "未连接") void update();
  }, 1000);
}
