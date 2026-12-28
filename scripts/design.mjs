// [INPUT] 扩展的色板、开关和设置样式及离线样例
// [OUTPUT] artifacts/design-system 下的离线设计手册与状态清单
// [ROLE] 本地设计检查入口，独立于扩展构建与安装
// [PROTOCOL] 功能状态改动时核对来源、失败恢复和窄栏表现
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { palette, switchStyle } from "../src/browser/ui/theme.mjs";
import { writeGuide } from "../design/kit.mjs";

import { catalog } from "../design/catalog/index.mjs";

const root = resolve(import.meta.dirname, "..");
const js = execFileSync(process.env.AIR_BUN || "bun", [
  "build", "./design/examples/index.ts", "--format=iife", "--target=browser", "--minify"
], { cwd: root, encoding: "utf8" });
const css = ":root {" + palette + "}\n" + switchStyle +
  readFileSync(join(root, "src/browser/ui/tools.css"), "utf8") +
  readFileSync(join(root, "design/examples/preview.css"), "utf8");

writeGuide(root, join(root, "artifacts/design-system"), { ...catalog, assets: { options: { js, css } } });
