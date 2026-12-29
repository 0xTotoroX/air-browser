// [INPUT] 用户选定的导出格式，或尚未保存的默认值
// [OUTPUT] 只保存格式名称，下一次打开导出页时生效
// [ROLE] 在本机设置与 Cookie 管理窗之间复用偏好，不存站点、选中项或正文
import type { Format } from "./formats";

export const formatLabels = { ask: "每次询问", json: "JSON", netscape: "Netscape", header: "Cookie 请求头" };
export const formatKey = "air.cookies.exportFormat.v1";
export type Preference = Format | "ask";

export function preference(value: unknown): Preference {
  return typeof value === "string" && Object.hasOwn(formatLabels, value) ? (value as Preference) : "ask";
}
export async function exportDefault() {
  return preference((await chrome.storage.local.get(formatKey))[formatKey]);
}
export async function setExportDefault(value: string) {
  const next = preference(value);
  if (next !== value) throw Error("无法识别的导出格式。");
  await chrome.storage.local.set({ [formatKey]: next });
  if ((await exportDefault()) !== next) throw Error("导出偏好已变化，请重新核对。");
}
