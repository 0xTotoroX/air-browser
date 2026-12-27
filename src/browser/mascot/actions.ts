// [INPUT] Air 工具、X 账号上下文、LoreLab 状态和用户选择
// [OUTPUT] 网页小煤球可用的快捷动作及主点击、次入口与更多菜单
// [ROLE] 动作列表与界面和业务处理分开，拒绝不可用入口
import { features, names, type Settings } from "../core/settings";
import type { SootSettings } from "../soot/config";
import type { Icon } from "../ui/controls";

export const mascotKey = "air.mascot.v1";
export const mascotScript = "air-mascot";
export const positionKey = "air.mascot.position";
export const hidePrefix = "air.mascot.hidden:";
export const hiddenKey = (origin: string) => hidePrefix + origin;
export const actions = {
  panel: { label: "网页工具", icon: "modules" },
  summarize: { label: "智能总结", icon: "summary" },
  chat: { label: "询问 Gemini", icon: "chat" },
  reader: { label: names.reader, icon: "reader" },
  outline: { label: names.outline, icon: "outline" },
  color: { label: names.color, icon: "color" },
  "image-preview": { label: names["image-preview"], icon: "image-preview" },
  pip: { label: names.pip, icon: "pip" },
  regenerate: { label: "重新总结", icon: "refresh" },
  local: { label: "本地总结", icon: "local" },
  "new-chat": { label: "新建对话", icon: "plus" },
  "x-account": { label: "分析 X 账号", icon: "account" },
  settings: { label: "Air 设置", icon: "settings" },
} as const satisfies Record<string, { label: string; icon: Icon }>;
export type Action = keyof typeof actions;
export const isAction = (v: unknown): v is Action => typeof v === "string" && Object.hasOwn(actions, v);
export type Mascot = { enabled: boolean; primary: Action; secondary: Action };
export function parseMascot(value?: unknown): Mascot {
  const v = value as Partial<Mascot> | undefined;
  return {
    enabled: v?.enabled === true,
    primary: isAction(v?.primary) ? v.primary : "summarize",
    secondary: isAction(v?.secondary) ? v.secondary : "chat",
  };
}
export function isSummary(action: Action) {
  return ["summarize", "chat", "regenerate", "local", "new-chat"].includes(action);
}
export function available(settings: Settings, summary: SootSettings, account = false): Action[] {
  return (Object.keys(actions) as Action[]).filter((action) => {
    if (action === "x-account") return account;
    if (isSummary(action)) return summary.enabled && (action !== "local" || summary.local);
    if (action === "panel" || action === "settings") return true;
    return features.some((id) => id === action && settings[id]?.enabled);
  });
}
export function slots(preference: Mascot, choices: Action[]) {
  const primary = choices.includes(preference.primary) ? preference.primary : "panel";
  const rest = choices.filter((id) => id !== primary);
  const secondary = rest.includes(preference.secondary) ? preference.secondary : rest[0];
  return { primary, secondary, more: rest.filter((a) => a !== secondary) };
}
