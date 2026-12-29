// [INPUT] 本仓库的源文件、静态资源与 Bun
// [OUTPUT] 可独立安装的 Air 插件目录
// [ROLE] 只写构建目录，不访问个人配置
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildOpenCLI } from "./opencli-package.mjs";
import { browserManifest, browserScripts, browserStatic, featureIDs, icons, retiredFiles, zoneNames, zoneFile } from "./browser-package.mjs";

const root = import.meta.dirname;
const [name, ...extra] = process.argv.slice(2);
if (name !== "browser" || extra.length) throw new Error("用法：node build.mjs browser");
const output = path.join(root, "build", name);
fs.mkdirSync(output, { recursive: true });

for (const [file, entry] of Object.entries(browserScripts)) {
  execFileSync(process.env.AIR_BUN || "bun", [
    "build", path.join(root, "src", entry), "--outfile", path.join(output, file),
    "--target=browser", file === "newtab.js" ? "--format=esm" : "--format=iife",
    "--define", "AIR_INCLUDED=" + JSON.stringify(featureIDs),
    ...(["mascot.js","popup.js"].includes(file)?["--define", "AIR_MASCOT_IMAGE=" + JSON.stringify("data:image/png;base64,"+fs.readFileSync(path.join(root,"assets/icons/128.png"),"base64"))]:[]),
    "--minify",
  ], { stdio: "inherit" });
}
const files = { ...browserStatic, "default-bookmarks.json": "bookmarks.json" };
for (const [source, destination] of Object.entries(files)) {
  const input = path.join(root, "src", source);
  fs.mkdirSync(path.dirname(path.join(output,destination)),{recursive:true});
  if (destination.endsWith(".css")) {
    const {palette, switchStyle} = await import("./src/browser/ui/theme.mjs");
    const controls = destination === "tools.css" ? switchStyle : "";
    fs.writeFileSync(path.join(output, destination),
      `:root {${palette}}\n${controls}${fs.readFileSync(input, "utf8")}`);
  } else fs.copyFileSync(input, path.join(output, destination));
}
for (const asset of Object.values(icons)) {
  const destination = path.join(output, asset);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(root, "assets", asset), destination);
}

// 独立图标地址避免升级后沿用旧标签的站点图标缓存。
fs.copyFileSync(path.join(root,"assets/icons/128.png"),path.join(output,"icons/soot.png"));

// MAIN 脚本不能同步读取扩展配置。每个站只登记一个带时区常量的静态入口。
const clock = execFileSync(process.env.AIR_BUN || "bun", [
  "build", path.join(root, "src/browser/privacy/clock.ts"), "--target=browser", "--format=iife", "--minify",
], {encoding:"utf8"});
if (!clock.includes("__AIR_ZONE__")) throw Error("网页时区入口缺失");
fs.mkdirSync(path.join(output,"zones"), {recursive:true});
for (const zone of zoneNames) {
  if (!/^[A-Za-z0-9_/-]+$/.test(zone)) throw Error("时区名称无效");
  fs.writeFileSync(path.join(output,zoneFile(zone)),clock.replaceAll("__AIR_ZONE__",zone));
}
for (const script of retiredFiles) fs.rmSync(path.join(output, script), { force: true });
fs.writeFileSync(path.join(output, "manifest.json"), JSON.stringify(browserManifest, null, 2) + "\n");

// 专用组件放在默认扩展目录以外，只有显式安装才引入。
buildOpenCLI(root);
console.log(output);
