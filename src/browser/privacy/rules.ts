// [INPUT] 本机偏好和 HTTP(S) 网站。
// [OUTPUT] 仅指定网站、全站默认、单站自选或排除的确定结果。
// [POS] 配置页、脚本登记和已打开页面共用的纯规则。
// [PROTOCOL] 只接受完整的单站匹配，不从其他工具推断启用范围。
export const zoneKey = "air.timezone.v1";
export type Zones = {
  enabled:boolean;
  everywhere:boolean;
  defaultZone:string;
  rules:Record<string,string>; // 空值为保持系统时区，* 为使用默认时区
};

export function origin(input:string) {
  const value = input.trim();
  if (!value || /[\s*\\]/.test(value)) return;
  try {
    const url = new URL(value.includes("://") ? value : "https://"+value);
    if (/^https?:$/.test(url.protocol) && url.hostname && !value.includes("@"))
      return url.protocol+"//"+url.hostname+"/*";
  } catch {}
}

export function choice(settings:Zones, pattern:string) {
  if (!settings.enabled) return "";
  const value = settings.rules[pattern] ?? (settings.everywhere ? "*" : "");
  return value === "*" ? settings.defaultZone : value;
}
