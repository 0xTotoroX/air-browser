// [INPUT] 扩展的色板、开关和设置样式及离线样例
// [OUTPUT] artifacts/design-system 下的离线设计手册与状态清单
// [ROLE] 本地设计检查入口，独立于扩展构建与安装
// [PROTOCOL] 功能状态改动时核对来源、失败恢复和窄栏表现
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { palette, switchStyle } from "../src/browser/ui/theme.mjs";
import { writeGuide } from "./design-kit.mjs";

const root = resolve(import.meta.dirname, "..");
const js = execFileSync(process.env.AIR_BUN || "bun", [
  "build", "./scripts/design-sample.ts", "--format=iife", "--target=browser", "--minify"
], { cwd: root, encoding: "utf8" });
const css = ":root {" + palette + "}\n" + switchStyle +
  readFileSync(join(root, "src/browser/ui/tools.css"), "utf8") +
  "\n#panel {padding: 20px; max-width: 640px; margin: auto}";
const colors = [["强调色", "--accent"], ["开启", "--on"], ["正文", "--ink"],
  ["页面", "--paper"], ["错误", "--danger"]];
writeGuide(root, join(root, "artifacts/design-system"), {
  name: "Air Browser",
  intro: "开关说明工具是否启用。网站授权单独操作，失败时让人知道当前还能做什么。",
  assets: { options: { js, css } },
  samples: [
    {
      id: "toggle", app: "options", name: "网页工具开关", height: 210, selector: ".switch", colors,
      sources: ["src/browser/ui/controls.ts#function toggle", "src/browser/ui/theme.mjs#switchStyle",
        "src/browser/ui/tools.css#.line.pending", "src/browser/options/index.ts#function modules"],
      fields: [["title", "工具名", "阅读模式"], ["enabled", "已启用", true]],
      states: [
        ["on", "开启", "点开关或用空格切换，确认期间不接受第二次提交。"],
        ["off", "关闭", "关闭后保留工具名称和开关，仍能键盘聚焦。", { enabled: false }],
        ["pending", "确认中", "保留目标状态，显示进度并暂时禁用开关。", {}, ["title"]],
        ["failed", "未保存", "显示上一次有效值和失败原因。再试一次后提示应消失。", { enabled: false }],
        ["long", "长名称", "把宽度调至 240 px，名称可换行，开关不被挤扁。", { title: "在当前网页自动启用专注阅读模式" }]
      ],
      note: "使用扩展的真实控件和主题。设置行在内存中模拟一次保存。"
    },
    {
      id: "permission", app: "options", name: "网站授权", height: 230, selector: ".line button", colors,
      sources: ["src/browser/ui/controls.ts#function button", "src/browser/ui/controls.ts#function showError",
        "src/browser/ui/tools.css#.revoke", "src/browser/options/index.ts#function sites"],
      fields: [["site", "示例域名", "example.org"]],
      states: [
        ["ask", "未授权", "先说明网站范围，只有点击授权后才改变示例状态。"],
        ["pending", "等待确认", "等待期间禁止重复操作，不能提前显示已授权。"],
        ["allowed", "已授权", "撤销动作写明后果，用警示色并保留范围。"],
        ["denied", "被拒绝", "拒绝后仍显示授权入口和具体原因，点击可模拟重试。"],
        ["long", "长域名", "名称在窄窗应可辨认，授权动作不能被裁掉。", { site: "reading.preview.documentation.example.org" }]
      ],
      note: "按钮在示例中切换授权状态，不调用浏览器权限接口。"
    }
  ]
});
