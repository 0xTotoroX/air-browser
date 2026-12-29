// [INPUT] 本仓库固定的上游版本、Air 构建和显式安装参数
// [OUTPUT] 可随本机 LoreLab 安装、升级或移除的 OpenCLI 组件
// [ROLE] 调试权限无法动态申请，只在单独选入该组件的私有安装中声明
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const names = ["bridge.js", "idle.html", "LICENSE", "NOTICE.txt"];
const command = "summarize-current-video";

export function buildOpenCLI(root) {
  const target = path.join(root, "build/opencli");
  fs.mkdirSync(target, { recursive: true });
  execFileSync(
    process.env.AIR_BUN || "bun",
    [
      "build",
      path.join(root, "src/browser/soot/opencli/worker.ts"),
      "--outfile",
      path.join(target, names[0]),
      "--target=browser",
      "--format=iife",
      "--minify",
    ],
    { stdio: "inherit" },
  );
  for (const name of names.slice(1))
    fs.copyFileSync(path.join(root, "vendor/opencli", name), path.join(target, name));
}

export function prepareOpenCLI(changes, destination, installed, add, remove) {
  const target = path.join(destination, "opencli");
  const manifest = path.join(destination, "manifest.json");
  const prior =
    installed?.name === "Air" &&
    !!installed.commands?.[command] &&
    installed.permissions?.includes("debugger");
  if (prior) {
    const notice = path.join(target, "NOTICE.txt");
    if (
      !fs.lstatSync(target, { throwIfNoEntry: false })?.isDirectory() ||
      !fs.lstatSync(notice, { throwIfNoEntry: false })?.isFile() ||
      !fs.readFileSync(notice, "utf8").startsWith("OpenCLI Browser Bridge ")
    ) {
      throw Error("无法核对原 OpenCLI 组件，请先检查安装目录。");
    }
  }
  if (remove && (!prior || add)) throw Error("只能移除已安装的 Air OpenCLI 组件。");
  if (!prior && !add) return;
  const next = JSON.parse(changes.get(manifest));
  if (!next.commands?.[command]) throw Error("OpenCLI 需要先安装 LoreLab 组件。");
  const folder = fs.lstatSync(target, { throwIfNoEntry: false });
  if (folder && (!folder.isDirectory() || (!prior && fs.readdirSync(target).length)))
    throw Error("opencli 目录已被其他文件占用。");
  for (const name of names) {
    const file = path.join(target, name);
    const before = fs.lstatSync(file, { throwIfNoEntry: false });
    if (before && !before.isFile()) throw Error("OpenCLI 组件目标无效 " + name);
    if (remove) {
      if (before) changes.set(file, null);
    } else {
      const source = path.join(import.meta.dirname, "build/opencli", name);
      if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) throw Error("请先构建 OpenCLI 组件。");
      changes.set(file, fs.readFileSync(source));
    }
  }
  if (!remove) next.permissions.push("debugger");
  changes.set(manifest, JSON.stringify(next, null, 2) + "\n");
}
