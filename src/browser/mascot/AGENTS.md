# Air 小煤球

> 上级 [Air Browser](../../../AGENTS.md)

Air 自己的品牌和网页快捷入口，可不安装 LoreLab 单独运行。只根据已启用的动作分派请求。真实点击后才调用工具或打开侧栏。

## 成员

- [actions.ts](actions.ts) 维护内置动作、可用性、主次入口与回退顺序。
- [index.ts](index.ts) 在顶层网页挂载单个封闭浮层，监听开关与任务反馈，网页切换后清理。
- [dock.html](dock.html) 和 [dock.css](dock.css) 定义眼睛、展开按钮和菜单，文字与图标由可用动作填入。[resources.d.ts](resources.d.ts) 描述文本资源。
- [position.ts](position.ts) 记忆吸附位置、避开视口边界、按用户偏好跟随视线。
- [options.ts](options.ts) 设置主次操作与网站可见性，只导入旧位置与隐藏站点。
- [register.ts](register.ts) 注册和撤销独立的网页脚本，按发送文档分派 Air 动作。X 账号分析仅在开启网站增强的账号及帖子页可用。
- [图标](../../../assets/icons/) 是浏览器和浮层共用的原素材。见[设计规范](../../../DESIGN.md#吉祥物与快捷操作)。

## 验证

运行 [动作回归](../../../browser-soot.test.ts) 和 [隔离浏览器联测](../../../tests/browser/soot.chromium.mjs)。确认禁用 LoreLab 后动作可回退、停用悬浮后侧栏仍可独立使用。
