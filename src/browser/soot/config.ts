// [INPUT] 当前配置、可选浏览器权限与顶层站点
// [OUTPUT] LoreLab 的开关、授权范围和可注入网页判定
// [ROLE] 不根据其他工具的已有权限推断用户选择
export const sootKey = "air.summary.v1";
export const pageScript = "air-soot-page";
export const frameScript = "air-soot-gemini";
export const origins = ["https://*/*", "http://*/*"];
export const frameOrigin = "https://gemini.google.com/*";
export const grants:chrome.permissions.Permissions = { permissions: ["sidePanel", "declarativeNetRequestWithHostAccess"], origins };
export const hostPermission:chrome.permissions.Permissions = { permissions: ["nativeMessaging"] };
export type SootSettings = { enabled: boolean; covers: boolean; local: boolean };
export function parseSoot(raw?:unknown): SootSettings {
  const value=raw as Partial<SootSettings>|undefined;
  return { enabled: value?.enabled === true, covers: value?.covers !== false, local: value?.local === true };
}
export async function readSoot() {
  return parseSoot((await chrome.storage.local.get(sootKey))[sootKey]);
}
export function pageURL(raw?: string) {
  const url = raw ? URL.parse(raw) : null;
  return url && /^https?:$/.test(url.protocol) && !/(^|\.)gemini\.google\.com$/.test(url.hostname)
    ? url
    : undefined;
}

export const bundled = () => !!chrome.runtime.getManifest().commands?.["summarize-current-video"];
export const captionsKey = "lorelabShareBiliCaptions";
export type PanelAction = "chat" | "summarize" | "local" | "new-chat" | "regenerate";
