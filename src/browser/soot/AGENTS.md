# LoreLab 接口

> 上级 [Air Browser](../../../AGENTS.md)

可选总结和对话组件。此处只负责 Air 的入口、设置与授权。独立的[网页快捷入口](../mascot/AGENTS.md)可以调用 LoreLab。正文和字幕处理、侧栏交互与模型调用归 [LoreLab](https://github.com/0xTotoroX/lorelab/tree/main/extension) 维护。

## 成员

- [config.ts](config.ts) 维护组件接口、安装检测、授权边界与默认值。
- [register.ts](register.ts) 装配本地组件、处理按站点注入和停用。嵌入规则仅允许本扩展发起的 Gemini 子框架。
- [options.ts](options.ts) 展示服务、封面、本机连接和字幕转交设置。
- [OpenCLI](opencli/AGENTS.md) 是本机 LoreLab 的可选浏览器连接，受父开关与独立授权控制。通用安装不会加载。
- [toolbar.ts](toolbar.ts) 从现有工具面板触发对话、总结和新建会话。
- [组件安装](../../../lorelab-package.mjs) 核验锁定的文件列表、接口版本和校验值。现有安装原地升级保留组件和权限。
- [合成主机输入](../../../tests/browser/summary-fixture.py) 与[联测](../../../tests/browser/soot.chromium.mjs) 配合，不读取私人数据，不向外部模型提交内容。
