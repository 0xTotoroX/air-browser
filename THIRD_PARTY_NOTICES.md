# Air Browser 的来源与致谢

Air Browser 从 [Volair](https://github.com/0xTotoroX/volair) 的浏览器扩展拆分，保留[原项目的 MIT 许可](LICENSE)。构建和安装在本仓库内完成。

## Air 吉祥物和 LoreLab

小煤球图标、原版悬浮交互、吸附算法及动效来自 Totoro 的 [LoreLab 浏览器扩展](https://github.com/0xTotoroX/lorelab/tree/main/extension)，经权利人授权按 [MIT](LICENSES/LoreLab-Air-MIT.txt) 用于 Air。Air 增加通用动作分派、独立开关和可选的主次入口。素材位于 [assets/icons](assets/icons)，交互实现见 [mascot](src/browser/mascot/AGENTS.md)。

接入 LoreLab 时，离线组件随附 `lorelab/NOTICE.txt`，包含相应版权和 Markdown 渲染依赖许可。本机消息主机和命令行由 LoreLab 仓库单独维护。LoreLab 版的独立 `native/` 目录附带本机登记脚本、主机与公开字幕入口的源码和原 GPL-3.0 许可。命令行程序不随包分发。

## OpenCLI 浏览器连接

可选 LoreLab 组件复用 jackwener 和 OpenCLI 贡献者的 [Browser Bridge 1.0.29](https://github.com/jackwener/OpenCLI/tree/b5f7624f6fe6b77e13ea64216cb700a00c59b48d/extension)（OpenCLI v2.2.0，[Apache-2.0](vendor/opencli/LICENSE)）。[改动说明](vendor/opencli/NOTICE.txt)记录固定提交与原始文件摘要。保留连接协议、页面归属、命令去重、重连和空闲页。Air 限定可接受的采集请求，接管启停与状态，移除 Cookie 读取、文件操作、通用调试命令、全局日志转发及持久化回执正文。原品牌素材、弹窗、CLI 和各站点适配器不随 Air 发布。专用安装随附 `opencli/LICENSE` 和 `opencli/NOTICE.txt`。

## Cookie 管理

参考 Christophe Gagnier（Moustachauve）的 [Cookie-Editor v1.13.0](https://github.com/Moustachauve/cookie-editor/tree/v1.13.0)（[GPL-3.0](https://github.com/Moustachauve/cookie-editor/blob/v1.13.0/LICENSE)）的站点列表、行内编辑流程与 JSON、Netscape、请求头格式。Air 未复制或分发该扩展的源码、图标或样式。Air 的[独立实现](src/browser/cookies/AGENTS.md)使用浏览器的 [cookies](https://developer.chrome.com/docs/extensions/reference/api/cookies) 和 [permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions) 接口，增加来源文档核对、受保护项只读和导入预览。

## 网站增强

编写页面规则时查阅了下列项目。部分定位网页元素的选择器相同或相似。Air 独立管理网站权限、启停、动态加载与样式撤销。

| 项目 | 参考内容 | 上游许可与署名 |
| --- | --- | --- |
| [ithome purer](https://github.com/niefufeng/ithome-purer) | IT之家导航、新闻、文章及搜索页的布局 | niefufeng，项目说明标注 MIT |
| [YouTube Row Fixer](https://github.com/sapondanaisriwan/youtube-row-fixer) | 视频网格、频道宽度和 Shorts 区域 | Sapondanai Sriwan，[MIT](LICENSES/youtube-row-fixer.txt) |
| [Minimal Theme for Twitter / X](https://github.com/typefully/minimal-twitter) | 时间线布局、导航栏与浮动入口 | Mailbrew Inc，[MIT](LICENSES/minimal-twitter.txt) |

## X 本地过滤与账号分析

[FeedSieve v0.24.0](https://github.com/realchendahuang/feedsieve/tree/v0.24.0) · Copyright (c) 2026 FeedSieve contributors · [MIT 许可全文](LICENSES/FeedSieve-MIT.txt)，随扩展分发。

- [本地行为分析](src/browser/xtools/radar.ts) 改编自 [passive-ai-radar.ts](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/packages/detector/src/passive-ai-radar.ts) 和同目录的 normalize.ts、detect.ts。内联文本与账号规范化，去掉云端分流。Air 复用其中的开场、句式和快速回复特征，另加单条回复的套话组合、代写提示和误判保护。[回复内容分析](src/browser/xtools/reply-content.ts) 复用上述文本清洗、词组切分和 Jaccard 相似度计算。上文归属、同义表达对照、附和与跨作者模板判断、保护名单和提示由 Air 实现。
- [引流与虚假赠送短语](src/browser/xtools/phrases.ts) 仅取 [official.json](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/community/keyword-packs/official.json) 的两个分类和短语（版本 2026.11.08.1）。Air 在本机结合上下文判断。没有附带社区账号数据、在线订阅或第三方模型调用。
- [回复采集器](src/browser/xtools/collector.ts) 改编自 [evidence.ts](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/apps/extension/src/lib/ai-check/evidence.ts)，保留短链处理、发布时间换算、去重、样本阈值和目标作者上限。[后台采样](src/browser/xtools/sampler.ts) 改编自 [ai-check-runner.ts](https://github.com/realchendahuang/feedsieve/blob/v0.24.0/apps/extension/src/lib/ai-check/ai-check-runner.ts)，保留分批观察、滚动与停滞退出。改为只读新旧页面中已加载的公开回复，使用独立临时页和本地评分，未接入接口拦截、投票、上报或云端检测。
- 标记、可撤回折叠及个人关键词导入参考 FeedSieve 的交互与导出格式。

## Rewind for X

[Rewind for X 0.2.1](https://github.com/yetone/rewind-for-x) · Copyright (c) 2026 yetone · [MIT 许可全文](LICENSES/Rewind-for-X-MIT.txt)，随扩展分发。

- 复用并适配 [content.js](https://github.com/yetone/rewind-for-x/blob/main/content.js) 的抽屉布局、控件图形、时间分组、中日文检索、[回看图标](src/browser/xtools/capture.ts)、入口避让、头像、引用与媒体卡片。对应 [抽屉](src/browser/xtools/drawer.ts)、[入口](src/browser/xtools/drawer-host.ts)、[图文卡片](src/browser/xtools/cards.ts)、[检索](src/browser/xtools/model.ts)、rewind-drawer.html、rewind-drawer.css 和 rewind-cards.css。上游页面脚本的 Git 文件标识为 `43fe17c969c93d7ecef2cb778cb2eb62ad15ab72`。
- 保留 Air 的站点授权、隔离展示、可见性判断、IndexedDB 存储及独立管理页。未分发原版品牌图标、OCR 组件和模型。

## 功能与接口参考

- [Dark Reader](https://github.com/darkreader/darkreader) 的深色显示和媒体保护思路。Air 使用自己的颜色规则，未集成 Dark Reader 引擎。
- [Gloam Timezone Extension](https://github.com/Valaciel/Gloam-Timezone-Extension) 的按站点时区设计。Air 的日期和格式化处理独立实现，不打包该 GPL 项目的脚本。
- WebRTC Network Limiter（The WebRTC project authors）的四种网络策略。Air 直接调用浏览器提供的隐私设置接口。
- [Chromium](https://github.com/chromium/chromium) 的已保存标签组字段。具体格式和源文件见[本机核对](README.md#ego-lite-本机核对)。

## 资源与可选本机组件

- 早期字标使用 Rodrigo Fuenzalida 和 Nicolas Massi 的 Pirata One。仓库保留字体文件和 [SIL OFL 1.1](assets/fonts/OFL-PirataOne.txt)。当前首页使用系统字体 Georgia。
- 通用包不包含 ego lite 核对程序。若分发经本机编译的核对程序，须随附 [LevelDB](https://github.com/google/leveldb/blob/main/LICENSE) 和 [Snappy](https://github.com/google/snappy/blob/main/COPYING) 各自的版权声明、许可和免责声明。
