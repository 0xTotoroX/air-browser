# 设计手册生成脚本

> 上级 [项目地图](../AGENTS.md) · [设计手册](../design/AGENTS.md)

从仓库根生成离线页面。构建和安装扩展不需要运行此命令。

## 成员

- [design.mjs](design.mjs) — 调用 Bun 打包[样例](../design/examples/index.ts)，装配主题与[状态](../design/catalog/index.mjs)，生成 `artifacts/design-system/index.html` 和 `catalog.json`。
