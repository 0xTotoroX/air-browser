// [INPUT] 本机 OpenCLI 发给当前配置的命令
// [OUTPUT] 站点适配器及 Soota 自建播放页可用的有限操作
// [ROLE] 浏览器管理、任意绑定和 Cookie 导出不作为 LoreLab 的通用入口
type Command = {
  id: string;
  action: string;
  code?: string;
  pattern?: string;
  surface?: string;
  session?: string;
  contextId?: string;
  windowMode?: "background" | "foreground";
  url?: string;
  chromeMethod?: string;
  chromeArgs?: unknown[];
  page?: string;
  bindTabId?: number;
  bindUrl?: string;
  op?: string;
  deadlineAt?: number;
};
type Result = { id: string; ok: boolean; data?: unknown; error?: string; errorCode?: string };
type Execute = (cmd: Command) => Promise<Result>;

const actions = new Set([
  "navigate",
  "exec",
  "tabs",
  "close-window",
  "close-owned-tab",
  "finish",
  "network-capture-start",
  "network-capture-read",
  "frames",
]);
const adapter = /^site:[a-zA-Z0-9_-]+(?::[a-z0-9-]{1,64})?$/;
const playback = /^soota-captions-[a-f0-9]{16}$/;
const netdisk = /^soota-baidu-[a-f0-9]{16}$/;
const marker = "data:text/html,<title>";
function denied(id: string): Result {
  return { id, ok: false, errorCode: "air_scope", error: "This action is outside the LoreLab bridge." };
}
export function allowed(cmd: Command) {
  if (cmd.action === "sessions") return true;
  if (!cmd.session || !actions.has(cmd.action)) return false;
  if (
    cmd.action === "exec" &&
    (typeof cmd.code !== "string" || /\bcookieStore\b|[.\[]\s*["']?cookies?\b/i.test(cmd.code))
  )
    return false;
  if (
    cmd.action.startsWith("network-capture-") &&
    (cmd.surface !== "browser" ||
      !playback.test(cmd.session) ||
      (cmd.action === "network-capture-start" && !cmd.pattern?.trim()))
  )
    return false;
  const site = cmd.surface === "adapter" && adapter.test(cmd.session);
  const media = cmd.surface === "browser" && (playback.test(cmd.session) || netdisk.test(cmd.session));
  if (!site && !media) return false;
  if (cmd.action === "tabs" && !["list", "new", "new-fresh", "close", "select"].includes(cmd.op || ""))
    return false;
  if (cmd.url != null) {
    const url = URL.parse(cmd.url);
    if (!url || url.protocol !== "https:" || url.username || url.password) return false;
    if (media && !/^(?:[\w-]+\.)*(?:baidu\.com|qq\.com|iqiyi\.com|youku\.com)$/.test(url.hostname))
      return false;
  }
  return true;
}

// Soota uses native mute before navigating. Bind only the temporary tab we saw it
// create, never whichever personal page happens to be focused when the reply lands.
export function dispatcher(api: typeof chrome, live: () => boolean) {
  const players = new Map<number, { session: string; url: string; target?: string }>();
  api.tabs.onRemoved.addListener((id) => players.delete(id));
  async function native(cmd: Command): Promise<Result> {
    const { id, chromeMethod: method, chromeArgs: args = [] } = cmd;
    if (!Array.isArray(args) || !live()) return denied(id);
    const ok = (data: unknown) => ({ id, ok: true, data });
    if (method === "tabs.query") {
      const [active] = await api.tabs.query({ active: true, lastFocusedWindow: true });
      return ok(active && !active.incognito ? [{ windowId: active.windowId }] : []);
    }
    if (method === "tabs.create") {
      const input = args[0] as chrome.tabs.CreateProperties;
      const url = input?.url;
      const session = url?.slice(marker.length, -8);
      if (
        !session ||
        !playback.test(session) ||
        url !== marker + session + "</title>" ||
        !Number.isInteger(input.windowId)
      )
        return denied(id);
      const win = await api.windows.get(input.windowId!);
      if (win.incognito || win.type !== "normal") return denied(id);
      const created = await api.tabs.create({ windowId: win.id, url, active: true });
      if (created.id === undefined) return denied(id);
      players.set(created.id, { session, url });
      return ok({ id: created.id });
    }
    const tabId = args[0] as number;
    const player = players.get(tabId);
    if (!player) return denied(id);
    const tab = await api.tabs.get(tabId);
    const here = tab.pendingUrl || tab.url;
    if (tab.incognito || (here !== player.url && (!player.target || here !== player.target)))
      return denied(id);
    if (method === "tabs.get") return ok({ url: tab.url, mutedInfo: tab.mutedInfo });
    if (method === "tabs.update" && (args[1] as chrome.tabs.UpdateProperties)?.muted === true) {
      const result = await api.tabs.update(tabId, { muted: true });
      return ok({ mutedInfo: result?.mutedInfo });
    }
    if (method === "tabs.remove") {
      await api.tabs.remove(tabId);
      players.delete(tabId);
      return ok(null);
    }
    return denied(id);
  }
  return async (cmd: Command, context: string, execute: Execute): Promise<Result> => {
    if (
      !live() ||
      !cmd.id ||
      (cmd.contextId && cmd.contextId !== context) ||
      (cmd.deadlineAt && cmd.deadlineAt <= Date.now())
    )
      return denied(cmd.id);
    if (cmd.action === "chrome-call" && cmd.surface === "browser") return native(cmd);
    if (cmd.surface === "browser" && cmd.session && playback.test(cmd.session)) {
      const selected = [...players].find(([, p]) => p.session === cmd.session);
      if (cmd.action === "bind") {
        if (!selected || cmd.page || cmd.url || cmd.bindUrl || cmd.bindTabId !== undefined)
          return denied(cmd.id);
        const [id, p] = selected;
        const t = await api.tabs.get(id);
        if (!t.mutedInfo?.muted || t.url !== p.url || t.pendingUrl || t.incognito) return denied(cmd.id);
        return execute({ ...cmd, bindTabId: id });
      }
      if (selected && cmd.action === "navigate" && allowed(cmd)) selected[1].target = cmd.url;
    }
    if (!allowed(cmd)) return denied(cmd.id);
    return execute({ ...cmd, windowMode: "background" });
  };
}
