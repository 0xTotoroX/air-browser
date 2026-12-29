# X 本地工具

> 上级 [Air Browser](../../../AGENTS.md)

[网站增强](../enhancements/x.ts) 启动顶层脚本。按范围读取公开帖子，先判定可见性，再记录首页回看。回看、过滤和主动分析独立，关闭过滤不影响回看。隐身窗口不挂载工具。

## 成员

| 入口 | 分工 |
| --- | --- |
| [页面观察](capture.ts) · [后台](background.ts) | 新旧帖子结构、可见性、站内跳转与撤销。后台校验来源、顶层文档、站点许可和功能开关。禁止把历史或设置返回网页 |
| [账号资料与回复归属](profile.ts) · [条件](account.ts) | 从公开资料、名片和同一会话里的相邻帖子核对作者、关注关系、日期、数量和回复对象。缺少条件不命中 |
| [规则](rules.ts) · [语言](language.ts) · [短语](phrases.ts) | 兼容旧配置和个人词表。处理保护顺序、组合条件、引流、赠送、重复文本、AI 过滤强度和处理方式 |
| [回复内容](reply-content.ts) | 加强模式下对照当前回复和可确认的上文，识别空洞附和与简单复述，比较当前页不同账号的模板。依据只用于当前回复，不参与账号评分 |
| [样本](insights.ts) · [本地评分](radar.ts) | 对同一作者的不同回复去重、限制对象和样本数。证据不足不评分。另按单条回复给出套话线索，不用这条结论给账号加分。原始回复只存在取样页内存 |
| [关注与屏蔽](protection.ts) · [会话](session.ts) | 扩展源内串行合并用户名。会话限时复用评分摘要，停用后清理。不得提交 X 账号操作 |
| [应用](filter.ts) · [账号入口](review.ts) · [报告](report.ts) | 标记、折叠、临时展开、手动操作与本地证据。小煤球和主页按钮使用同一份报告 |
| [设置页](filters.html) · [样式](filters.css) · [设置](preferences.ts) · [条件编辑](condition-editor.ts) | 处理方式、保护名单、组合规则、导入试算和冲突检查。保存规则不改变主开关 |
| [采集器](collector.ts) · [后台取样](sampler.ts) · [临时标签](sample-job.ts) | 本地规则与主动分析共用采样门槛。只让本次任务创建的回复页被动读取。核对来源、账号、页面归属与用户接管，结果只返回发起端 |
| [抽屉入口](drawer-host.ts) · [列表](drawer.ts) · [卡片](cards.ts) | 一次核对后在扩展来源内读取历史。只向 X 站点开放 rewind-drawer.html 入口，复用 rewind-drawer.css 和 rewind-cards.css，网页不能收到查询或历史记录 |
| [回看模型](model.ts) · [数据库](store.ts) · [页面](rewind.html) · [样式](rewind.css) · [管理](view.ts) | 解析旧记录，按编号合并，按使用者选择的容量保留。回看单独授权后才保存正文 |

## 验证

[账号规则](../../../browser-account.test.ts)、[内容规则](../../../browser-filter.test.ts) 和[回看](../../../browser-rewind.test.ts)使用合成数据。宿主验收见[账号与小煤球](../../../tests/browser/account.chromium.mjs)、[过滤](../../../tests/browser/filter.chromium.mjs)、[回看](../../../tests/browser/rewind.chromium.mjs)。修改抽屉、采集器、评分器或词库时核对[许可和来源](../../../THIRD_PARTY_NOTICES.md)。
