# 构建辅助脚本

> 上级 [项目地图](../AGENTS.md) · [设计手册](../design/AGENTS.md)

从仓库根运行。扩展的日常构建和安装不依赖这里的脚本。

## 成员

- [design.mjs](design.mjs) — 调用 Bun 打包[样例](../design/examples/index.ts)，装配主题与[状态](../design/catalog/index.mjs)，生成 `artifacts/design-system/index.html` 和 `catalog.json`。
- [release.py](release.py) — 使用空的安装目录生成可分发 ZIP 和摘要，不推送或上传。可选 LoreLab 版附[安装提示](lorelab-archive.md)。
