// [INPUT] LoreLab 安装标记、连接偏好和授予的可选权限
// [OUTPUT] 设置页与专用后台共用的状态和请求边界
// [ROLE] 通用安装不带桥接程序，不能通过设置或消息获取调试权限
import { bundled, grants, hostPermission, readSoot } from "../config";

export const pluginVersion = "1.0.29";
export const profileKey = "air.opencli.profile.v1";
export const bridgeKey = "air.summary.opencli.v1";
export const messageType = "air.summary.opencli";
export const bridgeGrants: chrome.permissions.Permissions = { permissions: ["tabs", "tabGroups", "alarms"] };
export function installed() {
  return bundled() && !!chrome.runtime.getManifest().permissions?.includes("debugger");
}
export async function optedIn() {
  return (await chrome.storage.local.get(bridgeKey))[bridgeKey] === true;
}
export async function available() {
  const cfg = await readSoot();
  if (!installed() || !cfg.enabled || !cfg.local) return false;
  const permissions = [grants, hostPermission, bridgeGrants];
  return (await Promise.all(permissions.map((p) => chrome.permissions.contains(p)))).every(Boolean);
}
export function trusted(sender: chrome.runtime.MessageSender) {
  return (
    sender.id === chrome.runtime.id &&
    sender.frameId === 0 &&
    sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL("options.html") &&
    !sender.tab?.incognito
  );
}
export type BridgeState = {
  enabled: boolean;
  connected: boolean;
  busy: boolean;
  version: string;
  daemon?: string;
  error?: string;
};
