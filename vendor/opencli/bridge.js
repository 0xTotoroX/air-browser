// OpenCLI Browser Bridge 1.0.29, jackwener/OpenCLI v2.2.0. Apache-2.0 (see LICENSE).
// Modified for Air: isolate activation, narrow the command boundary, stop on revocation,
// remove global log forwarding, and keep private status local to the settings page.
// [INPUT] A disposable browser scope, its lifetime and the approved local adapter policy.
// [OUTPUT] A single bridge instance with explicit reconnect, status and shutdown.
// [ROLE] Vendored release. See NOTICE.txt for the source revision and porting notes.
export function startBridge({chrome, live, dispatch, version}) {
const silent = (..._args) => {};
const console = {log:silent, warn:silent, error:silent, debug:silent, info:silent};
const DAEMON_PORT = 19825;
const DAEMON_HOST = "127.0.0.1";
const DAEMON_WS_URL = `ws://${DAEMON_HOST}:${DAEMON_PORT}/ext`;
const DAEMON_PING_URL = `http://${DAEMON_HOST}:${DAEMON_PORT}/ping`;
class CommandFailure extends Error {
  constructor(code, message, hint) {
    super(message);
    this.code = code;
    this.hint = hint;
    this.name = "CommandFailure";
  }
}

function markerKey(role) {
  return `opencli_idle_${role}_v1`;
}
const PAGE = "opencli/idle.html";
async function idlePlaceholderUrl(role) {
  const key = markerKey(role);
  const data = await chrome.storage.local.get(key);
  const token = data[key];
  return typeof token === "string" && /^[a-f0-9-]{36}$/.test(token) ? `${chrome.runtime.getURL(PAGE)}#${token}` : null;
}
async function parkIdleTab(role, tabId, windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  if (tabs.length !== 1 || tabs[0].id !== tabId || tabs[0].incognito || tabs[0].pendingUrl) return null;
  const token = crypto.randomUUID();
  await chrome.storage.local.set({ [markerKey(role)]: token });
  return `${chrome.runtime.getURL(PAGE)}#${token}`;
}
async function consumeIdlePlaceholder(role, tab, windowId, expectedGroupId = null) {
  const url = await idlePlaceholderUrl(role);
  if (!url || tab.url !== url || tab.pendingUrl || tab.windowId !== windowId || tab.incognito) {
    throw new Error("Idle OpenCLI tab changed or is being navigated; retry the command.");
  }
  const idle = await inspectIdleWindow(url, role, /* @__PURE__ */ new Set(), expectedGroupId !== null);
  if (!idle || idle.windowId !== windowId || idle.tabId !== tab.id || idle.groupId !== expectedGroupId) {
    throw new Error("Idle OpenCLI tab changed before reuse. Retry the command.");
  }
  await chrome.storage.local.remove(markerKey(role));
}
async function findIdleWindow(role, reservedTabs, allowGroups = true) {
  const url = await idlePlaceholderUrl(role);
  return url ? inspectIdleWindow(url, role, reservedTabs, allowGroups) : null;
}
async function inspectIdleWindow(url, role, reservedTabs, allowGroups) {
  const tabs = (await chrome.tabs.query({})).filter((tab2) => tab2.url === url || tab2.pendingUrl === url);
  if (tabs.length !== 1) return null;
  const tab = tabs[0];
  if (tab.id === void 0 || tab.pendingUrl || reservedTabs.has(tab.id) || tab.incognito) return null;
  const window = await chrome.windows.get(tab.windowId);
  if (window.incognito || window.type !== "normal") return null;
  const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
  if (windowTabs.length !== 1 || windowTabs[0].id !== tab.id || windowTabs[0].incognito || windowTabs[0].url !== url || windowTabs[0].pendingUrl) return null;
  let groupId = null;
  const current = windowTabs[0];
  if (current.groupId !== void 0 && current.groupId !== -1) {
    if (role === "automation" || !allowGroups) return null;
    const group = await chrome.tabGroups.get(current.groupId);
    if (group.windowId !== tab.windowId) return null;
    groupId = group.id;
  }
  return { windowId: tab.windowId, tabId: tab.id, groupId };
}

const attached = /* @__PURE__ */ new Map();
const CONSOLE_BUFFER_LIMIT = 200;
const openDialogs = /* @__PURE__ */ new Map();
const consoleBuffers = /* @__PURE__ */ new Map();
const tabFrameContexts = /* @__PURE__ */ new Map();
const frameTargets = /* @__PURE__ */ new Map();
const frameTargetKeys = /* @__PURE__ */ new Map();
let frameTargetCleanupRegistered = false;
function resolveTabIdFromDebuggee(source) {
  if (typeof source.tabId === "number") return source.tabId;
  const targetId = source.targetId;
  if (typeof targetId === "string" && targetId) {
    const key = frameTargetKeys.get(targetId);
    if (key) {
      const colon = key.indexOf(":");
      const parsed = Number(colon >= 0 ? key.slice(0, colon) : key);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return void 0;
}
function normalizeCdpTimestamp(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.round(raw * 1e3) : Math.round(raw);
  }
  return Date.now();
}
function formatRemoteObject(arg) {
  if (!arg || typeof arg !== "object") return "";
  if (typeof arg.value === "string") return arg.value;
  if (arg.value !== void 0) {
    if (arg.value === null) return "null";
    if (typeof arg.value === "object") {
      try {
        return JSON.stringify(arg.value);
      } catch {
        return String(arg.value);
      }
    }
    return String(arg.value);
  }
  if (typeof arg.unserializableValue === "string") return arg.unserializableValue;
  const preview = arg.preview;
  if (preview && Array.isArray(preview.properties) && preview.properties.length > 0) {
    if (preview.subtype === "array") {
      return `[${preview.properties.map((p) => p.value ?? "").join(", ")}]`;
    }
    return `{${preview.properties.map((p) => `${p.name ?? ""}: ${p.value ?? ""}`).join(", ")}}`;
  }
  if (typeof arg.description === "string") return arg.description;
  if (arg.type === "undefined") return "undefined";
  return "";
}
function pushConsoleMessage(tabId, entry) {
  let buf = consoleBuffers.get(tabId);
  if (!buf) {
    buf = [];
    consoleBuffers.set(tabId, buf);
  }
  buf.push(entry);
  if (buf.length > CONSOLE_BUFFER_LIMIT) {
    buf.splice(0, buf.length - CONSOLE_BUFFER_LIMIT);
  }
}
const CDP_RESPONSE_BODY_CAPTURE_LIMIT = 8 * 1024 * 1024;
const CDP_REQUEST_BODY_CAPTURE_LIMIT = 1 * 1024 * 1024;
const networkCaptures = /* @__PURE__ */ new Map();
const CDP_COMMAND_TIMEOUT_MS = 6e4;
const CDP_PROBE_TIMEOUT_MS = 2e3;
async function sendDebuggerCommand(target, method, params, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
  const tabId = resolveTabIdFromDebuggee(target);
  const needsPage = method === "Runtime.evaluate" || method === "Runtime.callFunctionOn" || method === "DOM.setFileInputFiles" || method === "Page.captureScreenshot" || method.startsWith("Input.");
  const signal = tabId && needsPage ? attached.get(tabId)?.signal : void 0;
  if (signal?.aborted) throw new CommandFailure(
    "javascript_dialog_open",
    `JavaScript dialog is open on tab ${tabId}.`,
    "Handle the dialog in the browser or use browser dialog accept or dismiss for this session."
  );
  let timer;
  let interrupted;
  try {
    return await new Promise((resolve, reject) => {
      if (signal) {
        interrupted = () => reject(new CommandFailure(
          "command_result_unknown",
          "A native dialog interrupted the command. Its outcome is unknown.",
          "Resolve the dialog on the same tab and verify the page state before retrying."
        ));
        signal.addEventListener("abort", interrupted, { once: true });
      }
      timer = setTimeout(() => reject(new Error(
        `CDP command ${method} timed out after ${Math.round(timeoutMs / 1e3)}s — the page may be blocked by a native dialog (alert/confirm/print)`
      )), timeoutMs);
      const request = params === void 0 ? chrome.debugger.sendCommand(target, method) : chrome.debugger.sendCommand(target, method, params);
      request.then(resolve, reject);
    });
  } catch (error) {
    if (method === "Runtime.evaluate" && error instanceof Error && /Execution context was destroyed/i.test(error.message)) {
      throw new CommandFailure(
        "command_result_unknown",
        "The execution context was destroyed during evaluation.",
        "Verify the result on the page before trying again."
      );
    }
    throw error;
  } finally {
    if (timer !== void 0) clearTimeout(timer);
    if (interrupted) signal?.removeEventListener("abort", interrupted);
  }
}
function isDebuggableUrl$1(url) {
  if (!url) return true;
  return url.startsWith("http://") || url.startsWith("https://") || url === "about:blank" || url.startsWith("data:");
}
async function checkAttachTarget(tabId) {
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    attached.delete(tabId);
    throw new Error(`Tab ${tabId} no longer exists`);
  }
  if (tab.discarded || tab.status === "unloaded") {
    attached.delete(tabId);
    throw new CommandFailure(
      "tab_discarded",
      "Chrome unloaded the selected tab.",
      "Activate the tab in Chrome, wait for it to load and verify its contents before retrying."
    );
  }
  if (!isDebuggableUrl$1(tab.url)) {
    attached.delete(tabId);
    throw new CommandFailure(
      "attach_restricted",
      "Chrome does not allow debugging this tab.",
      "Select a regular web page and check the tab identity."
    );
  }
}
async function ensureAttached(tabId, aggressiveRetry = false) {
  await checkAttachTarget(tabId);
  if (attached.has(tabId)) {
    if (attached.get(tabId)?.signal.aborted) return;
    try {
      await sendDebuggerCommand({ tabId }, "Runtime.evaluate", {
        expression: "1",
        returnByValue: true
      }, CDP_PROBE_TIMEOUT_MS);
      return;
    } catch {
      if (attached.get(tabId)?.signal.aborted) return;
      attached.delete(tabId);
    }
  }
  const MAX_ATTACH_RETRIES = aggressiveRetry ? 5 : 2;
  const RETRY_DELAY_MS = aggressiveRetry ? 1500 : 500;
  let lastError = "";
  const preservedNetworkCapture = networkCaptures.get(tabId);
  const preservedConsoleBuffer = consoleBuffers.get(tabId);
  for (let attempt = 1; attempt <= MAX_ATTACH_RETRIES; attempt++) {
    try {
      try {
        await chrome.debugger.detach({ tabId });
      } catch {
      }
      await chrome.debugger.attach({ tabId }, "1.3");
      lastError = "";
      break;
    } catch (e) {
      lastError = (e instanceof Error ? e.message : String(e)) || "Chrome rejected the attachment";
      if (lastError.includes("Cannot access a chrome-extension:// URL")) {
        throw new CommandFailure(
          "attach_restricted",
          "Chrome refused debugger access to an extension resource on this tab.",
          "Verify the intended web tab in Chrome. If this persists on a normal page, report the Chrome and Bridge versions."
        );
      }
      if (attempt < MAX_ATTACH_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        await checkAttachTarget(tabId);
      }
    }
  }
  if (lastError) throw new Error(`attach failed: ${lastError}`);
  attached.set(tabId, new AbortController());
  await sendDebuggerCommand({ tabId }, "Page.enable", void 0, CDP_PROBE_TIMEOUT_MS).catch(() => {
  });
  try {
    await sendDebuggerCommand({ tabId }, "Runtime.enable");
  } catch {
  }
  if (preservedConsoleBuffer) {
    const fresh = consoleBuffers.get(tabId) ?? [];
    const combined = [...preservedConsoleBuffer, ...fresh];
    consoleBuffers.set(
      tabId,
      combined.length > CONSOLE_BUFFER_LIMIT ? combined.slice(combined.length - CONSOLE_BUFFER_LIMIT) : combined
    );
  }
  if (preservedNetworkCapture) {
    try {
      await sendDebuggerCommand({ tabId }, "Network.enable");
      networkCaptures.set(tabId, preservedNetworkCapture);
    } catch {
    }
  }
}
function remainingBudget(expiresAt) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) throw new CommandFailure("command_expired", "Command expired before dispatch.");
  return remaining;
}
async function evaluate(tabId, expression, aggressiveRetry = false, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
  try {
    const expiresAt = Date.now() + timeoutMs;
    await ensureAttached(tabId, aggressiveRetry);
    const result = await sendDebuggerCommand({ tabId }, "Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, remainingBudget(expiresAt));
    if (result.exceptionDetails) {
      const errMsg = result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Eval error";
      throw new CommandFailure("evaluation_failed", errMsg);
    }
    return result.result?.value;
  } catch (e) {
    if (e instanceof CommandFailure) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("Detached") || msg.includes("Debugger is not attached") || msg.includes("Target closed")) {
      attached.delete(tabId);
    }
    throw e;
  }
}
const evaluateAsync = evaluate;
function frameTargetKey(tabId, frameId) {
  return `${tabId}:${frameId}`;
}
function registerFrameTargetCleanup() {
  if (frameTargetCleanupRegistered) return;
  frameTargetCleanupRegistered = true;
  chrome.debugger.onEvent.addListener((_source, method, params) => {
    if (method === "Target.detachedFromTarget") {
      const targetId = String(params?.targetId || "");
      clearFrameTarget(targetId);
    }
  });
}
function clearFrameTarget(targetId) {
  if (!targetId) return;
  const key = frameTargetKeys.get(targetId);
  if (key) {
    frameTargets.delete(key);
    const colon = key.indexOf(":");
    const parentTabId = Number(colon >= 0 ? key.slice(0, colon) : key);
    if (Number.isFinite(parentTabId) && openDialogs.get(parentTabId)?.targetId === targetId) {
      openDialogs.delete(parentTabId);
      if (attached.get(parentTabId)?.signal.aborted) attached.set(parentTabId, new AbortController());
    }
  }
  frameTargetKeys.delete(targetId);
}
async function getIframeTargets(tabId) {
  const targets = await chrome.debugger.getTargets();
  return targets.filter((candidate) => candidate.tabId === tabId && (candidate.type === "iframe" || candidate.type === "other")).map((candidate) => ({
    targetId: String(candidate.id || ""),
    url: String(candidate.url || ""),
    name: String(candidate.title || "")
  })).filter((candidate) => candidate.targetId);
}
async function ensureFrameTarget(tabId, frameId, aggressiveRetry = false, targetUrl) {
  registerFrameTargetCleanup();
  await ensureAttached(tabId, aggressiveRetry);
  const key = frameTargetKey(tabId, frameId);
  const existing = frameTargets.get(key);
  if (existing) return existing;
  const targetId = await resolveFrameTargetId(tabId, frameId, targetUrl);
  try {
    await chrome.debugger.attach({ targetId }, "1.3");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("Another debugger is already attached")) throw err;
  }
  frameTargets.set(key, targetId);
  frameTargetKeys.set(targetId, key);
  await sendDebuggerCommand({ targetId }, "Page.enable", void 0, CDP_PROBE_TIMEOUT_MS).catch(() => {
  });
  return targetId;
}
async function resolveFrameTargetId(tabId, frameId, targetUrl) {
  const targets = await getIframeTargets(tabId);
  const match = targets.find((candidate) => candidate.targetId === frameId);
  if (match) return match.targetId;
  const candidates = targets.map((target) => `${target.targetId} ${target.url}`).join("; ");
  throw new Error(`No iframe target found for frame ${frameId}${targetUrl ? ` (${targetUrl})` : ""}. Candidates: ${candidates || "none"}`);
}
async function sendCommandInFrameTarget(tabId, frameId, method, params = {}, aggressiveRetry = false, timeoutMs = CDP_COMMAND_TIMEOUT_MS, targetUrl) {
  const expiresAt = Date.now() + timeoutMs;
  const targetId = await ensureFrameTarget(tabId, frameId, aggressiveRetry, targetUrl);
  const target = { targetId };
  return sendDebuggerCommand(target, method, params, remainingBudget(expiresAt));
}
async function insertText(tabId, text, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
  const expiresAt = Date.now() + timeoutMs;
  await ensureAttached(tabId);
  await sendDebuggerCommand({ tabId }, "Input.insertText", { text }, remainingBudget(expiresAt));
}
function registerFrameTracking() {
  registerFrameTargetCleanup();
  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tabId = source.tabId;
    if (!tabId) return;
    if (method === "Runtime.executionContextCreated") {
      const context = params.context;
      if (!context?.auxData?.frameId || context.auxData.isDefault !== true) return;
      const frameId = context.auxData.frameId;
      if (!tabFrameContexts.has(tabId)) {
        tabFrameContexts.set(tabId, /* @__PURE__ */ new Map());
      }
      tabFrameContexts.get(tabId).set(frameId, context.id);
    }
    if (method === "Runtime.executionContextDestroyed") {
      const ctxId = params.executionContextId;
      const contexts = tabFrameContexts.get(tabId);
      if (contexts) {
        for (const [fid, cid] of contexts) {
          if (cid === ctxId) {
            contexts.delete(fid);
            break;
          }
        }
      }
    }
    if (method === "Runtime.executionContextsCleared") {
      tabFrameContexts.delete(tabId);
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    tabFrameContexts.delete(tabId);
  });
}
async function getFrameTree(tabId) {
  await ensureAttached(tabId);
  return sendDebuggerCommand({ tabId }, "Page.getFrameTree");
}
async function evaluateInFrame(tabId, expression, frameId, aggressiveRetry = false, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
  const expiresAt = Date.now() + timeoutMs;
  await ensureAttached(tabId, aggressiveRetry);
  await sendDebuggerCommand({ tabId }, "Runtime.enable", void 0, remainingBudget(expiresAt)).catch(() => {
  });
  const contexts = tabFrameContexts.get(tabId);
  const contextId = contexts?.get(frameId);
  if (contextId !== void 0) {
    try {
      const result2 = await sendDebuggerCommand({ tabId }, "Runtime.evaluate", {
        expression,
        contextId,
        returnByValue: true,
        awaitPromise: true
      }, remainingBudget(expiresAt));
      if (result2.exceptionDetails) {
        const errMsg = result2.exceptionDetails.exception?.description || result2.exceptionDetails.text || "Eval error";
        throw new CommandFailure("evaluation_failed", errMsg);
      }
      return result2.result?.value;
    } catch (err) {
      if (err instanceof CommandFailure) throw err;
      const msg = String(err?.message || err);
      if (!/Cannot find context with specified id/i.test(msg)) {
        throw err;
      }
      contexts?.delete(frameId);
    }
  }
  await sendCommandInFrameTarget(tabId, frameId, "Runtime.enable", {}, aggressiveRetry, remainingBudget(expiresAt)).catch(() => void 0);
  const result = await sendCommandInFrameTarget(tabId, frameId, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true
  }, aggressiveRetry, remainingBudget(expiresAt));
  if (result.exceptionDetails) {
    const errMsg = result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Eval error";
    throw new CommandFailure("evaluation_failed", errMsg);
  }
  return result.result?.value;
}
function normalizeCapturePatterns(pattern) {
  return String(pattern || "").split("|").map((part) => part.trim()).filter(Boolean);
}
function shouldCaptureUrl(url, patterns) {
  if (!url) return false;
  if (!patterns.length) return true;
  return patterns.some((pattern) => url.includes(pattern));
}
function normalizeHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    out[String(key)] = String(value);
  }
  return out;
}
function getOrCreateNetworkCaptureEntry(tabId, requestId, fallback) {
  const state = networkCaptures.get(tabId);
  if (!state) return null;
  const existingIndex = state.requestToIndex.get(requestId);
  if (existingIndex !== void 0) {
    return state.entries[existingIndex] || null;
  }
  const url = fallback?.url || "";
  if (!shouldCaptureUrl(url, state.patterns)) return null;
  const entry = {
    kind: "cdp",
    requestId,
    url,
    method: fallback?.method || "GET",
    requestHeaders: fallback?.requestHeaders || {},
    timestamp: Date.now()
  };
  state.entries.push(entry);
  state.requestToIndex.set(requestId, state.entries.length - 1);
  return entry;
}
async function startNetworkCapture(tabId, pattern) {
  await ensureAttached(tabId);
  await sendDebuggerCommand({ tabId }, "Network.enable");
  networkCaptures.set(tabId, {
    patterns: normalizeCapturePatterns(pattern),
    entries: [],
    requestToIndex: /* @__PURE__ */ new Map()
  });
}
async function readNetworkCapture(tabId, retainIncomplete = false) {
  const state = networkCaptures.get(tabId);
  if (!state) return [];
  const entries = state.entries.map((entry) => ({ ...entry }));
  if (!retainIncomplete) {
    state.entries = [];
    state.requestToIndex.clear();
    return entries;
  }
  const pendingEntries = [];
  const pendingMap = /* @__PURE__ */ new Map();
  for (const [requestId, index] of state.requestToIndex) {
    const entry = state.entries[index];
    if (entry && !entry.captureComplete) {
      pendingMap.set(requestId, pendingEntries.length);
      pendingEntries.push(entry);
    }
  }
  state.entries = pendingEntries;
  state.requestToIndex = pendingMap;
  return entries;
}
function hasActiveNetworkCapture(tabId) {
  return networkCaptures.has(tabId);
}
function clearFrameTargetsForTab(tabId) {
  for (const [key, targetId] of [...frameTargets.entries()]) {
    if (!key.startsWith(`${tabId}:`)) continue;
    frameTargets.delete(key);
    frameTargetKeys.delete(targetId);
    chrome.debugger.detach({ targetId }).catch(() => {
    });
  }
}
function getDialogState(tabId) {
  const state = openDialogs.get(tabId);
  if (!state) return null;
  return {
    type: state.type,
    message: state.message,
    url: state.url,
    openedAt: state.openedAt
  };
}
async function handleJavaScriptDialog(tabId, dialogAction = "status", promptText, aggressiveRetry = false, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
  await ensureAttached(tabId, aggressiveRetry);
  const current = openDialogs.get(tabId);
  const snapshot = current ? { type: current.type, message: current.message, url: current.url, openedAt: current.openedAt } : null;
  if (dialogAction === "status") {
    return { open: snapshot !== null, dialog: snapshot };
  }
  if (dialogAction !== "accept" && dialogAction !== "dismiss") {
    throw new CommandFailure("invalid_dialog_action", 'Expected dialogAction "status", "accept", or "dismiss".');
  }
  const accept = dialogAction === "accept";
  const params = {
    accept,
    ...accept && promptText !== void 0 ? { promptText } : {}
  };
  const target = current?.targetId ? { targetId: current.targetId } : { tabId };
  try {
    await sendDebuggerCommand(target, "Page.handleJavaScriptDialog", params, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/No dialog is showing/i.test(msg)) {
      openDialogs.delete(tabId);
      if (attached.get(tabId)?.signal.aborted) attached.set(tabId, new AbortController());
      throw new CommandFailure(
        "no_dialog_open",
        `No JavaScript dialog is open on tab ${tabId}.`,
        "Check dialog status with browser dialog status before accepting or dismissing."
      );
    }
    throw err;
  }
  openDialogs.delete(tabId);
  if (attached.get(tabId)?.signal.aborted) attached.set(tabId, new AbortController());
  return {
    open: false,
    handled: dialogAction,
    dialog: snapshot
  };
}
function readConsoleMessages(tabId, opts = {}) {
  const entries = consoleBuffers.get(tabId) ?? [];
  const level = opts.level?.trim().toLowerCase();
  const filtered = !level ? entries.map((e) => ({ ...e })) : entries.filter((e) => {
    const t = e.type.toLowerCase();
    if (level === "error") return t === "error" || t === "exception" || t === "assert";
    if (level === "warn" || level === "warning") return t === "warn" || t === "warning";
    return t === level;
  }).map((e) => ({ ...e }));
  if (opts.clear) {
    consoleBuffers.delete(tabId);
  }
  return filtered;
}
async function detach(tabId) {
  clearFrameTargetsForTab(tabId);
  openDialogs.delete(tabId);
  consoleBuffers.delete(tabId);
  if (!attached.has(tabId)) return;
  attached.delete(tabId);
  networkCaptures.delete(tabId);
  tabFrameContexts.delete(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
  }
}
function registerListeners() {
  chrome.tabs.onRemoved.addListener((tabId) => {
    attached.delete(tabId);
    openDialogs.delete(tabId);
    consoleBuffers.delete(tabId);
    networkCaptures.delete(tabId);
    tabFrameContexts.delete(tabId);
    clearFrameTargetsForTab(tabId);
  });
  chrome.debugger.onDetach.addListener((source) => {
    if (source.tabId) {
      attached.delete(source.tabId);
      openDialogs.delete(source.tabId);
      consoleBuffers.delete(source.tabId);
      networkCaptures.delete(source.tabId);
      tabFrameContexts.delete(source.tabId);
      clearFrameTargetsForTab(source.tabId);
      return;
    }
    if (source.targetId) clearFrameTarget(source.targetId);
  });
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (info.url && !isDebuggableUrl$1(info.url)) {
      await detach(tabId);
    }
  });
  chrome.debugger.onEvent.addListener(async (source, method, params) => {
    const tabId = resolveTabIdFromDebuggee(source);
    if (!tabId) return;
    const eventParams = params;
    if (method === "Page.javascriptDialogOpening") {
      openDialogs.set(tabId, {
        type: typeof eventParams?.type === "string" && eventParams.type ? eventParams.type : "alert",
        message: typeof eventParams?.message === "string" ? eventParams.message : "",
        url: typeof eventParams?.url === "string" ? eventParams.url : "",
        openedAt: Date.now(),
        ...typeof source.targetId === "string" ? { targetId: source.targetId } : {}
      });
      attached.get(tabId)?.abort();
      return;
    }
    if (method === "Page.javascriptDialogClosed") {
      openDialogs.delete(tabId);
      if (attached.get(tabId)?.signal.aborted) attached.set(tabId, new AbortController());
      return;
    }
    if (method === "Runtime.consoleAPICalled") {
      const type = typeof eventParams?.type === "string" && eventParams.type ? eventParams.type : "log";
      const args = Array.isArray(eventParams?.args) ? eventParams.args : [];
      const text = args.map((arg) => formatRemoteObject(arg)).join(" ");
      const topFrame = eventParams?.stackTrace?.callFrames?.[0];
      pushConsoleMessage(tabId, {
        type,
        text,
        timestamp: normalizeCdpTimestamp(eventParams?.timestamp),
        ...typeof topFrame?.url === "string" && topFrame.url ? { url: topFrame.url } : {},
        ...typeof topFrame?.lineNumber === "number" ? { lineNumber: topFrame.lineNumber } : {}
      });
      return;
    }
    if (method === "Runtime.exceptionThrown") {
      const details = eventParams?.exceptionDetails;
      const topFrame = details?.stackTrace?.callFrames?.[0];
      const text = typeof details?.exception?.description === "string" && details.exception.description || (details?.exception?.value !== void 0 ? String(details.exception.value) : "") || typeof details?.text === "string" && details.text || "Uncaught exception";
      const url = typeof details?.url === "string" && details.url || typeof topFrame?.url === "string" && topFrame.url || void 0;
      const lineNumber = typeof details?.lineNumber === "number" ? details.lineNumber : typeof topFrame?.lineNumber === "number" ? topFrame.lineNumber : void 0;
      pushConsoleMessage(tabId, {
        type: "exception",
        text,
        timestamp: normalizeCdpTimestamp(eventParams?.timestamp),
        ...url ? { url } : {},
        ...lineNumber !== void 0 ? { lineNumber } : {}
      });
      return;
    }
    const state = networkCaptures.get(tabId);
    if (!state) return;
    if (method === "Network.requestWillBeSent") {
      const requestId = String(eventParams?.requestId || "");
      const request = eventParams?.request;
      const entry = getOrCreateNetworkCaptureEntry(tabId, requestId, {
        url: request?.url,
        method: request?.method,
        requestHeaders: {}
      });
      if (!entry) return;
      return;
    }
    if (method === "Network.responseReceived") {
      const requestId = String(eventParams?.requestId || "");
      const response = eventParams?.response;
      const stateEntryIndex = state.requestToIndex.get(requestId);
      if (stateEntryIndex === void 0) return;
      const entry = state.entries[stateEntryIndex];
      if (!entry) return;
      entry.responseStatus = response?.status;
      entry.responseContentType = response?.mimeType || "";
      return;
    }
    if (method === "Network.loadingFinished") {
      const requestId = String(eventParams?.requestId || "");
      const stateEntryIndex = state.requestToIndex.get(requestId);
      if (stateEntryIndex === void 0) return;
      const entry = state.entries[stateEntryIndex];
      if (!entry) return;
      try {
        const body = await sendDebuggerCommand({ tabId }, "Network.getResponseBody", { requestId });
        if (typeof body?.body === "string") {
          const fullSize = body.body.length;
          const truncated = fullSize > CDP_RESPONSE_BODY_CAPTURE_LIMIT;
          const stored = truncated ? body.body.slice(0, CDP_RESPONSE_BODY_CAPTURE_LIMIT) : body.body;
          entry.responsePreview = body.base64Encoded ? `base64:${stored}` : stored;
          entry.responseBodyFullSize = fullSize;
          entry.responseBodyTruncated = truncated;
        }
      } catch {
      } finally {
        entry.responseFinished = true;
        if (!entry.requestBodyPending) entry.captureComplete = true;
      }
      return;
    }
    if (method === "Network.loadingFailed") {
      const requestId = String(eventParams?.requestId || "");
      const stateEntryIndex = state.requestToIndex.get(requestId);
      if (stateEntryIndex === void 0) return;
      const entry = state.entries[stateEntryIndex];
      if (entry) {
        entry.responseFinished = true;
        if (!entry.requestBodyPending) entry.captureComplete = true;
      }
    }
  });
}

const targetToTab = /* @__PURE__ */ new Map();
const tabToTarget = /* @__PURE__ */ new Map();
async function resolveTargetId(tabId) {
  const cached = tabToTarget.get(tabId);
  if (cached) return cached;
  await refreshMappings();
  const result = tabToTarget.get(tabId);
  if (!result) throw new Error(`No targetId for tab ${tabId} — page may have been closed`);
  return result;
}
async function resolveTabId$1(targetId) {
  const cached = targetToTab.get(targetId);
  if (cached !== void 0) return cached;
  await refreshMappings();
  const result = targetToTab.get(targetId);
  if (result === void 0) throw new Error(`Page not found: ${targetId} — stale page identity`);
  return result;
}
function evictTab(tabId) {
  const targetId = tabToTarget.get(tabId);
  if (targetId) targetToTab.delete(targetId);
  tabToTarget.delete(tabId);
}
async function refreshMappings() {
  const targets = await chrome.debugger.getTargets();
  targetToTab.clear();
  tabToTarget.clear();
  for (const t of targets) {
    if (t.type === "page" && t.tabId !== void 0) {
      targetToTab.set(t.id, t.tabId);
      tabToTarget.set(t.tabId, t.id);
    }
  }
}

const JOURNAL_KEY = "air.opencli.journal.v1";
const JOURNAL_MAX_ENTRIES = 64;
const JOURNAL_RESULT_MAX_BYTES = 64 * 1024;
let cache = null;
let writeQueue = Promise.resolve();
const inFlight = /* @__PURE__ */ new Map();
async function load() {
  if (cache) return cache;
  try {
    const stored = await chrome.storage.session.get(JOURNAL_KEY);
    cache = stored?.[JOURNAL_KEY] ?? {};
  } catch {
    cache = {};
  }
  return cache;
}
function persist() {
  // Air: never persist page content or signed responses to extension storage.
  const snapshot = cache && Object.fromEntries(Object.entries(cache).map(([id, entry]) =>
    [id, {status: entry.status, ts: entry.ts}]));
  if (!snapshot) return;
  writeQueue = writeQueue.then(async () => {
    try {
      await chrome.storage.session.set({ [JOURNAL_KEY]: snapshot });
    } catch {
    }
  });
}
function trim(journal) {
  const ids = Object.keys(journal);
  if (ids.length <= JOURNAL_MAX_ENTRIES) return;
  ids.sort((a, b) => journal[a].ts - journal[b].ts);
  for (const id of ids.slice(0, ids.length - JOURNAL_MAX_ENTRIES)) delete journal[id];
}
function resultByteLength(result) {
  try {
    return JSON.stringify(result).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
const UNKNOWN_OUTCOME_HINT = "Inspect the browser/session state before retrying. Do not blindly re-run write commands such as navigate, click, type, or eval.";
async function executeWithJournal(cmd, execute) {
  const id = cmd.id;
  if (!id) return execute(cmd);
  const running = inFlight.get(id);
  if (running) return running;
  const run = (async () => {
    const journal = await load();
    const entry = Object.hasOwn(journal, id) ? journal[id] : undefined;
    if (entry?.status === "done") {
      if (entry.result) return entry.result;
      return {
        id,
        ok: false,
        errorCode: "result_evicted",
        error: "Command already executed, but its result was too large to record for replay.",
        errorHint: UNKNOWN_OUTCOME_HINT
      };
    }
    if (entry?.status === "started") {
      return {
        id,
        ok: false,
        errorCode: "command_lost",
        error: "Command was interrupted mid-execution (extension or browser restarted); it may or may not have applied.",
        errorHint: UNKNOWN_OUTCOME_HINT
      };
    }
    journal[id] = { status: "started", ts: Date.now() };
    trim(journal);
    persist();
    let result;
    try {
      result = await execute(cmd);
    } catch (err) {
      result = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    journal[id] = resultByteLength(result) <= JOURNAL_RESULT_MAX_BYTES ? { status: "done", ts: Date.now(), result } : { status: "done", ts: Date.now() };
    persist();
    return result;
  })();
  inFlight.set(id, run);
  try {
    return await run;
  } finally {
    inFlight.delete(id);
  }
}

let ws = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
const CONTEXT_ID_KEY = "air.opencli.profile.v1";
let currentContextId = "default";
let contextIdPromise = null;
let connectInFlight = null;
let workerReady = Promise.resolve();
let workerRecovered = true;
async function getCurrentContextId() {
  if (contextIdPromise) return contextIdPromise;
  contextIdPromise = (async () => {
    try {
      const local = chrome.storage?.local;
      if (!local) return currentContextId;
      const raw = await local.get(CONTEXT_ID_KEY);
      const existing = raw[CONTEXT_ID_KEY];
      if (existing !== undefined && (typeof existing !== "string" || !/^[a-z0-9]{8}$/.test(existing))) throw Error("Invalid OpenCLI profile");
      if (typeof existing === "string") {
        currentContextId = existing.trim();
        return currentContextId;
      }
      const generated = generateContextId();
      await local.set({ [CONTEXT_ID_KEY]: generated });
      currentContextId = generated;
      return currentContextId;
    } catch {
      return currentContextId;
    }
  })();
  return contextIdPromise;
}
function generateContextId() {
  const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
  const maxUnbiasedByte = Math.floor(256 / alphabet.length) * alphabet.length;
  let id = "";
  while (id.length < 8) {
    const bytes = new Uint8Array(8);
    try {
      crypto.getRandomValues(bytes);
    } catch {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    for (const byte of bytes) {
      if (byte >= maxUnbiasedByte) continue;
      id += alphabet[byte % alphabet.length];
      if (id.length === 8) break;
    }
  }
  return id;
}
function safeSend(socket, payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
function isDaemonSocketActive(socket = ws) {
  return socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING;
}
function connect() {
  if (!live()) return Promise.resolve();
  if (isDaemonSocketActive()) return Promise.resolve();
  if (connectInFlight) return connectInFlight;
  const attempt = workerRecovered ? connectAttempt() : workerReady.then(() => connectAttempt());
  connectInFlight = attempt.finally(() => {
    connectInFlight = null;
  });
  return connectInFlight;
}
async function connectAttempt() {
  if (!live()) return;
  if (isDaemonSocketActive()) return;
  try {
    const res = await fetch(DAEMON_PING_URL, {
      signal: AbortSignal.timeout(1e3),
      credentials: "omit", redirect: "error"
    });
    if (!res.ok || (await res.json()).ok !== true) {
      console.warn(`[opencli] daemon ping failed: HTTP ${res.status}`);
      scheduleReconnect();
      return;
    }
    reconnectAttempts = 0;
  } catch {
    scheduleReconnect();
    return;
  }
  if (isDaemonSocketActive()) return;
  let thisWs;
  try {
    const contextId = await getCurrentContextId();
    if (!live() || !contextId || contextId === "default" || isDaemonSocketActive()) return;
    thisWs = new WebSocket(DAEMON_WS_URL);
    ws = thisWs;
    currentContextId = contextId;
  } catch {
    scheduleReconnect();
    return;
  }
  thisWs.onopen = () => {
    if (!live() || ws !== thisWs) return;
    console.log("[opencli] Connected to daemon");
    reconnectAttempts = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    safeSend(thisWs, {
      type: "hello",
      contextId: currentContextId,
      version,
      compatRange: ">=1.7.0"
    });
    startWsKeepalive(thisWs);
  };
  thisWs.onmessage = async (event) => {
    if (ws !== thisWs) return;
    try {
      const command = JSON.parse(event.data);
      if (!live() || !command || typeof command.id !== "string" || command.id.length > 240 ||
          Object.hasOwn(Object.prototype, command.id)) return;
      if (command.contextId && command.contextId !== currentContextId) {
        safeSend(thisWs, {id: command.id, ok:false, error:"Wrong browser profile."});
        return;
      }
      const result = await executeWithJournal(command, (cmd) =>
        dispatch(cmd, currentContextId, handleCommand));
      if (!live()) return;
      const target = ws && ws.readyState === WebSocket.OPEN ? ws : thisWs;
      safeSend(target, result);
    } catch (err) {
      console.error("[opencli] Message handling error:", err);
    }
  };
  thisWs.onclose = () => {
    stopWsKeepalive(thisWs);
    if (ws !== thisWs) return;
    console.log("[opencli] Disconnected from daemon");
    ws = null;
    scheduleReconnect();
  };
  thisWs.onerror = () => {
    thisWs.close();
  };
}
const WS_KEEPALIVE_INTERVAL_MS = 2e4;
let wsKeepaliveTimer = null;
let wsKeepaliveSocket = null;
function startWsKeepalive(socket) {
  if (wsKeepaliveTimer) clearInterval(wsKeepaliveTimer);
  wsKeepaliveSocket = socket;
  wsKeepaliveTimer = setInterval(() => {
    if (socket !== ws || socket.readyState !== WebSocket.OPEN) {
      stopWsKeepalive(socket);
      return;
    }
    safeSend(socket, { type: "ping", ts: Date.now() });
  }, WS_KEEPALIVE_INTERVAL_MS);
}
function stopWsKeepalive(socket) {
  if (wsKeepaliveSocket !== socket) return;
  if (wsKeepaliveTimer) clearInterval(wsKeepaliveTimer);
  wsKeepaliveTimer = null;
  wsKeepaliveSocket = null;
}
const RECONNECT_BASE_DELAY_MS = 1e3;
// Air: stay below Soota's 15 s reconnect deadline, including jitter.
const RECONNECT_MAX_DELAY_MS = 6e3;
function nextReconnectDelayMs() {
  const exp = Math.min(RECONNECT_MAX_DELAY_MS, RECONNECT_BASE_DELAY_MS * 2 ** Math.min(reconnectAttempts, 6));
  return exp + Math.floor(Math.random() * 500);
}
function scheduleReconnect() {
  if (!live()) return;
  if (reconnectTimer) return;
  const delay = nextReconnectDelayMs();
  reconnectAttempts++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delay);
}
const automationSessions = /* @__PURE__ */ new Map();
const IDLE_TIMEOUT_DEFAULT = 3e4;
const IDLE_TIMEOUT_INTERACTIVE = 6e5;
const IDLE_TIMEOUT_NONE = -1;
const REGISTRY_KEY = "air.opencli.leases.v1";
const LEASE_IDLE_ALARM_PREFIX = "air.opencli.lease:";
const BROWSER_GROUP_TITLE = "OpenCLI Browser";
const OWNED_TAB_GROUP_COLOR = "orange";
let leaseMutationQueue = Promise.resolve();
let tabGroupsAvailable = [
  chrome.tabs.group,
  chrome.tabs.ungroup,
  chrome.tabGroups?.get,
  chrome.tabGroups?.update
].every((method) => typeof method === "function");
const ownedContainers = {
  interactive: { windowId: null, groupId: null },
  automation: { windowId: null, groupId: null }
};
const interactiveGroupLedger = /* @__PURE__ */ new Set();
const sessionOverrides = /* @__PURE__ */ new Map();
function setSessionOverride(key, patch) {
  sessionOverrides.set(key, { ...sessionOverrides.get(key), ...patch });
}
const activeCommandCounts = /* @__PURE__ */ new Map();
const closingLeases = /* @__PURE__ */ new Set();
const closingTabs = /* @__PURE__ */ new Set();
const LEASE_KEY_SEPARATOR = "\0";
function getLeaseKey(session, surface) {
  return `${surface}${LEASE_KEY_SEPARATOR}${encodeURIComponent(session)}`;
}
function getSessionName(session) {
  const raw = session?.trim();
  if (!raw) throw new CommandFailure(
    "session_required",
    "Browser session is required.",
    "Pass a browser session name, e.g. opencli browser <session> <command>."
  );
  return raw;
}
function getCommandSurface(cmd) {
  return cmd.surface === "adapter" ? "adapter" : "browser";
}
function getSurfaceFromKey(key) {
  return key.split(LEASE_KEY_SEPARATOR, 1)[0] === "adapter" ? "adapter" : "browser";
}
function getSessionFromKey(key) {
  const idx = key.indexOf(LEASE_KEY_SEPARATOR);
  if (idx === -1) return key;
  try {
    return decodeURIComponent(key.slice(idx + 1));
  } catch {
    return key.slice(idx + 1);
  }
}
function getIdleTimeout(key) {
  const session = automationSessions.get(key);
  if (session?.kind === "bound") return IDLE_TIMEOUT_NONE;
  const overrides = sessionOverrides.get(key);
  const adapterPersistent = getSurfaceFromKey(key) === "adapter" && (session?.lifecycle === "persistent" || overrides?.lifecycle === "persistent");
  if (adapterPersistent) return IDLE_TIMEOUT_NONE;
  if (overrides?.idleTimeoutMs !== void 0) return overrides.idleTimeoutMs;
  return getSurfaceFromKey(key) === "browser" ? IDLE_TIMEOUT_INTERACTIVE : IDLE_TIMEOUT_DEFAULT;
}
function getLeaseLifecycle(key, kind) {
  if (kind === "bound") return "pinned";
  const override = sessionOverrides.get(key)?.lifecycle;
  if (override) return override;
  return getSurfaceFromKey(key) === "browser" ? "persistent" : "ephemeral";
}
function getOwnedWindowRole(key) {
  return getSurfaceFromKey(key) === "browser" ? "interactive" : "automation";
}
function getWindowRole(key, ownership) {
  return ownership === "borrowed" ? "borrowed-user" : getOwnedWindowRole(key);
}
function getWindowMode(key) {
  return sessionOverrides.get(key)?.windowMode ?? (getOwnedWindowRole(key) === "interactive" ? "foreground" : "background");
}
function makeAlarmName(leaseKey) {
  return `${LEASE_IDLE_ALARM_PREFIX}${encodeURIComponent(leaseKey)}`;
}
function leaseKeyFromAlarmName(name) {
  if (!name.startsWith(LEASE_IDLE_ALARM_PREFIX)) return null;
  try {
    return decodeURIComponent(name.slice(LEASE_IDLE_ALARM_PREFIX.length));
  } catch {
    return null;
  }
}
async function chromeMutation(method, dispatch, cmd) {
  const cap = 3e4;
  const timeout = Math.min(cap, (cmd && commandBudgetMs(cmd)) ?? cap);
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new CommandFailure(
      "chrome_call_timeout",
      `chrome.${method} did not return within ${timeout}ms. The outcome is unknown.`,
      "Check the window or tab in Chrome before retrying. Restart Chrome if calls remain unresponsive."
    )), timeout);
  });
  try {
    return await Promise.race([dispatch(), expired]);
  } finally {
    clearTimeout(timer);
  }
}
/** @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function withLeaseMutation(fn) {
  const run = leaseMutationQueue.then(fn, fn);
  leaseMutationQueue = run.then(() => void 0, () => void 0);
  return run;
}
function getSessionTabIds(session) {
  if (!session.owned) return session.preferredTabId !== null ? [session.preferredTabId] : [];
  const ids = [];
  for (const id of session.ownedTabIds) {
    if (!ids.includes(id)) ids.push(id);
  }
  if (session.preferredTabId !== null && !ids.includes(session.preferredTabId)) {
    ids.push(session.preferredTabId);
  }
  return ids;
}
function isTabSharedWithOtherLease(leaseKey, tabId) {
  return [...automationSessions.entries()].some(([key, lease]) => key !== leaseKey && (lease.preferredTabId === tabId || lease.ownedTabIds.has(tabId)));
}
function makeSession(key, session) {
  const ownership = session.owned ? "owned" : "borrowed";
  const ownedTabIds = new Set(session.owned ? session.ownedTabIds ?? [] : []);
  if (session.owned && session.preferredTabId !== null) {
    ownedTabIds.add(session.preferredTabId);
  }
  return {
    ...session,
    ownedTabIds,
    contextId: currentContextId,
    ownership,
    lifecycle: getLeaseLifecycle(key, session.kind),
    windowRole: getWindowRole(key, ownership)
  };
}
function emptyRegistry() {
  return {
    version: 2,
    contextId: currentContextId,
    ownedContainers: {
      interactive: {
        windowId: ownedContainers.interactive.windowId,
        groupIds: [...interactiveGroupLedger]
      },
      automation: { windowId: ownedContainers.automation.windowId }
    },
    leases: {}
  };
}
async function readRegistry() {
  try {
    const session = chrome.storage?.session;
    if (!session) return emptyRegistry();
    const raw = await session.get(REGISTRY_KEY);
    const stored = raw[REGISTRY_KEY];
    if (!stored || stored.version !== 2 || typeof stored.leases !== "object") return emptyRegistry();
    const storedContainers = stored.ownedContainers && typeof stored.ownedContainers === "object" ? stored.ownedContainers : emptyRegistry().ownedContainers;
    return {
      version: 2,
      contextId: currentContextId,
      ownedContainers: {
        interactive: {
          windowId: typeof storedContainers.interactive?.windowId === "number" ? storedContainers.interactive.windowId : null,
          groupIds: Array.isArray(storedContainers.interactive?.groupIds) ? storedContainers.interactive.groupIds.filter((id) => typeof id === "number") : []
        },
        automation: {
          windowId: typeof storedContainers.automation?.windowId === "number" ? storedContainers.automation.windowId : null
        }
      },
      leases: stored.leases
    };
  } catch {
    return emptyRegistry();
  }
}
async function writeRegistry(registry) {
  try {
    await chrome.storage?.session?.set({ [REGISTRY_KEY]: registry });
  } catch {
  }
}
async function persistRuntimeState() {
  const leases = {};
  for (const [leaseKey, session] of automationSessions.entries()) {
    const ownedTabIds = session.owned ? getSessionTabIds(session) : void 0;
    leases[leaseKey] = {
      session: session.session,
      surface: session.surface,
      kind: session.kind,
      windowId: session.windowId,
      owned: session.owned,
      preferredTabId: session.preferredTabId,
      ...ownedTabIds && ownedTabIds.length > 0 ? { ownedTabIds } : {},
      ...session.bindIdentity ? { bindIdentity: session.bindIdentity } : {},
      contextId: session.contextId,
      ownership: session.ownership,
      lifecycle: session.lifecycle,
      windowRole: session.windowRole,
      idleDeadlineAt: session.idleDeadlineAt,
      ...session.lastActivityAt !== void 0 ? { lastActivityAt: session.lastActivityAt } : {},
      updatedAt: Date.now()
    };
  }
  await writeRegistry({
    version: 2,
    contextId: currentContextId,
    ownedContainers: {
      interactive: {
        windowId: ownedContainers.interactive.windowId,
        groupIds: [...interactiveGroupLedger]
      },
      automation: { windowId: ownedContainers.automation.windowId }
    },
    leases
  });
}
function scheduleIdleAlarm(leaseKey, timeout) {
  const alarmName = makeAlarmName(leaseKey);
  try {
    if (timeout > 0) {
      chrome.alarms?.create?.(alarmName, { when: Date.now() + timeout });
    } else {
      chrome.alarms?.clear?.(alarmName);
    }
  } catch {
  }
}
async function safeDetach(tabId) {
  try {
    const detach$1 = detach;
    if (typeof detach$1 === "function") await detach$1(tabId);
  } catch {
  }
}
async function removeLeaseSession(leaseKey) {
  const existing = automationSessions.get(leaseKey);
  if (existing?.idleTimer) clearTimeout(existing.idleTimer);
  automationSessions.delete(leaseKey);
  sessionOverrides.delete(leaseKey);
  scheduleIdleAlarm(leaseKey, IDLE_TIMEOUT_NONE);
  await persistRuntimeState();
}
function resetWindowIdleTimer(leaseKey, remainingMs) {
  const session = automationSessions.get(leaseKey);
  if (!session) return;
  if (session.idleTimer) clearTimeout(session.idleTimer);
  if (remainingMs === void 0) session.lastActivityAt = Date.now();
  const timeout = getIdleTimeout(leaseKey);
  if (timeout <= 0) {
    scheduleIdleAlarm(leaseKey, timeout);
    session.idleTimer = null;
    session.idleDeadlineAt = 0;
    void persistRuntimeState();
    return;
  }
  const interval = remainingMs === void 0 ? timeout : Math.max(0, Math.min(remainingMs, timeout));
  scheduleIdleAlarm(leaseKey, interval);
  session.idleDeadlineAt = Date.now() + interval;
  if (remainingMs === void 0) void persistRuntimeState();
  session.idleTimer = setTimeout(async () => {
    if ((activeCommandCounts.get(leaseKey) ?? 0) > 0) {
      return;
    }
    await releaseLease(leaseKey, { idle: true });
  }, interval);
}
async function focusOwnedWindowIfRequested(windowId, mode) {
  if (mode !== "foreground") return;
  const updateWindow = chrome.windows.update;
  if (typeof updateWindow === "function") await updateWindow(windowId, { focused: true }).catch(() => {
  });
}
async function toOwnedContainerGroupCandidate(group) {
  let chromeWindow;
  try {
    chromeWindow = await chrome.windows.get(group.windowId);
  } catch (err) {
    if (err instanceof Error && classifyExtensionError(err.message) === "tab_gone") return null;
    throw err;
  }
  return {
    id: group.id,
    windowId: group.windowId,
    title: group.title,
    focused: !!chromeWindow.focused
  };
}
function selectOwnedContainerGroupCandidate(candidates) {
  if (candidates.length === 0) return null;
  return [...candidates].sort((a, b) => {
    if (a.focused !== b.focused) return a.focused ? -1 : 1;
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.id - b.id;
  })[0];
}
function getReservedIdleTabs() {
  const reserved = /* @__PURE__ */ new Set();
  for (const session of automationSessions.values()) {
    for (const id of getSessionTabIds(session)) reserved.add(id);
  }
  return reserved;
}
function isMissingTabGroupError(err) {
  return err instanceof Error && /No group with id|group no longer exists/i.test(err.message);
}
function hasOwnedPlacement(tab, windowId, role) {
  if (tab.windowId !== windowId || tab.incognito) return false;
  const id = tab.groupId;
  return id === void 0 || id === -1 || role === "interactive" && (interactiveGroupLedger.has(id) || ownedContainers.interactive.groupId === id);
}
async function collectOwnedGroupCandidates() {
  const container = ownedContainers.interactive;
  const ids = new Set(interactiveGroupLedger);
  if (container.groupId !== null) ids.add(container.groupId);
  const candidates = [];
  let pruned = false;
  for (const id of ids) {
    try {
      const candidate = await toOwnedContainerGroupCandidate(await chrome.tabGroups.get(id));
      if (candidate) candidates.push(candidate);
    } catch (err) {
      if (!isMissingTabGroupError(err)) throw err;
      if (container.groupId === id) container.groupId = null;
      if (interactiveGroupLedger.delete(id)) pruned = true;
    }
  }
  if (pruned) await persistRuntimeState();
  return candidates;
}
function updateOwnedSessionWindowForTabs(role, tabIds, windowId) {
  const moved = new Set(tabIds);
  for (const [leaseKey, session] of automationSessions.entries()) {
    if (!session.owned || getOwnedWindowRole(leaseKey) !== role) continue;
    if (session.preferredTabId !== null && moved.has(session.preferredTabId) || [...session.ownedTabIds].some((id) => moved.has(id))) {
      session.windowId = windowId;
    }
  }
}
async function ensureTabsInWindow(tabIds, windowId) {
  const movedIds = [];
  for (const tabId of tabIds) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.windowId !== windowId) {
        await chrome.tabs.move(tabId, { windowId, index: -1 });
        movedIds.push(tabId);
      }
    } catch (err) {
      if (!(err instanceof Error) || classifyExtensionError(err.message) !== "tab_gone") throw err;
    }
  }
  return movedIds;
}
async function ensureCanonicalGroupTitle(group) {
  const canonicalTitle = BROWSER_GROUP_TITLE;
  if (group.title === canonicalTitle) return group;
  const updated = await chrome.tabGroups.update(group.id, {
    title: canonicalTitle,
    color: OWNED_TAB_GROUP_COLOR
  });
  return { id: updated.id, windowId: updated.windowId, title: updated.title };
}
async function convergeOwnedGroupDuplicates(role, canonical, candidates) {
  for (const duplicate of candidates) {
    if (duplicate.id === canonical.id) continue;
    const tabs = await chrome.tabs.query({ groupId: duplicate.id });
    const tabIds = tabs.flatMap((tab) => {
      const id = tab.id;
      if (id === void 0 || tab.pendingUrl || tab.incognito) return [];
      const leases = [...automationSessions.entries()].filter(([, lease]) => lease.preferredTabId === id || lease.ownedTabIds.has(id));
      return leases.length === 1 && leases[0][1].owned && leases[0][1].windowId === tab.windowId && getOwnedWindowRole(leases[0][0]) === role ? [id] : [];
    });
    if (tabIds.length === 0) continue;
    await ensureTabsInWindow(tabIds, canonical.windowId);
    await chrome.tabs.group({ groupId: canonical.id, tabIds });
    updateOwnedSessionWindowForTabs(role, tabIds, canonical.windowId);
  }
  return canonical;
}
async function attachTabsToOwnedGroup(role, group, ids) {
  if (ids.length === 0) return group;
  await ensureTabsInWindow(ids, group.windowId);
  const tabs = await Promise.all(ids.map(async (id) => {
    try {
      return await chrome.tabs.get(id);
    } catch (err) {
      if (err instanceof Error && classifyExtensionError(err.message) === "tab_gone") return null;
      throw err;
    }
  }));
  const missing = tabs.filter((tab) => tab !== null && tab.id !== void 0 && tab.groupId !== group.id).map((tab) => tab.id);
  if (missing.length > 0) await chrome.tabs.group({ groupId: group.id, tabIds: missing });
  updateOwnedSessionWindowForTabs(role, ids, group.windowId);
  return group;
}
async function createOwnedGroup(role, windowId, ids) {
  if (ids.length === 0) throw new Error(`Cannot create ${role} tab group without tabs`);
  await ensureTabsInWindow(ids, windowId);
  const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
  ownedContainers[role].groupId = groupId;
  ownedContainers[role].windowId = windowId;
  if (role === "interactive") interactiveGroupLedger.add(groupId);
  await persistRuntimeState();
  let group;
  try {
    group = await chrome.tabGroups.update(groupId, {
      color: OWNED_TAB_GROUP_COLOR,
      title: BROWSER_GROUP_TITLE,
      collapsed: false
    });
  } catch (err) {
    if (!isMissingTabGroupError(err)) throw err;
    tabGroupsAvailable = false;
    ownedContainers[role].groupId = null;
    interactiveGroupLedger.delete(groupId);
    await persistRuntimeState();
    return null;
  }
  updateOwnedSessionWindowForTabs(role, ids, group.windowId);
  return { id: group.id, windowId: group.windowId, title: group.title };
}
async function ensureOwnedContainerGroup(role, fallbackWindowId, ids, retryMissingGroup = true) {
  if (role === "automation" || !tabGroupsAvailable) return null;
  const key = "opencli_browser_tab_groups_enabled";
  if ((await chrome.storage.local.get(key))[key] === false) return null;
  try {
    const candidates = await collectOwnedGroupCandidates();
    const selected = selectOwnedContainerGroupCandidate(candidates);
    let canonical = selected ? { id: selected.id, windowId: selected.windowId, title: selected.title } : null;
    if (canonical) {
      canonical = await convergeOwnedGroupDuplicates(role, canonical, candidates);
      canonical = await ensureCanonicalGroupTitle(canonical);
      canonical = await attachTabsToOwnedGroup(role, canonical, ids);
    } else if (fallbackWindowId !== null && ids.length > 0) {
      canonical = await createOwnedGroup(role, fallbackWindowId, ids);
    }
    if (canonical) {
      ownedContainers[role].windowId = canonical.windowId;
      ownedContainers[role].groupId = canonical.id;
      if (!interactiveGroupLedger.has(canonical.id)) {
        interactiveGroupLedger.add(canonical.id);
        await persistRuntimeState();
      }
    } else if (tabGroupsAvailable) {
      ownedContainers[role].groupId = null;
    }
    return canonical;
  } catch (err) {
    console.warn(`[opencli] Failed to ensure ${role} tab group: ${err instanceof Error ? err.message : String(err)}`);
    if (isMissingTabGroupError(err)) {
      if (retryMissingGroup) return ensureOwnedContainerGroup(role, fallbackWindowId, ids, false);
      ownedContainers[role].groupId = null;
      return null;
    }
    throw err;
  }
}
async function ensureOwnedContainerWindow(role, mode, cmd) {
  const container = ownedContainers[role];
  const idle = await findIdleWindow(role, getReservedIdleTabs(), tabGroupsAvailable);
  if (idle && (container.windowId === null || container.windowId === idle.windowId)) {
    container.windowId = idle.windowId;
    await focusOwnedWindowIfRequested(idle.windowId, mode);
    return { windowId: idle.windowId, initialTabId: idle.tabId, idle };
  }
  if (container.windowId !== null) {
    const windowId2 = container.windowId;
    try {
      await chrome.windows.get(windowId2);
    } catch (err) {
      if (!(err instanceof Error) || classifyExtensionError(err.message) !== "tab_gone") throw err;
      console.warn(`[opencli] Owned ${role} window ${windowId2} is unavailable: ${err instanceof Error ? err.message : String(err)}`);
      container.windowId = null;
      container.groupId = null;
    }
  }
  const group = await ensureOwnedContainerGroup(role, container.windowId, []);
  const windowId = group?.windowId ?? container.windowId;
  if (windowId !== null && (group || role === "automation" || hasBrowserAnchor(windowId))) {
    await focusOwnedWindowIfRequested(windowId, mode);
    return { windowId };
  }
  const minimize = mode === "background" && (await chrome.runtime.getPlatformInfo?.().catch(() => void 0))?.os === "mac";
  const win = await chromeMutation("windows.create", () => chrome.windows.create({
    url: BLANK_PAGE,
    type: "normal",
    ...minimize ? { state: "minimized", focused: false } : { focused: mode === "foreground", width: 1280, height: 900 }
  }), cmd);
  container.windowId = win.id;
  await persistRuntimeState();
  console.log(`[opencli] Created owned ${role} window ${container.windowId}`);
  const initial = win.tabs?.[0] ?? (await chrome.tabs.query({ windowId: win.id }))[0];
  const initialTabId = initial?.id;
  if (initialTabId && initial.status !== "complete") {
    await new Promise((resolve) => {
      const finish = () => {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        resolve();
      };
      const listener = (tabId, info) => {
        if (tabId === initialTabId && info.status === "complete") finish();
      };
      const timer = setTimeout(finish, 500);
      chrome.tabs.onUpdated.addListener(listener);
    });
  }
  return { windowId: container.windowId, initialTabId };
}
function hasBrowserAnchor(windowId) {
  return [...automationSessions.values()].some(
    (session) => session.owned && session.surface === "browser" && session.windowId === windowId && (session.preferredTabId !== null || session.ownedTabIds.size > 0)
  );
}
function initialTabIsAvailable(tabId) {
  if (tabId === void 0) return false;
  for (const session of automationSessions.values()) {
    if (session.preferredTabId === tabId || session.ownedTabIds.has(tabId)) return false;
  }
  return true;
}
async function createOwnedTabLease(leaseKey, initialUrl, placement, cmd) {
  return withLeaseMutation(() => createOwnedTabLeaseUnlocked(leaseKey, initialUrl, placement, cmd));
}
async function createOwnedTabLeaseUnlocked(leaseKey, initialUrl, placement, cmd) {
  if (cmd) commandBudgetMs(cmd);
  const current = automationSessions.get(leaseKey);
  if (current && !current.owned) {
    throw new CommandFailure("bound_tab_mutation_blocked", "This session is now bound to a user tab.", "Unbind the session before creating a tab.");
  }
  const targetUrl = initialUrl && isSafeNavigationUrl(initialUrl) ? initialUrl : BLANK_PAGE;
  const role = getOwnedWindowRole(leaseKey);
  if (placement && current === placement) ownedContainers[role].windowId ??= placement.windowId;
  const { windowId, initialTabId, idle } = await ensureOwnedContainerWindow(role, getWindowMode(leaseKey), cmd);
  let tab;
  const fresh = cmd?.op === "new-fresh";
  const initial = initialTabIsAvailable(initialTabId) ? await chrome.tabs.get(initialTabId) : void 0;
  const markerUrl = idle && initial?.url;
  if (initial && idle) {
    await consumeIdlePlaceholder(role, initial, windowId, idle.groupId);
    ownedContainers[role].groupId = idle.groupId;
  }
  if (initial && initialTabId !== void 0 && !(fresh && idle)) {
    tab = initial;
    if (!isTargetUrl(tab.url, targetUrl)) {
      tab = await chromeMutation("tabs.update", () => chrome.tabs.update(initialTabId, { url: targetUrl }), cmd);
      const settleMs = globalThis.__opencliTestInitialTabSettleMs ?? 300;
      if (settleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleMs));
      }
      tab = await chrome.tabs.get(initialTabId);
    }
  } else {
    tab = await chromeMutation("tabs.create", () => chrome.tabs.create({ windowId, url: targetUrl, active: true }), cmd);
  }
  const tabId = tab.id;
  if (!tabId) throw new Error("Failed to create tab lease in automation container");
  const group = await ensureOwnedContainerGroup(role, windowId, [tabId]);
  const sessionWindowId = group?.windowId ?? tab.windowId;
  if (tab.windowId !== sessionWindowId) tab = await chrome.tabs.get(tabId);
  if (fresh && idle && initial && idle.tabId !== tabId && windowId === sessionWindowId) {
    const live = await chrome.tabs.query({ windowId }).catch(() => []);
    const old = live.find((t) => t.id === idle.tabId);
    if (old && !old.pendingUrl && !old.incognito && old.url === markerUrl && (old.groupId ?? -1) === (idle.groupId ?? -1) && live.some((t) => t.id === tabId)) {
      await chromeMutation("tabs.remove", () => chrome.tabs.remove(idle.tabId), cmd).catch(() => {
      });
    }
  }
  const mergedOwnedTabIds = current?.owned ? /* @__PURE__ */ new Set([...getSessionTabIds(current), tabId]) : /* @__PURE__ */ new Set([tabId]);
  setLeaseSession(leaseKey, {
    session: getSessionFromKey(leaseKey),
    surface: getSurfaceFromKey(leaseKey),
    kind: "owned",
    windowId: sessionWindowId,
    owned: true,
    preferredTabId: tabId,
    ownedTabIds: mergedOwnedTabIds
  });
  resetWindowIdleTimer(leaseKey);
  return { tabId, tab };
}
chrome.windows.onRemoved.addListener(async (windowId) => {
  await workerReady;
  for (const container of Object.values(ownedContainers)) {
    if (container.windowId === windowId) {
      container.windowId = null;
      container.groupId = null;
    }
  }
  for (const [leaseKey, session] of automationSessions.entries()) {
    if (session.windowId === windowId) {
      console.log(`[opencli] ${session.surface} container closed (session=${session.session})`);
      if (session.idleTimer) clearTimeout(session.idleTimer);
      automationSessions.delete(leaseKey);
      sessionOverrides.delete(leaseKey);
      scheduleIdleAlarm(leaseKey, IDLE_TIMEOUT_NONE);
    }
  }
  await persistRuntimeState();
});
chrome.tabs?.onCreated?.addListener?.(async (tab) => {
  await workerReady;
  const tabId = tab.id;
  const openerTabId = tab.openerTabId;
  if (tabId === void 0 || openerTabId === void 0 || tab.incognito) return;
  for (const existing of automationSessions.values()) {
    if (existing.ownedTabIds.has(tabId) || existing.preferredTabId === tabId) return;
  }
  for (const [leaseKey, session] of automationSessions.entries()) {
    if (!session.owned) continue;
    if (session.ownedTabIds.has(openerTabId) || session.preferredTabId === openerTabId) {
      session.ownedTabIds.add(tabId);
      const role = getOwnedWindowRole(leaseKey);
      if (role === "interactive" && tab.windowId === session.windowId && isDebuggableUrl(tab.url)) {
        void ensureOwnedContainerGroup(role, session.windowId, [tabId]).catch(() => {
        });
      }
      await persistRuntimeState();
      break;
    }
  }
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await workerReady;
  evictTab(tabId);
  let mutated = false;
  for (const [leaseKey, session] of automationSessions.entries()) {
    if (session.owned) {
      const hadOwned = session.ownedTabIds.delete(tabId);
      const wasPreferred = session.preferredTabId === tabId;
      if (!hadOwned && !wasPreferred) continue;
      mutated = true;
      if (session.ownedTabIds.size > 0) {
        if (wasPreferred) {
          session.preferredTabId = [...session.ownedTabIds].at(-1) ?? null;
        }
        continue;
      }
      if (session.idleTimer) clearTimeout(session.idleTimer);
      automationSessions.delete(leaseKey);
      sessionOverrides.delete(leaseKey);
      scheduleIdleAlarm(leaseKey, IDLE_TIMEOUT_NONE);
      console.log(`[opencli] Session ${session.session} detached from tab ${tabId} (tab closed)`);
    } else if (session.preferredTabId === tabId) {
      mutated = true;
      if (session.idleTimer) clearTimeout(session.idleTimer);
      automationSessions.delete(leaseKey);
      sessionOverrides.delete(leaseKey);
      scheduleIdleAlarm(leaseKey, IDLE_TIMEOUT_NONE);
      console.log(`[opencli] Session ${session.session} detached from tab ${tabId} (tab closed)`);
    }
  }
  if (mutated || automationSessions.size >= 0) {
    await persistRuntimeState();
  }
});
let initialized = false;
function initialize() {
  if (initialized) return;
  initialized = true;
  chrome.alarms.create("air.opencli.pulse", { periodInMinutes: 0.5 });
  registerListeners();
  try {
    const registerFrameTracking$1 = registerFrameTracking;
    registerFrameTracking$1?.();
  } catch {
  }
  try {
    void chrome.storage?.local?.remove?.(REGISTRY_KEY)?.catch?.(() => {
    });
  } catch {
  }
  workerRecovered = false;
  workerReady = (async () => {
    await getCurrentContextId();
    await reconcileTargetLeaseRegistry();
  })().catch((err) => {
    console.warn(`[opencli] Startup recovery failed: ${err instanceof Error ? err.message : String(err)}`);
  }).finally(() => {
    workerRecovered = true;
  });
  void workerReady.then(() => connect());
  console.log("[opencli] OpenCLI extension initialized");
}
initialize();
chrome.alarms.onAlarm.addListener(async (alarm) => {
  await workerReady;
  if (alarm.name === "air.opencli.pulse") void connect();
  const leaseKey = leaseKeyFromAlarmName(alarm.name);
  if (!leaseKey) return;
  if ((activeCommandCounts.get(leaseKey) ?? 0) > 0) {
    resetWindowIdleTimer(leaseKey);
    return;
  }
  await releaseLease(leaseKey, { idle: true });
});
async function handleCommand(cmd) {
  if (cmd.deadlineAt != null && cmd.deadlineAt > 0 && cmd.deadlineAt <= Date.now()) {
    return errorResult(cmd.id, new CommandFailure("command_expired", "Command expired before dispatch."));
  }
  if (cmd.action === "sessions") {
    try {
      return await handleListSessions(cmd);
    } catch (error) {
      return errorResult(cmd.id, error);
    }
  }
  const session = getSessionName(cmd.session);
  const surface = getCommandSurface(cmd);
  const leaseKey = getLeaseKey(session, surface);
  if (closingLeases.has(leaseKey)) {
    return errorResult(cmd.id, new CommandFailure("session_busy", "This session is closing; retry after cleanup finishes."));
  }
  if (cmd.windowMode === "foreground" || cmd.windowMode === "background") {
    setSessionOverride(leaseKey, { windowMode: cmd.windowMode });
  }
  if (surface === "adapter" && (cmd.siteSession === "persistent" || cmd.siteSession === "ephemeral")) {
    setSessionOverride(leaseKey, { lifecycle: cmd.siteSession });
  }
  if (cmd.idleTimeout != null && cmd.idleTimeout > 0) {
    setSessionOverride(leaseKey, { idleTimeoutMs: cmd.idleTimeout * 1e3 });
  }
  resetWindowIdleTimer(leaseKey);
  activeCommandCounts.set(leaseKey, (activeCommandCounts.get(leaseKey) ?? 0) + 1);
  try {
    switch (cmd.action) {
      case "exec":
        return await handleExec(cmd, leaseKey);
      case "navigate":
        return await handleNavigate(cmd, leaseKey);
      case "tabs":
        return await handleTabs(cmd, leaseKey);
      case "close-owned-tab":
      case "close-window":
        return await handleCloseWindow(cmd, leaseKey);
      case "bind":
        return await handleBind(cmd, leaseKey);
      case "network-capture-start":
        return await handleNetworkCaptureStart(cmd, leaseKey);
      case "network-capture-read":
        return await handleNetworkCaptureRead(cmd, leaseKey);
      case "frames":
        return await handleFrames(cmd, leaseKey);
      case "finish":
        return await handleFinish(cmd, leaseKey);
      default:
        return { id: cmd.id, ok: false, error: `Unknown action: ${cmd.action}` };
    }
  } catch (err) {
    return errorResult(cmd.id, err);
  } finally {
    const remaining = (activeCommandCounts.get(leaseKey) ?? 1) - 1;
    if (remaining <= 0) activeCommandCounts.delete(leaseKey);
    else activeCommandCounts.set(leaseKey, remaining);
    resetWindowIdleTimer(leaseKey);
  }
}
const BLANK_PAGE = "about:blank";
function isDebuggableUrl(url) {
  if (!url) return true;
  return url.startsWith("http://") || url.startsWith("https://") || url === "about:blank" || url.startsWith("data:");
}
function isSafeNavigationUrl(url) {
  return url.startsWith("http://") || url.startsWith("https://");
}
function normalizeUrlForComparison(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.port === "443" || parsed.protocol === "http:" && parsed.port === "80") {
      parsed.port = "";
    }
    const pathname = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}
function isTargetUrl(currentUrl, targetUrl) {
  return normalizeUrlForComparison(currentUrl) === normalizeUrlForComparison(targetUrl);
}
function getUrlOrigin(url) {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
function boundIdentityMatches(tab, snap) {
  if (typeof tab.id === "number" && tab.id !== snap.tabId) return false;
  const liveOrigin = getUrlOrigin(tab.url) ?? "";
  if (!snap.origin) return true;
  if (!liveOrigin) return true;
  return liveOrigin === snap.origin;
}
function assertBoundTabIdentity(leaseKey, session, tab) {
  if (!session.owned && session.bindIdentity && !boundIdentityMatches(tab, session.bindIdentity)) {
    automationSessions.delete(leaseKey);
    void persistRuntimeState();
    throw new CommandFailure(
      "bind_identity_mismatch",
      `Bound tab for session "${session.session}" no longer matches the snapshot taken at bind (${session.bindIdentity.origin}).`,
      'Focus the original tab and run "opencli browser bind" again.'
    );
  }
}
function enumerateCrossOriginFrames(tree) {
  const frames = [];
  function collect(node, accessibleOrigin) {
    for (const child of node.childFrames || []) {
      const frame = child.frame;
      const frameUrl = frame.url || frame.unreachableUrl || "";
      const frameOrigin = getUrlOrigin(frameUrl);
      if (accessibleOrigin && frameOrigin && frameOrigin === accessibleOrigin) {
        collect(child, frameOrigin);
        continue;
      }
      frames.push({
        index: frames.length,
        frameId: frame.id,
        url: frameUrl,
        name: frame.name || ""
      });
    }
  }
  const rootFrame = tree?.frameTree?.frame;
  const rootUrl = rootFrame?.url || rootFrame?.unreachableUrl || "";
  collect(tree.frameTree, getUrlOrigin(rootUrl));
  return frames;
}
function setLeaseSession(leaseKey, session) {
  if (session.preferredTabId !== null && closingTabs.has(session.preferredTabId)) {
    throw new CommandFailure("session_busy", "This tab is closing; wait for cleanup to finish.");
  }
  const existing = automationSessions.get(leaseKey);
  if (existing?.idleTimer) clearTimeout(existing.idleTimer);
  const timeout = getIdleTimeout(leaseKey);
  automationSessions.set(leaseKey, {
    ...makeSession(leaseKey, session),
    idleTimer: null,
    idleDeadlineAt: timeout <= 0 ? 0 : Date.now() + timeout,
    lastActivityAt: Date.now()
  });
  void persistRuntimeState();
}
async function resolveCommandTabId(cmd) {
  if (cmd.page) return resolveTabId$1(cmd.page);
  return void 0;
}
async function resolveTab(tabId, leaseKey, initialUrl, cmd) {
  const existingSession = automationSessions.get(leaseKey);
  if (tabId !== void 0) {
    try {
      const tab = await chrome.tabs.get(tabId);
      const session = existingSession;
      const trackedIds = session ? getSessionTabIds(session) : [];
      const matchesSession = trackedIds.includes(tabId);
      if (isDebuggableUrl(tab.url) && matchesSession) {
        if (session) assertBoundTabIdentity(leaseKey, session, tab);
        return { tabId, tab };
      }
      if (session && !session.owned) {
        throw new CommandFailure(
          matchesSession ? "bound_tab_not_debuggable" : "bound_tab_mismatch",
          matchesSession ? `Bound tab for session "${session.session}" is not debuggable (${tab.url ?? "unknown URL"}).` : `Target tab is not the tab bound to session "${session.session}".`,
          'Run "opencli browser bind" again on a debuggable http(s) tab.'
        );
      }
      if (!matchesSession) throw new CommandFailure("stale_page", "Page does not belong to this session.");
    } catch (err) {
      if (err instanceof CommandFailure) throw err;
      if (existingSession && !existingSession.owned) {
        automationSessions.delete(leaseKey);
        throw new CommandFailure(
          "bound_tab_gone",
          `Bound tab for session "${existingSession.session}" no longer exists.`,
          'Run "opencli browser bind" again, then retry the command.'
        );
      }
      console.warn(`[opencli] Tab ${tabId} no longer exists, re-resolving`);
    }
  }
  const existingPreferredTabId = existingSession?.preferredTabId ?? null;
  if (existingSession && existingPreferredTabId !== null) {
    const session = existingSession;
    try {
      const preferredTab = await chrome.tabs.get(existingPreferredTabId);
      if (isDebuggableUrl(preferredTab.url)) {
        assertBoundTabIdentity(leaseKey, session, preferredTab);
        return { tabId: preferredTab.id, tab: preferredTab };
      }
      if (!session.owned) {
        throw new CommandFailure(
          "bound_tab_not_debuggable",
          `Bound tab for session "${session.session}" is not debuggable (${preferredTab.url ?? "unknown URL"}).`,
          'Switch the tab to an http(s) page or run "opencli browser bind" on another tab.'
        );
      }
    } catch (err) {
      if (err instanceof CommandFailure) throw err;
      if (session.owned) {
        session.ownedTabIds.delete(existingPreferredTabId);
        for (const fallbackId of [...session.ownedTabIds].reverse()) {
          try {
            const fallbackTab = await chrome.tabs.get(fallbackId);
            if (isDebuggableUrl(fallbackTab.url)) {
              session.preferredTabId = fallbackId;
              void persistRuntimeState();
              return { tabId: fallbackId, tab: fallbackTab };
            }
          } catch {
            session.ownedTabIds.delete(fallbackId);
          }
        }
      }
      await removeLeaseSession(leaseKey);
      if (!session.owned) {
        throw new CommandFailure(
          "bound_tab_gone",
          `Bound tab for session "${session.session}" no longer exists.`,
          'Run "opencli browser bind" again, then retry the command.'
        );
      }
      return createOwnedTabLease(leaseKey, initialUrl, void 0, cmd);
    }
  }
  if (!existingSession || existingSession.owned && existingSession.preferredTabId === null) {
    return createOwnedTabLease(leaseKey, initialUrl, void 0, cmd);
  }
  if (!existingSession.owned) throw new CommandFailure("bound_tab_gone", "The bound tab is unavailable. Bind the session again.");
  return createOwnedTabLease(leaseKey, initialUrl, existingSession, cmd);
}
async function pageScopedResult(id, tabId, data) {
  try {
    return { id, ok: true, data, page: await resolveTargetId(tabId) };
  } catch {
    throw new CommandFailure(
      "command_result_unknown",
      "The page identity was lost after dispatch.",
      "Verify the action in Chrome before retrying."
    );
  }
}
async function resolveTabId(tabId, leaseKey, initialUrl, cmd) {
  const resolved = await resolveTab(tabId, leaseKey, initialUrl, cmd);
  return resolved.tabId;
}
async function resolvePageTabId(cmd, leaseKey) {
  return resolveTabId(await resolveCommandTabId(cmd), leaseKey, void 0, cmd);
}
async function listAutomationTabs(leaseKey) {
  const session = automationSessions.get(leaseKey);
  if (!session) return [];
  if (!session.owned) {
    if (session.preferredTabId === null) return [];
    try {
      return [await chrome.tabs.get(session.preferredTabId)];
    } catch {
      automationSessions.delete(leaseKey);
      return [];
    }
  }
  const trackedIds = getSessionTabIds(session);
  if (trackedIds.length > 0) {
    const liveTabs = [];
    let pruned = false;
    for (const id of trackedIds) {
      try {
        liveTabs.push(await chrome.tabs.get(id));
      } catch {
        session.ownedTabIds.delete(id);
        pruned = true;
      }
    }
    if (liveTabs.length === 0) {
      automationSessions.delete(leaseKey);
      void persistRuntimeState();
      return [];
    }
    if (session.preferredTabId !== null && !liveTabs.some((t) => t.id === session.preferredTabId)) {
      session.preferredTabId = liveTabs[liveTabs.length - 1].id ?? null;
      pruned = true;
    }
    if (pruned) void persistRuntimeState();
    return liveTabs;
  }
  try {
    return await chrome.tabs.query({ windowId: session.windowId });
  } catch {
    automationSessions.delete(leaseKey);
    return [];
  }
}
async function listAutomationWebTabs(leaseKey) {
  const tabs = await listAutomationTabs(leaseKey);
  return tabs.filter((tab) => isDebuggableUrl(tab.url));
}
function commandBudgetMs(cmd) {
  if (typeof cmd.deadlineAt === "number" && cmd.deadlineAt > 0) {
    const remaining = cmd.deadlineAt - Date.now();
    if (remaining <= 0) throw new CommandFailure("command_expired", "Command expired before dispatch.");
    return Math.max(1, remaining - Math.min(5e3, Math.floor(remaining / 5)));
  }
  if (typeof cmd.timeout === "number" && cmd.timeout > 0) {
    return Math.max(1e4, cmd.timeout * 1e3 - 5e3);
  }
  return void 0;
}
function classifyExtensionError(message) {
  if (/Inspected target navigated|Target closed/.test(message)) return "target_navigated";
  if (/Detached while handling command/.test(message)) return "detached_mid_command";
  if (/CDP command .* timed out/.test(message)) return "cdp_timeout";
  if (/attach failed|Debugger is not attached/.test(message)) return "attach_failed";
  if (/No tab with id|no longer exists|No window with id/.test(message)) return "tab_gone";
  return void 0;
}
function errorResult(id, err) {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof CommandFailure) {
    return { id, ok: false, error: message, errorCode: err.code, ...err.hint ? { errorHint: err.hint } : {} };
  }
  const errorCode = classifyExtensionError(message);
  return { id, ok: false, error: message, ...errorCode ? { errorCode } : {} };
}
async function settleAfterNavigation(cmd, leaseKey, tabId, code) {
  const session = automationSessions.get(leaseKey);
  const matchesLease = (tab) => {
    if (!session || automationSessions.get(leaseKey) !== session || !isDebuggableUrl(tab.url)) return false;
    if (!session.owned) {
      if (session.preferredTabId !== tabId) return false;
      assertBoundTabIdentity(leaseKey, session, tab);
      return true;
    }
    const tracked = getSessionTabIds(session);
    if (tracked.length > 0) return tracked.includes(tabId);
    return tab.windowId === session.windowId;
  };
  const initial = await chrome.tabs.get(tabId);
  if (!matchesLease(initial) || initial.pendingUrl) throw new CommandFailure("stale_page", "Navigation target is no longer available.");
  const url = initial.url;
  const run = () => evaluateAsync(tabId, code, getSurfaceFromKey(leaseKey) === "browser", commandBudgetMs(cmd));
  let cancellation;
  const onDetach = (source, reason) => {
    if (reason === "canceled_by_user" && (source.tabId === tabId || source.targetId === cmd.page)) {
      cancellation = { id: cmd.id, ok: false, errorCode: "detached_mid_command", error: "Debugger cancelled by the user." };
    }
  };
  const stillCurrent = async () => {
    const [tab, targets] = await Promise.all([chrome.tabs.get(tabId), chrome.debugger.getTargets()]);
    if (cancellation || !url || tab.url !== url || tab.pendingUrl || !matchesLease(tab) || cmd.deadlineAt != null && Date.now() >= cmd.deadlineAt) return false;
    return targets.some((t) => t.type === "page" && t.tabId === tabId && t.id === cmd.page);
  };
  chrome.debugger.onDetach.addListener(onDetach);
  try {
    const data = await run();
    return cancellation ?? pageScopedResult(cmd.id, tabId, data);
  } catch (err) {
    if (cancellation) return cancellation;
    const failure = errorResult(cmd.id, err);
    if (failure.errorCode !== "detached_mid_command") return failure;
    try {
      if (!await stillCurrent()) return cancellation ?? failure;
      const data = await run();
      if (await stillCurrent()) return { id: cmd.id, ok: true, data, page: cmd.page };
    } catch {
    }
    return cancellation ?? failure;
  } finally {
    chrome.debugger.onDetach.removeListener(onDetach);
  }
}
async function handleExec(cmd, leaseKey) {
  if (!cmd.code) return { id: cmd.id, ok: false, error: "Missing code" };
  try {
    const cmdTabId = await resolveCommandTabId(cmd);
    if (cmd.navigationSettle === true) {
      if (cmdTabId === void 0 || cmd.frameIndex != null) throw new CommandFailure("stale_page", "Expected the navigation target.");
      return await settleAfterNavigation(cmd, leaseKey, cmdTabId, cmd.code);
    }
    const tabId = await resolveTabId(cmdTabId, leaseKey, void 0, cmd);
    const aggressive = getSurfaceFromKey(leaseKey) === "browser";
    if (cmd.frameIndex != null) {
      const tree = await getFrameTree(tabId);
      const frames = await withFrameTargets(tabId, tree, enumerateCrossOriginFrames(tree));
      if (cmd.frameIndex < 0 || cmd.frameIndex >= frames.length) {
        return { id: cmd.id, ok: false, error: `Frame index ${cmd.frameIndex} out of range (${frames.length} cross-origin frames available)` };
      }
      const data2 = await evaluateInFrame(tabId, cmd.code, frames[cmd.frameIndex].frameId, aggressive, commandBudgetMs(cmd));
      return pageScopedResult(cmd.id, tabId, data2);
    }
    const data = await evaluateAsync(tabId, cmd.code, aggressive, commandBudgetMs(cmd));
    return pageScopedResult(cmd.id, tabId, data);
  } catch (err) {
    return errorResult(cmd.id, err);
  }
}
async function handleFrames(cmd, leaseKey) {
  const tabId = await resolvePageTabId(cmd, leaseKey);
  try {
    const tree = await getFrameTree(tabId);
    const frames = await withFrameTargets(tabId, tree, enumerateCrossOriginFrames(tree));
    return { id: cmd.id, ok: true, data: frames };
  } catch (err) {
    return errorResult(cmd.id, err);
  }
}
const INTERNAL_NON_FRAME_URL_RE = /^(?:devtools|chrome|chrome-extension|chrome-untrusted|edge):/i;
function collectFrameTreeIds(node, out) {
  if (!node || typeof node !== "object") return;
  if (typeof node.frame?.id === "string" && node.frame.id) {
    out.add(node.frame.id);
  }
  if (Array.isArray(node.childFrames)) {
    for (const child of node.childFrames) {
      collectFrameTreeIds(child, out);
    }
  }
}
async function withFrameTargets(tabId, tree, frames) {
  const oopif = typeof getIframeTargets === "function" ? await getIframeTargets(tabId).catch(() => []) : [];
  const known = new Set(frames.map((frame) => frame.frameId));
  collectFrameTreeIds(tree?.frameTree, known);
  const rootUrl = typeof tree?.frameTree?.frame?.url === "string" ? tree.frameTree.frame.url : "";
  const merged = [...frames];
  for (const target of [...oopif].sort((a, b) => a.targetId.localeCompare(b.targetId))) {
    if (known.has(target.targetId)) continue;
    if (INTERNAL_NON_FRAME_URL_RE.test(target.url)) continue;
    if (rootUrl && target.url === rootUrl) continue;
    merged.push({ index: merged.length, frameId: target.targetId, url: target.url, name: target.name });
  }
  return merged;
}
function preferOwnedTab(leaseKey, tabId) {
  const session = automationSessions.get(leaseKey);
  if (!session?.owned) return;
  const merged = /* @__PURE__ */ new Set([...getSessionTabIds(session), tabId]);
  setLeaseSession(leaseKey, {
    session: session.session,
    surface: session.surface,
    kind: session.kind,
    windowId: session.windowId,
    owned: true,
    preferredTabId: tabId,
    ownedTabIds: merged
  });
}
async function handleNavigate(cmd, leaseKey) {
  if (!cmd.url) return { id: cmd.id, ok: false, error: "Missing url" };
  if (!isSafeNavigationUrl(cmd.url)) {
    return { id: cmd.id, ok: false, error: "Blocked URL scheme -- only http:// and https:// are allowed" };
  }
  const cmdTabId = await resolveCommandTabId(cmd);
  const resolved = await resolveTab(cmdTabId, leaseKey, void 0, cmd);
  const tabId = resolved.tabId;
  const beforeTab = resolved.tab ?? await chrome.tabs.get(tabId);
  const beforeNormalized = normalizeUrlForComparison(beforeTab.url);
  const targetUrl = cmd.url;
  if (beforeTab.status === "complete" && isTargetUrl(beforeTab.url, targetUrl)) {
    return pageScopedResult(cmd.id, tabId, { title: beforeTab.title, url: beforeTab.url, timedOut: false });
  }
  if (!hasActiveNetworkCapture(tabId)) {
    await detach(tabId);
  }
  await chromeMutation("tabs.update", () => chrome.tabs.update(tabId, { url: targetUrl }), cmd);
  let timedOut = false;
  await new Promise((resolve) => {
    let settled = false;
    let checkTimer = null;
    let timeoutTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      if (checkTimer) clearTimeout(checkTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      resolve();
    };
    const isNavigationDone = (url) => {
      return isTargetUrl(url, targetUrl) || normalizeUrlForComparison(url) !== beforeNormalized;
    };
    const listener = (id, info, tab2) => {
      if (id !== tabId) return;
      if (info.status === "complete" && isNavigationDone(tab2.url ?? info.url)) {
        finish();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    checkTimer = setTimeout(async () => {
      try {
        const currentTab = await chrome.tabs.get(tabId);
        if (currentTab.status === "complete" && isNavigationDone(currentTab.url)) {
          finish();
        }
      } catch {
      }
    }, 100);
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      console.warn(`[opencli] Navigate to ${targetUrl} timed out after 15s`);
      finish();
    }, 15e3);
  });
  let tab = await chrome.tabs.get(tabId);
  const postNavigationSession = automationSessions.get(leaseKey);
  if (postNavigationSession && tab.windowId !== postNavigationSession.windowId) {
    console.warn(`[opencli] Tab ${tabId} drifted to window ${tab.windowId} during navigation, moving back to ${postNavigationSession.windowId}`);
    try {
      await chrome.tabs.move(tabId, { windowId: postNavigationSession.windowId, index: -1 });
      tab = await chrome.tabs.get(tabId);
    } catch (moveErr) {
      console.warn(`[opencli] Failed to recover drifted tab: ${moveErr}`);
    }
  }
  if (postNavigationSession && !postNavigationSession.owned && postNavigationSession.bindIdentity && tab.id !== void 0) {
    postNavigationSession.bindIdentity = {
      tabId: tab.id,
      url: tab.url ?? "",
      title: tab.title ?? "",
      origin: getUrlOrigin(tab.url) ?? ""
    };
    void persistRuntimeState();
  }
  return pageScopedResult(cmd.id, tabId, { title: tab.title, url: tab.url, timedOut });
}
async function handleTabs(cmd, leaseKey) {
  const session = automationSessions.get(leaseKey);
  if (session && !session.owned && cmd.op !== "list") {
    return {
      id: cmd.id,
      ok: false,
      errorCode: "bound_tab_mutation_blocked",
      error: `Session "${session.session}" is bound to a user tab; tab new/select/close requires an owned OpenCLI session.`,
      errorHint: "Unbind the session first, or use a different session for owned OpenCLI tabs."
    };
  }
  switch (cmd.op) {
    case "list": {
      const tabs = await listAutomationWebTabs(leaseKey);
      const data = await Promise.all(tabs.map(async (t, i) => {
        let page;
        try {
          page = t.id ? await resolveTargetId(t.id) : void 0;
        } catch {
        }
        return { index: i, page, url: t.url, title: t.title, active: t.active };
      }));
      return { id: cmd.id, ok: true, data };
    }
    case "new":
    case "new-fresh": {
      if (cmd.url && !isSafeNavigationUrl(cmd.url)) {
        return { id: cmd.id, ok: false, error: "Blocked URL scheme -- only http:// and https:// are allowed" };
      }
      const created = await createOwnedTabLease(leaseKey, cmd.url, session, cmd);
      return pageScopedResult(cmd.id, created.tabId, { url: created.tab?.url });
    }
    case "close": {
      const closeTargetInLease = async (targetTabId) => {
        const closedPage = await resolveTargetId(targetTabId).catch(() => void 0);
        const currentSession = automationSessions.get(leaseKey);
        if (currentSession?.owned) {
          const tracked = getSessionTabIds(currentSession);
          const remaining = tracked.filter((id) => id !== targetTabId);
          if (tracked.length > 0 && remaining.length === 0) {
            await releaseLease(leaseKey);
          } else {
            currentSession.ownedTabIds.delete(targetTabId);
            if (currentSession.preferredTabId === targetTabId) {
              currentSession.preferredTabId = remaining[remaining.length - 1] ?? null;
            }
            if (!isTabSharedWithOtherLease(leaseKey, targetTabId)) {
              await safeDetach(targetTabId);
              await chrome.tabs.remove(targetTabId);
              evictTab(targetTabId);
            }
            await persistRuntimeState();
          }
          return { id: cmd.id, ok: true, data: { closed: closedPage } };
        }
        if (currentSession?.preferredTabId === targetTabId) {
          await releaseLease(leaseKey);
        } else {
          await safeDetach(targetTabId);
          await chrome.tabs.remove(targetTabId);
        }
        return { id: cmd.id, ok: true, data: { closed: closedPage } };
      };
      if (cmd.index !== void 0) {
        const tabs = await listAutomationWebTabs(leaseKey);
        const target = tabs[cmd.index];
        if (!target?.id) return { id: cmd.id, ok: false, error: `Tab index ${cmd.index} not found` };
        return closeTargetInLease(target.id);
      }
      if (cmd.page !== void 0 && session?.owned) {
        let tabId2;
        try {
          tabId2 = await resolveCommandTabId(cmd);
        } catch {
          return { id: cmd.id, ok: false, error: `Page no longer exists` };
        }
        if (tabId2 === void 0) {
          return { id: cmd.id, ok: false, error: `Page no longer exists` };
        }
        let tab;
        try {
          tab = await chrome.tabs.get(tabId2);
        } catch {
          return { id: cmd.id, ok: false, error: `Page no longer exists` };
        }
        if (!session.ownedTabIds.has(tabId2) && session.preferredTabId !== tabId2 && tab.windowId !== session.windowId) {
          return { id: cmd.id, ok: false, error: `Page is not in the automation container` };
        }
        return closeTargetInLease(tabId2);
      }
      const tabId = await resolvePageTabId(cmd, leaseKey);
      return closeTargetInLease(tabId);
    }
    case "select": {
      if (cmd.index === void 0 && cmd.page === void 0)
        return { id: cmd.id, ok: false, error: "Missing index or page" };
      const cmdTabId = await resolveCommandTabId(cmd);
      if (cmdTabId !== void 0) {
        const session2 = automationSessions.get(leaseKey);
        let tab;
        try {
          tab = await chrome.tabs.get(cmdTabId);
        } catch {
          return { id: cmd.id, ok: false, error: `Page no longer exists` };
        }
        if (!session2 || !session2.ownedTabIds.has(cmdTabId) && session2.preferredTabId !== cmdTabId && tab.windowId !== session2.windowId) {
          return { id: cmd.id, ok: false, error: `Page is not in the automation container` };
        }
        await chrome.tabs.update(cmdTabId, { active: true });
        preferOwnedTab(leaseKey, cmdTabId);
        return pageScopedResult(cmd.id, cmdTabId, { selected: true });
      }
      const tabs = await listAutomationWebTabs(leaseKey);
      const target = tabs[cmd.index];
      if (!target?.id) return { id: cmd.id, ok: false, error: `Tab index ${cmd.index} not found` };
      await chrome.tabs.update(target.id, { active: true });
      preferOwnedTab(leaseKey, target.id);
      return pageScopedResult(cmd.id, target.id, { selected: true });
    }
    default:
      return { id: cmd.id, ok: false, error: `Unknown tabs op: ${cmd.op}` };
  }
}
async function handleListSessions(cmd) {
  await workerReady;
  const entries = await Promise.all([...automationSessions.values()].map(async (lease) => {
    const rawTabs = [];
    const trackedIds = getSessionTabIds(lease);
    if (trackedIds.length > 0) {
      for (const id of trackedIds) {
        try {
          const tab = await chrome.tabs.get(id);
          if (isDebuggableUrl(tab.url)) rawTabs.push(tab);
        } catch {
        }
      }
    } else {
      try {
        const winTabs = await chrome.tabs.query({ windowId: lease.windowId });
        rawTabs.push(...winTabs.filter((t) => isDebuggableUrl(t.url)));
      } catch {
      }
    }
    const tabs = await Promise.all(rawTabs.map(async (tab) => {
      let page;
      if (tab.id !== void 0) {
        try {
          page = await resolveTargetId(tab.id);
        } catch {
        }
      }
      return {
        ...page ? { page } : {},
        ...tab.url !== void 0 ? { url: tab.url } : {},
        ...tab.title !== void 0 ? { title: tab.title } : {},
        active: !!tab.active
      };
    }));
    return {
      session: lease.session,
      surface: lease.surface,
      kind: lease.kind,
      ownership: lease.ownership,
      lifecycle: lease.lifecycle,
      windowRole: lease.windowRole,
      contextId: lease.contextId,
      windowId: lease.windowId,
      tabs,
      lastActivityAt: lease.lastActivityAt ?? null,
      idleDeadlineAt: lease.idleDeadlineAt > 0 ? lease.idleDeadlineAt : null
    };
  }));
  entries.sort((a, b) => a.surface.localeCompare(b.surface) || a.session.localeCompare(b.session));
  return { id: cmd.id, ok: true, data: { sessions: entries } };
}
async function handleCloseWindow(cmd, leaseKey) {
  if (cmd.action === "close-owned-tab") {
    return withLeaseMutation(async () => {
      if ((activeCommandCounts.get(leaseKey) ?? 0) > 1) {
        throw new CommandFailure("session_busy", "Cannot close a tab while another command is using this session.");
      }
      closingLeases.add(leaseKey);
      const closingTabIds = [];
      try {
        const session = automationSessions.get(leaseKey);
        if (!session?.owned) {
          await releaseLeaseUnlocked(leaseKey);
          return { id: cmd.id, ok: true, data: { closed: true, session: getSessionFromKey(leaseKey), tabCleanup: "no-owned-tab" } };
        }
        const tabIds = getSessionTabIds(session);
        if (tabIds.length === 0) {
          throw new CommandFailure("owned_tab_identity_missing", "Cannot close an owned lease without a tab identity.");
        }
        if (tabIds.some((id) => isTabSharedWithOtherLease(leaseKey, id))) {
          throw new CommandFailure("session_busy", "Another session also uses this tab; release that session before closing it.");
        }
        const role = getOwnedWindowRole(leaseKey);
        const liveToClose = [];
        for (const id of tabIds) {
          closingTabIds.push(id);
          closingTabs.add(id);
          try {
            const tab = await chrome.tabs.get(id);
            if (tab.pendingUrl || !hasOwnedPlacement(tab, session.windowId, role)) {
              if (tabIds.length === 1) {
                throw new CommandFailure(
                  "owned_tab_identity_missing",
                  "The leased tab moved or is navigating. It was left open.",
                  "Check the tab in Chrome before retrying cleanup."
                );
              }
              continue;
            }
            liveToClose.push(tab);
          } catch (err) {
            if (err instanceof CommandFailure || tabIds.length === 1) throw err;
          }
        }
        for (const tab of liveToClose) {
          const tabId = tab.id;
          if (tabGroupsAvailable && tab.groupId !== void 0 && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
            await chrome.tabs.ungroup(tabId);
          }
          await safeDetach(tabId);
          await chrome.tabs.remove(tabId);
          evictTab(tabId);
        }
        await removeLeaseSession(leaseKey);
        return { id: cmd.id, ok: true, data: { closed: true, session: session.session, tabCleanup: "closed-owned-tab" } };
      } finally {
        closingLeases.delete(leaseKey);
        for (const id of closingTabIds) closingTabs.delete(id);
      }
    });
  }
  const sessionName = automationSessions.get(leaseKey)?.session ?? getSessionFromKey(leaseKey);
  await releaseLease(leaseKey);
  return { id: cmd.id, ok: true, data: { closed: true, session: sessionName } };
}
async function handleNetworkCaptureStart(cmd, leaseKey) {
  const tabId = await resolvePageTabId(cmd, leaseKey);
  try {
    await startNetworkCapture(tabId, cmd.pattern);
    return pageScopedResult(cmd.id, tabId, { started: true });
  } catch (err) {
    return errorResult(cmd.id, err);
  }
}
async function handleNetworkCaptureRead(cmd, leaseKey) {
  const tabId = await resolvePageTabId(cmd, leaseKey);
  try {
    const entries = await readNetworkCapture(tabId, cmd.retainIncomplete === true);
    // LoreLab only receives subtitle URLs, status and responses. Never forward request
    // bodies, cookies, authorization headers or response headers from the player.
    const data = entries.map(({url, responseStatus, responsePreview, captureComplete, responseBodyTruncated}) =>
      ({url, responseStatus, responsePreview, captureComplete, responseBodyTruncated}));
    return pageScopedResult(cmd.id, tabId, data);
  } catch (err) {
    return errorResult(cmd.id, err);
  }
}
async function releaseLease(leaseKey, { idle = false } = {}) {
  const original = automationSessions.get(leaseKey);
  const deadline = original?.idleDeadlineAt;
  await withLeaseMutation(async () => {
    if (automationSessions.get(leaseKey) !== original) return;
    const active = activeCommandCounts.get(leaseKey) ?? 0;
    if (idle && (active > 0 || original?.idleDeadlineAt !== deadline)) return;
    if (active > 1) throw new CommandFailure("session_busy", "Another command is using this session.");
    closingLeases.add(leaseKey);
    try {
      await releaseLeaseUnlocked(leaseKey);
    } finally {
      closingLeases.delete(leaseKey);
    }
  });
}
// Air: retire only an exact, unused placeholder. Queue the check with acquisitions,
// so the next adapter can still claim its window before the idle page finishes.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete" || !tab?.url?.startsWith(chrome.runtime.getURL(PAGE) + "#")) return;
  void withLeaseMutation(async () => {
    for (const role of ["automation", "interactive"]) {
      if (!live() || (await idlePlaceholderUrl(role)) !== tab.url) continue;
      const idle = await inspectIdleWindow(tab.url, role, getReservedIdleTabs(), false);
      if (!idle || idle.tabId !== tabId || idle.windowId !== tab.windowId || idle.groupId !== null) return;
      const current = await chrome.tabs.get(tabId);
      if (current.pendingUrl || current.pinned || current.url !== tab.url ||
          current.windowId !== idle.windowId || getReservedIdleTabs().has(tabId)) return;
      await chrome.tabs.remove(tabId);
      if ((await idlePlaceholderUrl(role)) === tab.url) await chrome.storage.local.remove(markerKey(role));
      return;
    }
  }).catch(() => {});
});
async function releaseLeaseUnlocked(leaseKey) {
  const session = automationSessions.get(leaseKey);
  if (!session) return removeLeaseSession(leaseKey);
  if (!session.owned) {
    const boundTabId = session.preferredTabId;
    if (boundTabId !== null && !isTabSharedWithOtherLease(leaseKey, boundTabId)) {
      await safeDetach(boundTabId);
    }
    return removeLeaseSession(leaseKey);
  }
  const allTabIds = getSessionTabIds(session);
  const unsharedIds = allTabIds.filter((id) => !isTabSharedWithOtherLease(leaseKey, id));
  if (unsharedIds.length === 0) {
    return removeLeaseSession(leaseKey);
  }
  const role = getOwnedWindowRole(leaseKey);
  const extraIds = unsharedIds.slice(0, -1);
  for (const extraId of extraIds) {
    closingTabs.add(extraId);
    try {
      await safeDetach(extraId);
      evictTab(extraId);
      const extraTab = await chrome.tabs.get(extraId).catch(() => null);
      if (extraTab && !extraTab.pendingUrl && hasOwnedPlacement(extraTab, session.windowId, role)) {
        if (tabGroupsAvailable && extraTab.groupId !== void 0 && extraTab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && (interactiveGroupLedger.has(extraTab.groupId) || ownedContainers.interactive.groupId === extraTab.groupId)) {
          await chrome.tabs.ungroup(extraId).catch(() => {
          });
        }
        await chrome.tabs.remove(extraId).catch(() => {
        });
      }
    } finally {
      closingTabs.delete(extraId);
    }
  }
  const tabId = unsharedIds[unsharedIds.length - 1];
  closingTabs.add(tabId);
  try {
    await safeDetach(tabId);
    evictTab(tabId);
    const tab = await chrome.tabs.get(tabId);
    if (tab.pendingUrl || !hasOwnedPlacement(tab, session.windowId, role)) return;
    const otherOwned = [...automationSessions.entries()].some(([key, lease]) => key !== leaseKey && lease.owned && lease.windowId === session.windowId && (lease.preferredTabId !== null || lease.ownedTabIds.size > 0));
    if (otherOwned) {
      await chrome.tabs.remove(tabId);
      return;
    }
    const idleUrl = await parkIdleTab(role, tabId, session.windowId);
    const current = await chrome.tabs.get(tabId);
    if (current.pendingUrl || !hasOwnedPlacement(current, session.windowId, role) || current.url !== tab.url) return;
    await chrome.tabs.update(tabId, { url: idleUrl ?? BLANK_PAGE });
    if (role === "interactive" && idleUrl) {
      if (tabGroupsAvailable && current.groupId !== void 0 && current.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
        const groupId = current.groupId;
        await chrome.tabs.ungroup(tabId);
        interactiveGroupLedger.delete(groupId);
      }
      ownedContainers.interactive.groupId = null;
      ownedContainers.interactive.windowId = session.windowId;
    }
  } catch (error) {
    console.warn("[opencli] Could not park released tab", tabId, error);
  } finally {
    closingTabs.delete(tabId);
    await removeLeaseSession(leaseKey);
  }
}
async function reconcileTargetLeaseRegistry() {
  const registry = await readRegistry();
  interactiveGroupLedger.clear();
  for (const id of registry.ownedContainers.interactive.groupIds) interactiveGroupLedger.add(id);
  for (const role of Object.keys(ownedContainers)) {
    ownedContainers[role].windowId = registry.ownedContainers[role]?.windowId ?? null;
    const windowId = ownedContainers[role].windowId;
    if (windowId !== null) {
      try {
        await chrome.windows.get(windowId);
      } catch {
        ownedContainers[role].windowId = null;
      }
    }
  }
  automationSessions.clear();
  for (const [leaseKey, stored] of Object.entries(registry.leases)) {
    const isBound = stored.kind === "bound" || stored.owned === false;
    const candidateIds = [];
    if (!isBound && Array.isArray(stored.ownedTabIds)) {
      for (const id of stored.ownedTabIds) {
        if (typeof id === "number" && !candidateIds.includes(id)) candidateIds.push(id);
      }
    }
    if (typeof stored.preferredTabId === "number" && !candidateIds.includes(stored.preferredTabId)) {
      candidateIds.push(stored.preferredTabId);
    }
    if (candidateIds.length === 0) continue;
    try {
      const role = getOwnedWindowRole(leaseKey);
      const validTabs = [];
      for (const candidateId of candidateIds) {
        try {
          const tab = await chrome.tabs.get(candidateId);
          if (!isDebuggableUrl(tab.url)) continue;
          if (!isBound && !hasOwnedPlacement(tab, stored.windowId, role)) continue;
          if (isBound) {
            const snap = stored.bindIdentity;
            if (snap && !boundIdentityMatches(tab, snap)) continue;
          }
          validTabs.push(tab);
        } catch {
        }
      }
      if (validTabs.length === 0) continue;
      if (stored.lifecycle === "ephemeral" || stored.lifecycle === "persistent" || stored.lifecycle === "pinned") {
        setSessionOverride(leaseKey, { lifecycle: stored.lifecycle });
      }
      const preferredTab = validTabs.find((t) => t.id === stored.preferredTabId) ?? validTabs[validTabs.length - 1];
      const preferredTabId = preferredTab.id;
      const session = makeSession(leaseKey, {
        session: typeof stored.session === "string" ? stored.session : getSessionFromKey(leaseKey),
        surface: stored.surface === "adapter" ? "adapter" : getSurfaceFromKey(leaseKey),
        kind: isBound ? "bound" : "owned",
        windowId: preferredTab.windowId,
        owned: !isBound,
        preferredTabId,
        ownedTabIds: isBound ? [] : validTabs.map((t) => t.id).filter((id) => typeof id === "number"),
        ...stored.bindIdentity ? { bindIdentity: stored.bindIdentity } : {}
      });
      automationSessions.set(leaseKey, {
        ...session,
        idleTimer: null,
        idleDeadlineAt: stored.idleDeadlineAt,
        lastActivityAt: typeof stored.lastActivityAt === "number" ? stored.lastActivityAt : typeof stored.updatedAt === "number" ? stored.updatedAt : void 0
      });
      if (session.owned && ownedContainers[role].windowId === null) ownedContainers[role].windowId = preferredTab.windowId;
    } catch {
    }
  }
  const expired = [];
  for (const [key, session] of automationSessions) {
    const timeout = getIdleTimeout(key);
    if (timeout <= 0) continue;
    const remaining = session.idleDeadlineAt > 0 ? session.idleDeadlineAt - Date.now() : timeout;
    if (remaining <= 0) expired.push(key);
    else resetWindowIdleTimer(key, remaining);
  }
  for (const key of expired) await releaseLease(key, { idle: true });
  try {
    const group = await ensureOwnedContainerGroup("interactive", null, []);
    const container = ownedContainers.interactive;
    if (!group && !hasBrowserAnchor(container.windowId)) {
      const idle = await findIdleWindow("interactive", getReservedIdleTabs(), tabGroupsAvailable);
      container.windowId = idle?.windowId ?? null;
    }
  } catch (err) {
    console.warn(`[opencli] Startup interactive group convergence failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  await persistRuntimeState();
}
async function handleBind(cmd, leaseKey) {
  let boundTab;
  const requestedUrl = typeof cmd.url === "string" && cmd.url.trim() ? cmd.url.trim() : typeof cmd.bindUrl === "string" && cmd.bindUrl.trim() ? cmd.bindUrl.trim() : void 0;
  const hasExplicitTabId = typeof cmd.bindTabId === "number";
  if (cmd.page || hasExplicitTabId || requestedUrl) {
    let named = [];
    if (cmd.page || hasExplicitTabId) {
      try {
        const resolvedTabId = cmd.page ? await resolveTabId$1(cmd.page) : cmd.bindTabId;
        const tab = await chrome.tabs.get(resolvedTabId);
        if (tab && (!requestedUrl || isTargetUrl(tab.url, requestedUrl))) {
          named = [tab];
        }
      } catch {
        named = [];
      }
    } else if (requestedUrl) {
      named = (await chrome.tabs.query({})).filter((tab) => isTargetUrl(tab.url, requestedUrl));
    }
    if (named.length !== 1 || !isDebuggableUrl(named[0].url)) {
      const namedLabel = cmd.page ?? (hasExplicitTabId ? `tab ${cmd.bindTabId}` : void 0);
      const error = named.length > 1 ? `${named.length} tabs match ${requestedUrl}` : namedLabel && requestedUrl ? `The named tab ${namedLabel} is missing, not debuggable, or does not match ${requestedUrl}` : "The named tab is missing or not debuggable";
      return {
        id: cmd.id,
        ok: false,
        errorCode: "bound_tab_not_found",
        error,
        errorHint: "Name exactly one debuggable tab by page (targetId), tabId, or exact URL."
      };
    }
    boundTab = named[0];
  } else {
    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const fallbackTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    boundTab = activeTabs.find((tab) => isDebuggableUrl(tab.url)) ?? fallbackTabs.find((tab) => isDebuggableUrl(tab.url));
  }
  if (!boundTab?.id) {
    return {
      id: cmd.id,
      ok: false,
      errorCode: "bound_tab_not_found",
      error: "No debuggable tab found in the current window",
      errorHint: "Focus the target Chrome tab/window, then retry bind."
    };
  }
  const existing = automationSessions.get(leaseKey);
  if (existing?.owned) {
    await releaseLease(leaseKey);
  }
  const current = automationSessions.get(leaseKey);
  if (current && !current.owned && current.preferredTabId !== null && current.preferredTabId !== boundTab.id) {
    await detach(current.preferredTabId).catch(() => {
    });
  }
  const bindIdentity = {
    tabId: boundTab.id,
    url: boundTab.url ?? "",
    title: boundTab.title ?? "",
    origin: getUrlOrigin(boundTab.url) ?? ""
  };
  setLeaseSession(leaseKey, {
    session: getSessionFromKey(leaseKey),
    surface: getSurfaceFromKey(leaseKey),
    kind: "bound",
    windowId: boundTab.windowId,
    owned: false,
    preferredTabId: boundTab.id,
    bindIdentity
  });
  resetWindowIdleTimer(leaseKey);
  console.log(`[opencli] Session ${getSessionFromKey(leaseKey)} explicitly bound to tab ${boundTab.id} (${boundTab.url})`);
  return pageScopedResult(cmd.id, boundTab.id, {
    url: boundTab.url,
    title: boundTab.title,
    session: getSessionFromKey(leaseKey),
    identity: bindIdentity
  });
}
async function handoffOwnedTab(leaseKey, session, tabId) {
  const pageId = await resolveTargetId(tabId).catch(() => void 0);
  if (!isTabSharedWithOtherLease(leaseKey, tabId)) {
    await safeDetach(tabId);
  }
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tabGroupsAvailable && tab.groupId !== void 0 && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && (interactiveGroupLedger.has(tab.groupId) || ownedContainers.interactive.groupId === tab.groupId)) {
      const groupId = tab.groupId;
      await chrome.tabs.ungroup(tabId).catch(() => {
      });
      const remainingInGroup = await chrome.tabs.query({ groupId }).catch(() => []);
      if (remainingInGroup.length === 0) {
        interactiveGroupLedger.delete(groupId);
        if (ownedContainers.interactive.groupId === groupId) {
          ownedContainers.interactive.groupId = null;
        }
      }
    }
  } catch {
  }
  const role = getOwnedWindowRole(leaseKey);
  const otherOwnedInWindow = [...automationSessions.entries()].some(([key, lease]) => key !== leaseKey && lease.owned && lease.windowId === session.windowId && (lease.preferredTabId !== null || lease.ownedTabIds.size > 0));
  if (!otherOwnedInWindow && ownedContainers[role].windowId === session.windowId) {
    ownedContainers[role].windowId = null;
  }
  return pageId;
}
async function handleFinish(cmd, leaseKey) {
  const mode = cmd.finishMode ?? "handoff";
  if (mode !== "handoff" && mode !== "close") {
    throw new CommandFailure("invalid_finish_mode", 'Expected finishMode "handoff" or "close".');
  }
  return withLeaseMutation(async () => {
    if ((activeCommandCounts.get(leaseKey) ?? 0) > 1) {
      throw new CommandFailure("session_busy", "Cannot finish a session while another command is running on it.");
    }
    const session = automationSessions.get(leaseKey);
    const sessionName = session?.session ?? getSessionFromKey(leaseKey);
    if (!session) {
      sessionOverrides.delete(leaseKey);
      scheduleIdleAlarm(leaseKey, IDLE_TIMEOUT_NONE);
      return {
        id: cmd.id,
        ok: true,
        data: { finished: true, session: sessionName, mode, handedOffPages: [], closedPages: [] }
      };
    }
    closingLeases.add(leaseKey);
    try {
      if (!session.owned) {
        const handedOffPages2 = [];
        if (session.preferredTabId !== null) {
          const pageId = await resolveTargetId(session.preferredTabId).catch(() => void 0);
          if (pageId) handedOffPages2.push(pageId);
          if (!isTabSharedWithOtherLease(leaseKey, session.preferredTabId)) {
            await safeDetach(session.preferredTabId);
          }
        }
        await removeLeaseSession(leaseKey);
        return {
          id: cmd.id,
          ok: true,
          data: { finished: true, session: sessionName, mode, ownership: "borrowed", handedOffPages: handedOffPages2, closedPages: [] }
        };
      }
      const tabIds = getSessionTabIds(session);
      const keepTabIds = /* @__PURE__ */ new Set();
      if (mode === "handoff") {
        for (const id of tabIds) keepTabIds.add(id);
      } else if (Array.isArray(cmd.keepPages) && cmd.keepPages.length > 0) {
        for (const pageTargetId of cmd.keepPages) {
          const resolvedId = await resolveTabId$1(pageTargetId).catch(() => void 0);
          if (resolvedId !== void 0 && tabIds.includes(resolvedId)) {
            keepTabIds.add(resolvedId);
          }
        }
      }
      const handedOffPages = [];
      const closedPages = [];
      if (keepTabIds.size === 0 && mode === "close") {
        for (const id of tabIds) {
          const pageId = await resolveTargetId(id).catch(() => void 0);
          if (pageId) closedPages.push(pageId);
        }
        await releaseLeaseUnlocked(leaseKey);
        return {
          id: cmd.id,
          ok: true,
          data: { finished: true, session: sessionName, mode, ownership: "owned", handedOffPages, closedPages }
        };
      }
      const role = getOwnedWindowRole(leaseKey);
      for (const id of tabIds) {
        if (keepTabIds.has(id)) {
          const pageId = await handoffOwnedTab(leaseKey, session, id);
          if (pageId) handedOffPages.push(pageId);
        } else {
          const pageId = await resolveTargetId(id).catch(() => void 0);
          if (!isTabSharedWithOtherLease(leaseKey, id)) {
            closingTabs.add(id);
            try {
              const tab = await chrome.tabs.get(id).catch(() => null);
              await safeDetach(id);
              if (tab && !tab.pendingUrl && hasOwnedPlacement(tab, session.windowId, role)) {
                if (tabGroupsAvailable && tab.groupId !== void 0 && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && (interactiveGroupLedger.has(tab.groupId) || ownedContainers.interactive.groupId === tab.groupId)) {
                  await chrome.tabs.ungroup(id).catch(() => {
                  });
                }
                await chrome.tabs.remove(id).catch(() => {
                });
                evictTab(id);
                if (pageId) closedPages.push(pageId);
              }
            } finally {
              closingTabs.delete(id);
            }
          }
        }
      }
      await removeLeaseSession(leaseKey);
      return {
        id: cmd.id,
        ok: true,
        data: { finished: true, session: sessionName, mode, ownership: "owned", handedOffPages, closedPages }
      };
    } finally {
      closingLeases.delete(leaseKey);
    }
  });
}
  // Air owns settings, including reconnect. Shutdown never closes a user's tab.
  return {
    connect,
    async status() {
      await workerReady;
      return {
        connected: ws?.readyState === WebSocket.OPEN,
        contextId: currentContextId,
        busy: activeCommandCounts.size > 0,
      };
    },
    stop() {
      const socket = ws;
      ws = null;
      if (socket) {
        stopWsKeepalive(socket);
        socket.close();
      }
      if (reconnectTimer) clearTimeout(reconnectTimer);
      for (const session of automationSessions.values()) {
        if (session.idleTimer) clearTimeout(session.idleTimer);
      }
      return [JOURNAL_KEY, REGISTRY_KEY];
    }
  };
}
