# Air Browser 的来源与致谢

Air Browser 从 [Volair](https://github.com/0xTotoroX/volair) 的浏览器扩展拆分，保留[原项目的 MIT 许可](LICENSE)。构建和安装在本仓库内完成。

## Air 吉祥物和 LoreLab

小煤球图标、原版悬浮交互、吸附算法及动效来自 Totoro 的 [LoreLab 浏览器扩展](https://github.com/0xTotoroX/lorelab/tree/main/extension)，经权利人授权按 [MIT](LICENSES/LoreLab-Air-MIT.txt) 用于 Air。Air 增加通用动作分派、独立开关和可选的主次入口。素材位于 [assets/icons](assets/icons)，交互实现见 [mascot](src/browser/mascot/AGENTS.md)。

接入 LoreLab 时，离线组件随附 `lorelab/NOTICE.txt`，包含相应版权和 Markdown 渲染依赖许可。本机消息主机和命令行由 LoreLab 仓库单独维护，沿用各自许可。

## 网站增强

编写页面规则时查阅了下列项目。部分定位网页元素的选择器相同或相似。Air 独立管理网站权限、启停、动态加载与样式撤销。

| 项目 | 参考内容 | 上游许可与署名 |
| --- | --- | --- |
| [ithome purer](https://github.com/niefufeng/ithome-purer) | IT之家导航、新闻、文章及搜索页的布局 | niefufeng，项目说明标注 MIT |
| [YouTube Row Fixer](https://github.com/sapondanaisriwan/youtube-row-fixer) | 视频网格、频道宽度和 Shorts 区域 | Sapondanai Sriwan，[MIT](LICENSES/youtube-row-fixer.txt) |
| [Minimal Theme for Twitter / X](https://github.com/typefully/minimal-twitter) | 时间线布局、导航栏与浮动入口 | Mailbrew Inc，[MIT](LICENSES/minimal-twitter.txt) |

## X 本地过滤与账号分析

[FeedSieve v0.24.0](https://github.com/realchendahuang/feedsieve/tree/v0.24.0) · Copyright (c) 2026 FeedSieve contributors · [MIT 许可全文](LICENSES/FeedSieve-MIT.txt)，随扩展分发。

- [本地行为分析](src/browser/xtools/radar.ts) 改编自 [passive-ai-radar.ts](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/packages/detector/src/passive-ai-radar.ts) 和同目录的 normalize.ts、detect.ts。内联文本与账号规范化，去掉云端分流。Air 独立处理页面取样、资料核对、保护名单和提示。
- [引流与虚假赠送短语](src/browser/xtools/phrases.ts) 仅取 [official.json](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/community/keyword-packs/official.json) 的两个分类和短语（版本 2026.11.08.1）。Air 在本机结合上下文判断。没有附带社区账号数据、在线订阅或第三方模型调用。
- 标记、可撤回折叠及个人关键词导入参考 FeedSieve 的交互与导出格式。

## 功能与接口参考

- [Rewind for X 推文回看](https://chromewebstore.google.com/detail/ejigodeghgpnkcicikcfmhiedgdecdal) 0.2.1 的首页可见范围、搜索筛选及旧记录字段。Air 自行实现页面观察、去重、IndexedDB 存储和管理界面，未打包该扩展的代码、图标或 OCR 资源。

- [Dark Reader](https://github.com/darkreader/darkreader) 的深色显示和媒体保护思路。Air 使用自己的颜色规则，未集成 Dark Reader 引擎。
- [Gloam Timezone Extension](https://github.com/Valaciel/Gloam-Timezone-Extension) 的按站点时区设计。Air 的日期和格式化处理独立实现，不打包该 GPL 项目的脚本。
- WebRTC Network Limiter（The WebRTC project authors）的四种网络策略。Air 直接调用浏览器提供的隐私设置接口。
- [Chromium](https://github.com/chromium/chromium) 的已保存标签组字段。具体格式和源文件见[本机核对](README.md#ego-lite-本机核对)。

## 资源与可选本机组件

- 早期字标使用 Rodrigo Fuenzalida 和 Nicolas Massi 的 Pirata One。仓库保留字体文件和 [SIL OFL 1.1](assets/fonts/OFL-PirataOne.txt)。当前首页使用系统字体 Georgia。
- 通用包不包含 ego lite 核对程序。若分发经本机编译的核对程序，须随附 [LevelDB](https://github.com/google/leveldb/blob/main/LICENSE) 和 [Snappy](https://github.com/google/snappy/blob/main/COPYING) 各自的版权声明、许可和免责声明。
