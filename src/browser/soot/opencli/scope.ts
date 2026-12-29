// [INPUT] 原版桥接实际用到的浏览器接口和当前授权生命周期
// [OUTPUT] 独立事件监听、临时调试连接和可释放的定时器
// [ROLE] 不改变全局 chrome、console 或其他 Air 功能的监听器
type EventSource = { addListener: (fn: Listener) => void; removeListener: (fn: Listener) => void };
type Listener = (...args: unknown[]) => unknown;
type Target = chrome.debugger.Debuggee;

export function browserScope() {
  let active = true;
  const listeners = new Map<EventSource, Map<Listener, Listener>>();
  const attached = new Map<string, Target>();
  const live = () => active;
  function event(source: EventSource) {
    let handlers = listeners.get(source);
    if (!handlers) listeners.set(source, (handlers = new Map()));
    const list = handlers;
    return {
      addListener(fn: Listener) {
        if (!active || list.has(fn)) return;
        const listener = (...args: unknown[]) => active && fn(...args);
        source.addListener(listener);
        list.set(fn, listener);
      },
      removeListener(fn: Listener) {
        const callback = list.get(fn);
        if (callback) source.removeListener(callback);
        list.delete(fn);
      },
    };
  }
  function namespace<T extends object>(owner: T, names: string[]): T {
    const api: Record<string, unknown> = {};
    for (const name of names) {
      const member = Reflect.get(owner, name);
      if (name.startsWith("on") && member) api[name] = event(member as EventSource);
      else if (typeof member === "function")
        api[name] = (...args: unknown[]) =>
          active ? Reflect.apply(member, owner, args) : Promise.reject(Error("OpenCLI 已关闭"));
      else api[name] = member;
    }
    return api as T;
  }
  const targetKey = (t: Target) => (t.tabId !== undefined ? "tab:" + t.tabId : "target:" + t.targetId);
  const debug = namespace(chrome.debugger, ["onEvent", "onDetach", "getTargets", "sendCommand"]);
  debug.attach = async (t: Target, v: string) => {
    if (!active) throw Error("OpenCLI 已关闭");
    await chrome.debugger.attach(t, v);
    if (!active) {
      await chrome.debugger.detach(t).catch(() => {});
      throw Error("OpenCLI 已关闭");
    }
    attached.set(targetKey(t), t);
  };
  debug.detach = async (t: Target) => {
    if (!active) return;
    await chrome.debugger.detach(t);
    attached.delete(targetKey(t));
  };
  debug.onDetach.addListener((t) => {
    attached.delete(targetKey(t));
  });
  const api = {
    debugger: debug,
    tabs: namespace(chrome.tabs, [
      "create",
      "get",
      "group",
      "move",
      "query",
      "remove",
      "ungroup",
      "update",
      "onCreated",
      "onRemoved",
      "onUpdated",
    ]),
    windows: namespace(chrome.windows, ["create", "get", "update", "onRemoved"]),
    tabGroups: namespace(chrome.tabGroups, ["get", "update", "TAB_GROUP_ID_NONE"]),
    alarms: namespace(chrome.alarms, ["create", "clear", "onAlarm"]),
    runtime: {
      getURL: chrome.runtime.getURL.bind(chrome.runtime),
      getPlatformInfo: chrome.runtime.getPlatformInfo.bind(chrome.runtime),
    },
    storage: {
      local: namespace(chrome.storage.local, ["get", "set", "remove"]),
      session: namespace(chrome.storage.session, ["get", "set", "remove"]),
    },
  } as typeof chrome;
  async function stop() {
    active = false;
    for (const [source, list] of listeners) {
      for (const callback of list.values()) source.removeListener(callback);
      list.clear();
    }
    listeners.clear();
    await Promise.allSettled([...attached.values()].map((t) => chrome.debugger.detach(t)));
    attached.clear();
  }
  return { chrome: api, live, stop };
}
