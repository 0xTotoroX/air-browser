# Air Browser 离线设计手册

> 上级 [项目地图](../AGENTS.md) · [设计规范](../DESIGN.md) · [生成命令](../scripts/design.mjs)

在仓库根运行 `node scripts/design.mjs`，输出到 `artifacts/design-system/`。手册独立打包，不申请浏览器权限。

## 成员

- [catalog/index.mjs](catalog/index.mjs) — 网页工具与网站授权的状态、参数和来源。
- [examples/index.ts](examples/index.ts) — 使用真实的工具开关和网站授权控件，模拟等待与重试。
- [examples/preview.css](examples/preview.css) — 设置行外层的留白和宽度限制。
- [fixtures/options.mjs](fixtures/options.mjs) — 演示用工具名、域名与失败消息。
- [kit.mjs](kit.mjs) — 共用展示器的同步副本，检查实现来源，生成离线手册与状态清单。产品特例留在本目录的样例和目录定义中。
