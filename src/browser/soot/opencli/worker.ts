// [INPUT] 仅专用安装的后台，读取 LoreLab、本机连接、用户选择及实际授权
// [OUTPUT] 按需启动本机 OpenCLI，设置页可查看状态或仅重连浏览器
// [ROLE] 不接受网页和侧栏命令，不代理请求参数，不启动总结任务
import { startBridge } from "../../../../vendor/opencli/bridge.js";
import { sootKey } from "../config";
import {
  available,
  bridgeKey,
  messageType,
  optedIn,
  pluginVersion,
  profileKey,
  trusted,
  type BridgeState,
} from "./config";
import { dispatcher } from "./policy";
import { browserScope } from "./scope";

function start() {
  const scope = browserScope();
  try {
    const client = startBridge({
      ...scope,
      version: pluginVersion,
      dispatch: dispatcher(scope.chrome, scope.live),
    });
    return {
      connect: () => client.connect(),
      status: () => client.status(),
      async close() {
        const keys = client.stop();
        await scope.stop();
        await chrome.storage.session.remove(keys);
      },
    };
  } catch (error) {
    void scope.stop();
    throw error;
  }
}
type Client = ReturnType<typeof start>;
let current: Client | undefined;
let pending = Promise.resolve();
function serial<T>(op: () => Promise<T>) {
  const next = pending.then(op, op);
  pending = next.then(
    () => {},
    () => {},
  );
  return next;
}
async function clearAlarms() {
  if (!chrome.alarms) return;
  const tasks = await chrome.alarms.getAll();
  await Promise.all(
    tasks
      .filter(({ name }) => name === "air.opencli.pulse" || name.startsWith("air.opencli.lease:"))
      .map(({ name }) => chrome.alarms.clear(name)),
  );
}
async function reconcile() {
  const allowed = (await optedIn().catch(() => false)) && (await available().catch(() => false));
  if (allowed) {
    current ??= start();
    return current;
  }
  const old = current;
  current = undefined;
  if (old) await old.close();
  await clearAlarms();
}
async function state(client?: Client): Promise<BridgeState> {
  const result: BridgeState = { enabled: !!client, connected: false, busy: false, version: pluginVersion };
  if (!client) return result;
  const probe = await client.status();
  result.busy = probe.busy;
  if (!probe.connected) return result;
  try {
    const status = new URL("http://127.0.0.1:19825/status");
    status.searchParams.set("contextId", probe.contextId);
    const response = await fetch(status, {
      headers: { "X-OpenCLI": "1" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) return result;
    const value = await response.json();
    if (
      client !== current ||
      value?.extensionConnected !== true ||
      value.profileDisconnected ||
      value.contextId !== probe.contextId ||
      value.extensionVersion !== pluginVersion
    )
      return result;
    if (
      value.profiles?.some((p: { contextId?: string }) => p.contextId?.startsWith(probe.contextId + "-dup"))
    ) {
      result.error = "存在同一配置的多个连接，请关闭独立扩展后重新连接。";
      return result;
    }
    result.connected = true;
    if (typeof value.daemonVersion === "string" && /^\d+\.\d+\.\d+$/.test(value.daemonVersion))
      result.daemon = value.daemonVersion;
  } catch {
    /* The daemon can exit between the socket check and status read. */
  }
  return result;
}
async function change(enabled: boolean) {
  if (enabled && !(await available())) throw Error("请先启用 LoreLab、本机连接并允许标签页权限。");
  if (enabled) await chrome.storage.local.set({ [bridgeKey]: true });
  else await chrome.storage.local.remove(bridgeKey);
  const client = await reconcile();
  if (!!client !== enabled || (await optedIn()) !== enabled) throw Error("OpenCLI 设置未生效。");
  return client;
}
let connecting: Promise<BridgeState> | undefined;
async function retry(client: Client) {
  const before = await state(client);
  if (before.connected || before.busy || before.error) return before;
  void client.connect();
  const reply = await chrome.runtime
    .sendNativeMessage("org.volair.air.local_summary", { action: "connect-opencli" })
    .catch(() => null);
  if (client !== current) return state();
  await client.connect();
  const after = await state(client);
  if (!after.connected && !after.error)
    after.error =
      reply?.phase === "ready"
        ? "请核对 OpenCLI 选用的浏览器。"
        : "未连上本机服务，请检查 LoreLab 登记或稍后重试。";
  return after;
}
const refresh = () => void serial(reconcile).catch(() => console.warn("Air 未能恢复 OpenCLI 连接。"));
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes[sootKey] || changes[bridgeKey]) refresh();
});
chrome.permissions.onRemoved.addListener(refresh);
chrome.permissions.onAdded.addListener(refresh);
chrome.runtime.onStartup.addListener(refresh);
chrome.runtime.onInstalled.addListener(refresh);
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== messageType || !trusted(sender)) return;
  if (msg.action === "profile") {
    void serial(async () => {
      if (typeof msg.value !== "string" || !/^[a-z0-9]{8}$/.test(msg.value) || current || (await optedIn()))
        return false;
      if ((await chrome.storage.local.get(profileKey))[profileKey] !== msg.previous) return false;
      await chrome.storage.local.set({ [profileKey]: msg.value });
      return (await chrome.storage.local.get(profileKey))[profileKey] === msg.value;
    }).then(
      (ok) => reply({ ok }),
      () => reply({ ok: false }),
    );
    return true;
  }
  if (
    !["toggle", "status", "retry"].includes(msg.action) ||
    (msg.action === "toggle" && typeof msg.value !== "boolean")
  )
    return;
  const op = msg.action;
  void serial(() => (op === "toggle" ? change(msg.value) : reconcile()))
    .then((client) => {
      if (op !== "retry" || !client) return state(client);
      return (connecting ??= retry(client).finally(() => {
        connecting = undefined;
      }));
    })
    .then(reply, () => reply({ error: "未能完成 OpenCLI 操作，请检查本机连接和授权。" }));
  return true;
});
refresh();
