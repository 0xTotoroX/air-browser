# Air Browser

在 Chrome、ego lite 等 Chromium 浏览器中管理收藏与标签页，按需开启阅读、视频、图片、网页配色、隐私和网站增强工具。

先读[使用与安装](README.md)。界面变更查[设计系统](DESIGN.md)与[验收范围](DESIGN.md#按影响范围验收)。本项目独立构建、测试和发布，不引用相邻仓库中的源文件。以 browser-package.mjs 管理浏览器入口、资源和安装文件清单。保留用户扩展身份、收藏和排序。网页工具之间禁止直接导入业务实现，只有入口负责装配。

## 验证

从根目录运行 `node build.mjs browser` 和 `bun test --timeout 30000`。宿主验证使用隔离环境。升级或迁移时确认已保留原用户数据。个人内容、凭据、测试资料及本机路径不得提交。引入第三方代码或资源时核对来源及许可，更新[第三方说明](THIRD_PARTY_NOTICES.md)并核验分发内容。

## 成员

| 路径 | 职责 |
| --- | --- |
| [构建](build.mjs) · [安装](install.mjs) | 构建浏览器扩展，安装前检查目标并备份将被覆盖的文件 |
| [自动检查](.github/workflows/ci.yml) | 构建并运行本仓库测试，不发布或安装 |
| `src/utils.ts` | DOM 操作与排序工具 |
| [浏览器清单](browser-package.mjs) | 独立入口、可选权限、安装文件与旧文件清理清单 |
| `src/browser/ui/iris.mjs` | 仅浏览器 Air 使用的鸢尾紫色板，Obsidian 不依赖这个文件 |
| [Air 吉祥物](src/browser/mascot/AGENTS.md) · [素材](assets/icons/) | 产品图标、独立的网页快捷入口、位置与主次动作 |
| [LoreLab 接口](src/browser/soot/AGENTS.md) · [离线组件](lorelab-package.mjs) | 可选总结服务、工具栏动作、侧栏与授权，处理逻辑归 LoreLab |
| [权限回读](src/browser/core/grant.ts) | 在明确的开启动作中核对授权，未确认及时退出，不影响其他工具 |
| [浏览器工具](README.md#网页工具) · `src/browser/core/` | settings.ts 管理逐项配置和写入锁，shortcuts.ts 处理键码与输入保护，sites.ts 管理授权。dispatch.ts 只操作已核对的标签和文档，page.ts 在隔离环境控制每个功能的挂载、取消和清理 |
| [网站增强](README.md#网站增强) · [配置](src/browser/enhancements/config.ts)、[后台](src/browser/enhancements/background.ts)、[设置页](src/browser/options/enhancements.ts) | 每站独立保存和申请权限。后台只接受设置页的单项写入，管理登记、补装和撤销。入口随 [浏览器清单](browser-package.mjs) 打包 |
| [X 本地过滤](README.md#x-本地智能过滤) · [规则](src/browser/xtools/rules.ts) · [应用](src/browser/xtools/filter.ts) · [设置](src/browser/xtools/preferences.ts) | 个人规则和可见特征匹配，折叠先于回看。filters.html 和 filters.css 承载试算与个人设置导入。用 [离线规则](browser-filter.test.ts) 和 [隔离宿主](tests/browser/filter.chromium.mjs) 验证 |
| [X 回看](README.md#x-浏览历史) · [捕获](src/browser/xtools/capture.ts) · [后台](src/browser/xtools/background.ts) | 首页可见推文经来源和开关校验后写入。内容脚本只提交单条记录、分类数字或打开扩展页，禁止返回用户历史 |
| [回看数据](src/browser/xtools/model.ts) · [存储](src/browser/xtools/store.ts) · [页面](src/browser/xtools/view.ts) | 时间、媒体和去重，IndexedDB 事务，rewind.html 与 rewind.css 的检索和管理。合成回归见 [规则](browser-rewind.test.ts) 和 [宿主](tests/browser/rewind.chromium.mjs) |
| [站内样式](src/browser/enhancements/page.ts) · [IT之家](src/browser/enhancements/ithome.ts)、[YouTube](src/browser/enhancements/youtube.ts)、[X](src/browser/enhancements/x.ts) | 独立顶层脚本按路径和选项生成本地样式。页面切换和停用只撤回自己的效果。验证见 [规则测试](browser-enhancements.test.ts) 与 [隔离验收](tests/browser/enhancements.chromium.mjs) |
| [网络与隐私](README.md#网络与隐私) · `src/browser/privacy/`、`options/network.ts` | rules.ts 解析站点，timezone.ts 按权限维护独立登记，clock.ts 由 build.mjs 按 zones.json 生成静态时区脚本，watch.ts 在规则变化时释放当前页。webrtc.ts 单独申请隐私权限、核对控制权和实际策略，关闭只撤销自身设置。测试见 `browser-privacy.test.ts`、`tests/browser/privacy.chromium.mjs` |
| [标签页管理](README.md#标签页管理) · `src/browser/tabs/` | model.ts 只计算临时任务和重复项，controller.ts 核对页面后切换、标记或复用，view.ts 接入首页搜索。preferences.ts 核对可选权限和本机设置，background.ts 协调会话清理和定时器，idle.ts 只检查获准的后台网页。site-groups.ts 判断同站候选，grouping.ts 在单独开启后串行复核、复用或新建原生组，持久化防重摘要。禁止删除普通网页、跨窗移动或改名已有组。测试见 `browser-tabs.test.ts`、`tests/browser/tabs.chromium.mjs` 与 `tests/browser/grouping.chromium.mjs` |
| [ego lite 本机核对](README.md#ego-lite-本机核对) · `src/browser/tabs/saved-groups.ts`、`native-groups/` | 专用安装按配置绑定来源。本机程序仅在内存中读保存记录，以摘要核对，返回是否命中。仅对待新建批次复查，异常时暂停新建。禁止直接在浏览器目录打开数据库、写配置或启动常驻服务。验收见 `tests/browser/saved-groups.ego.mjs` 和 `saved-records.cc` |
| `src/browser/background.ts`、`entries/` | 事件后台核对脚本注册与权限，处理浏览器命令和跨帧调速，按标签显示当前视频倍速。图标与 _execute_action 共用工具栏点击事件。按需入口分别打包，keys、hover 与全站配色只在明确授权并开启后自动运行。keys 允许已授权的子帧独立回报播放器，后台按发送方绑定文档与标签 |
| `src/browser/popup/`、`options/`、`ui/` | popup/bridge.ts 核对触发文档并派发命令，index.ts 管理页内面板，position.ts 计算可见边界，style.ts 定义独立样式。options 管理设置，ui/theme.mjs 提供浏览器统一色板及开关样式，ui 提供控件和倍速图标。保留原首页，功能开关与当前页面是否在使用分开 |
| `src/browser/features/color/`、`entries/color.ts` | index.ts 采样背景明暗，浅色分支反色并补偿媒体。dark.ts 分批调整视口附近的浅底与文字，夜间页面仅统一中性底色，tones.ts 提供颜色换算和亮度规则，复用浏览器首页色板。阅读期间撤回滤镜，阅读配色沿用排版主题。从阅读返回后重新判断原页。全站范围仅在单独开启后沿用配色，原始模式不注册。见 `browser-color.test.ts` 和 `tests/browser/color.chromium.mjs` |
| `src/browser/features/reader/`、`outline/`、`shared/reading.ts` | 本地识别正文、按允许的节点重建内容、排版与大纲切换。宿主在阅读成功后挂载已启用的大纲，自动挂载的大纲随阅读关闭。独立大纲按当前阅读区域切换标题来源 |
| `src/browser/features/speed/`、`pip/`、`shared/video.ts` | 手动操作按需寻找当前视频。speed/memory.ts 单独保存主动选定的全局倍速，keys 仅在获准页面恢复，工具栏按媒体事件回读。画中画用原生视频接口，popup/picture.ts 在面板内直接控制本页小窗的源视频，关闭即释放。图片悬停与取消由 `features/image-preview/` 独立负责 |
| `browser-*.test.ts`、`tests/browser/` | 配置与权限、独立构建、收藏保护、阅读与大纲、视频选择、工具栏和实际文档的隔离验收。`tabs-idle.chromium.mjs` 单独验证真实计时与底层标签编号变更后的恢复 |
| `src/ext-entry.ts`、`src/site-launcher.ts`、`src/site-search.ts` | 空白新标签复用、收藏与当前会话搜索、键盘选择与编辑切换 |
| `src/site-layout.ts`、`src/launcher.css` | 浏览、编辑和拖动预览共用分组、网站、首组布局及响应式列数 |
| `src/site-editor.ts`、`src/site-edit.ts`、`src/group-order.ts` | 在编辑草稿中交换分组和移动网站，处理撤销、键盘排序、网址校验、导出和旧分组顺序键 |
| `src/site-bookmarks.ts`、`site-bookmarks.test.ts` | 初始清单、旧排序、本机快照与跨窗口保存校验，测试空组、同名组、移动和导出 |
| `src/site-field.ts` | 首页的指针笔触。字标、底色及动效的适用范围见[两端共用规则](DESIGN.md#两端共用规则) |
| `src/browser-migration.ts`、`migration/export-browser.js` | 复制已验证的旧顺序、导出本机或旧 Hub 的个人收藏 |
