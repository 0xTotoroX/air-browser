// [INPUT] 用户明确提供的 LoreLab 离线组件，或已经安装的版本
// [OUTPUT] 仅接入固定文件、模块命令和按需申请的权限
// [ROLE] 在 Air 安装事务内校验组件契约和内容一致性，普通升级保留原组件
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const summaryCommand = "summarize-current-video";
export const moduleFiles = [
  "background.js",
  "page.js",
  "frame.js",
  "frame.css",
  "sidepanel.html",
  "sidepanel.js",
  "sidepanel.css",
  "NOTICE.txt",
];

export function readComponent(dir) {
  const read = (name) => {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size || stat.size > 4 * 1024 * 1024)
      throw Error("LoreLab 组件文件缺失或无效 " + name);
    return fs.readFileSync(file);
  };
  const descriptor = read("module.json");
  const { id, api, version, files } = JSON.parse(descriptor);
  if (
    id !== "lorelab.summary" ||
    api !== 1 ||
    typeof version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !files ||
    Object.keys(files).length !== moduleFiles.length
  )
    throw Error("不支持的 LoreLab 组件，请用当前版本重新构建");
  const items = new Map([["module.json", descriptor]]);
  for (const name of moduleFiles) {
    const data = read(name);
    if (createHash("sha256").update(data).digest("hex") !== files[name])
      throw Error("LoreLab 组件校验未通过 " + name);
    items.set(name, data);
  }
  return items;
}

export function prepareLoreLab(changes, destination, installed, source) {
  const prior = installed?.name === "Air" && Object.hasOwn(installed?.commands ?? {}, summaryCommand);
  if (!prior && !source) return;
  const target = path.join(destination, "lorelab");
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || (!prior && fs.readdirSync(target).length)))
    throw Error("lorelab 目录已被其他文件占用");
  const bundle = readComponent(source || target);
  // 普通升级不需要 LoreLab 源码，不下载代码，也不覆盖上次安装的组件。
  if (source) for (const [name, bytes] of bundle) changes.set(path.join(target, name), bytes);
  const manifest = path.join(destination, "manifest.json");
  const next = JSON.parse(changes.get(manifest));
  next.commands[summaryCommand] = { description: "通过小煤球总结当前网页或视频" };
  for (const permission of ["sidePanel", "declarativeNetRequestWithHostAccess", "nativeMessaging"])
    if (!next.permissions.includes(permission) && !next.optional_permissions.includes(permission)) {
      next.optional_permissions.push(permission);
    }
  changes.set(manifest, JSON.stringify(next, null, 2) + "\n");
}
