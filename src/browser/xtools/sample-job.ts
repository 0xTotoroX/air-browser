// [INPUT] Air 顶层文档主动发起的分析、X 站点授权和临时回复页的进度
// [OUTPUT] 将本机评分送回原标签，取消、完成、超时或离开时释放临时页
// [ROLE] 只操作本次创建的非活动标签，不复用已打开的个人页面，不读取或转发回复正文
import { catalog, readSite } from "../enhancements/config";
import { handleOf, profileOf } from "./profile";
import { scope } from "./rules";

type Port = chrome.runtime.Port;
type Job = {
  source: Port;
  owner: number;
  user: string;
  worker?: Port;
  id?: number;
  released: boolean;
  done: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
const requests = new Map<number, Job>(),
  workers = new Map<number, Job>();
function userPath(url: string | undefined, user: string) {
  const u = url ? URL.parse(url) : null;
  return (
    u?.origin === "https://x.com" &&
    u.pathname.toLowerCase().replace(/\/$/, "") === "/" + user + "/with_replies"
  );
}
function post(port: Port, data: unknown) {
  try {
    port.postMessage(data);
  } catch {}
}
async function removeWorker(job: Job) {
  const id = job.id;
  if (id == null || job.released) return;
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || tab.active || job.released) return;
  const target = tab.pendingUrl || tab.url;
  // 未授权读取普通站点地址；空白页只在刚创建、还未导航时由本次任务管理。
  if (!target || target === "about:blank" || userPath(target, job.user)) {
    await chrome.tabs.remove(id).catch(() => {});
  }
}
function finish(job: Job, result?: unknown, keep = false) {
  if (job.done) return;
  job.done = true;
  job.released = keep;
  clearTimeout(job.timer);
  if (requests.get(job.owner) === job) requests.delete(job.owner);
  if (job.id != null) workers.delete(job.id);
  if (result) post(job.source, result);
  job.worker?.disconnect();
  void removeWorker(job);
}
function error(job: Job, why: string, keep = false) {
  finish(job, { type: "failed", why }, keep);
}
async function begin(job: Job, sender: chrome.runtime.MessageSender) {
  const url = URL.parse(sender.url || "");
  if (
    !url ||
    url.protocol !== "https:" ||
    !catalog.x.hosts.includes(url.hostname) ||
    (!scope(url.pathname) && !profileOf(url.pathname))
  )
    return error(job, "unsupported");
  if (
    !(await readSite("x")).enabled ||
    !(await chrome.permissions.contains({ origins: ["https://x.com/*"] }))
  )
    return error(job, "disabled");
  const source = await chrome.tabs.get(job.owner);
  if (job.done || !source.active || source.incognito || source.windowId !== sender.tab?.windowId)
    return error(job, "left");
  const tab = await chrome.tabs.create({ active: false, windowId: source.windowId, url: "about:blank" });
  job.id = tab.id;
  if (tab.id == null) return error(job, "unavailable");
  if (job.done) {
    void removeWorker(job);
    return;
  }
  workers.set(tab.id, job);
  if (tab.active) return error(job, "taken", true);
  const fresh = await chrome.tabs.get(tab.id);
  if (job.done) return;
  if (fresh.active) return error(job, "taken", true);
  await chrome.tabs.update(tab.id, { url: "https://x.com/" + job.user + "/with_replies" });
}
function receive(port: Port, id: number, sender: chrome.runtime.MessageSender) {
  const job = workers.get(id);
  if (!job || job.done || job.worker || !userPath(sender.url, job.user) || sender.tab?.active) {
    port.disconnect();
    return;
  }
  job.worker = port;
  port.onDisconnect.addListener(() => {
    if (!job.done) error(job, "unavailable");
  });
  port.onMessage.addListener((message) => {
    if (job.done || job.worker !== port) return;
    if (message?.type === "progress") post(job.source, message);
    else if (message?.type === "done" || message?.type === "failed")
      finish(job, message, message.why === "taken");
  });
  post(port, { type: "sample", user: job.user });
}
export function registerSampling() {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "air.x.request" && port.name !== "air.x.sampler") return;
    const sender = port.sender,
      id = sender?.tab?.id;
    if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || id == null || sender.tab?.incognito) {
      port.disconnect();
      return;
    }
    if (port.name === "air.x.sampler") {
      receive(port, id, sender);
      return;
    }
    let job: Job | undefined;
    port.onDisconnect.addListener(() => {
      if (job) finish(job);
    });
    port.onMessage.addListener((msg) => {
      if (job) return;
      const user = typeof msg?.user === "string" ? handleOf(msg.user) : undefined;
      if (!user || profileOf("/" + user) !== user) {
        post(port, { type: "failed", why: "unsupported" });
        return;
      }
      const old = requests.get(id);
      if (old) finish(old, { type: "failed", why: "left" });
      const task: Job = { source: port, owner: id, user, released: false, done: false };
      job = task;
      requests.set(id, task);
      task.timer = setTimeout(() => error(task, "timeout"), 28000);
      void begin(task, sender).catch(() => error(task, "unavailable"));
    });
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    const job = workers.get(tabId);
    if (job) error(job, "taken", true);
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    const job = workers.get(id);
    if (job && change.url && change.url !== "about:blank" && !userPath(change.url, job.user))
      error(job, "redirect", true);
  });
  chrome.tabs.onRemoved.addListener((id) => {
    const source = requests.get(id),
      worker = workers.get(id);
    if (source) finish(source);
    if (worker) error(worker, "left", true);
  });
}
