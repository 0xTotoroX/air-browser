# 离线设计手册

> 上级 [项目地图](../AGENTS.md) · [设计与验收](../DESIGN.md#离线设计手册)

在根目录运行 `node scripts/design.mjs`。仅在 `artifacts/design-system/` 生成 `index.html` 和 `catalog.json`。

## 成员

- [design.mjs](design.mjs) — 样例清单、用途、参数、来源和扩展主题装配，调用 Bun 打包。
- [design-sample.ts](design-sample.ts) — 网页工具开关与网站授权控件，保存与权限只在内存模拟。
- [design-kit.mjs](design-kit.mjs) — 从共用模板同步的离线展示器，核对来源并呈现状态、参数、主题、尺寸和对照。业务差异留在样例与入口。
