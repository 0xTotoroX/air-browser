// [INPUT] 已启用的 Air 工具、X 增强和可选的 LoreLab 动作
// [OUTPUT] 悬浮开关、可自选的动作、本站可见性与位置导入
// [ROLE] 小煤球是 Air 的通用入口，位置和显示选择不依赖总结服务
import { button, el, text, toggle } from "../ui/controls";
import { readSite } from "../enhancements/config";
import { ensureAccess } from "../core/grant";
import { allSites, readAll } from "../core/settings";
import { pageURL, readSoot, bundled } from "../soot/config";
import {
  actions,
  available,
  slots,
  parseMascot,
  mascotKey,
  hiddenKey,
  positionKey,
  type Mascot,
} from "./actions";
type Commit = (
  op: () => Promise<unknown>,
  control?: HTMLInputElement | HTMLButtonElement | HTMLSelectElement,
) => Promise<void>;
async function edit(key: keyof Mascot, value: string | boolean) {
  if (key === "enabled" && value) await ensureAccess({ origins: allSites });
  const saved = await chrome.runtime.sendMessage({ type: "air.mascot.edit", key, value });
  if (!saved?.ok) throw Error(saved?.message || "小煤球设置未保存");
}
export function dockSettings(input: unknown) {
  if (!input || typeof input !== "object") throw Error("请选择小煤球位置设置");
  const data = input as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  const point = (data[positionKey] ?? data.lorelabSummaryPosition) as { x?: number; y?: number } | undefined;
  if (
    point &&
    [point.x, point.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)
  )
    result[positionKey] = { x: point.x, y: point.y };
  const prefix = hiddenKey("");
  for (const [key, value] of Object.entries(data)) {
    const knownPrefix = key.startsWith(prefix) ? prefix : "lorelabDockHidden:";
    if (!key.startsWith(knownPrefix) || value !== true) continue;
    const origin = key.slice(knownPrefix.length);
    if (pageURL(origin)?.origin === origin) result[hiddenKey(origin)] = true;
  }
  if (!Object.keys(result).length) throw Error("未找到有效位置或隐藏站点");
  return result;
}

export async function mascotSettings(row: (title: string) => HTMLDivElement, commit: Commit, site?: string) {
  const host = el("section", { className: "summary-settings" });
  const cfg = parseMascot((await chrome.storage.local.get(mascotKey))[mascotKey]);
  function line(title: string, checked: boolean, save: (on: boolean) => Promise<unknown>) {
    const item = row(title);
    const input = toggle(title, checked);
    input.onchange = () => void commit(() => save(input.checked), input);
    item.append(input);
    host.append(item);
  }
  host.append(text("h2", "网页快捷操作"));
  line("显示悬浮小煤球", cfg.enabled, (on) => edit("enabled", on));
  if (!cfg.enabled) return host;
  const [features, summary] = await Promise.all([readAll(), readSoot()]);
  summary.enabled = summary.enabled && bundled();
  const choices = available(features, summary, (await readSite("x")).enabled),
    layout = slots(cfg, choices);
  for (const [k, title] of [
    ["primary", "点击小煤球"],
    ["secondary", "展开后的快捷按钮"],
  ] as const) {
    const item = row(title),
      select = el("select", { attrs: { "aria-label": title } });
    for (const id of choices)
      if (k === "primary" || id !== layout.primary)
        select.append(new Option(actions[id].label, id, false, id === layout[k]));
    select.onchange = () => void commit(() => edit(k, select.value), select);
    item.append(select);
    host.append(item);
  }
  const origin = site && pageURL(site)?.origin;
  const names = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  const keys = names.filter((k) => k.startsWith(hiddenKey("")));
  const stored = await chrome.storage.local.get(keys);
  if (origin)
    line("在 " + new URL(origin).hostname + " 显示", !stored[hiddenKey(origin)], (on) =>
      on
        ? chrome.storage.local.remove(hiddenKey(origin))
        : chrome.storage.local.set({ [hiddenKey(origin)]: true }),
    );
  const blocked = Object.keys(stored).filter(
    (k) => k.startsWith(hiddenKey("")) && stored[k] === true && k !== hiddenKey(origin || ""),
  );
  if (blocked.length) {
    host.append(text("h2", "已隐藏的网站"));
    for (const k of blocked.sort()) {
      const item = row(k.slice(hiddenKey("").length));
      const reset = button("恢复 " + k.slice(hiddenKey("").length), undefined, "恢复显示");
      reset.onclick = () => void commit(() => chrome.storage.local.remove(k), reset);
      item.append(reset);
      host.append(item);
    }
  }
  const position = row("悬浮位置");
  const savedPosition = (await chrome.storage.local.get(positionKey))[positionKey] as
    { x?: unknown; y?: unknown } | undefined;
  if (savedPosition && typeof savedPosition.y === "number" && typeof savedPosition.x === "number") {
    const where =
      savedPosition.x === 1
        ? "右侧"
        : savedPosition.x === 0
          ? "左侧"
          : savedPosition.y === 0
            ? "顶部"
            : savedPosition.y === 1
              ? "底部"
              : "自定义";
    position.title =
      where + " · " + Math.round(savedPosition.x * 100) + "% / " + Math.round(savedPosition.y * 100) + "%";
  }
  const reset = button("恢复默认位置", undefined, "恢复默认");
  const load = button("导入小煤球位置和隐藏站点", undefined, "导入旧设置");
  const file = el("input", { type: "file", attrs: { accept: ".json,application/json" } });
  file.hidden = true;
  reset.onclick = () => void commit(() => chrome.storage.local.remove(positionKey), reset);
  load.onclick = () => file.click();
  file.onchange = () => {
    const source = file.files?.[0];
    file.value = "";
    if (!source) return;
    void commit(async () => {
      if (source.size > 524288) throw Error("设置文件过大");
      const values = dockSettings(JSON.parse(await source.text()));
      await chrome.storage.local.set(values);
      const actual = await chrome.storage.local.get(Object.keys(values));
      if (Object.keys(values).some((k) => JSON.stringify(values[k]) !== JSON.stringify(actual[k])))
        throw Error("旧设置导入后核对失败");
    }, load);
  };
  position.append(load, reset, file);
  host.append(position);
  return host;
}
