// [INPUT] 内置的虚构网页工具、站点和失败条件
// [OUTPUT] 长短名称、测试域名和操作反馈
// [ROLE] 只读示例数据，不查询浏览器标签或权限
export const tool = { title: "阅读模式", longTitle: "在当前网页自动启用专注阅读模式", failure: "设置未保存，请重试" };
export const site = { name: "example.org", longName: "reading.preview.documentation.example.org", failure: "未获得本站权限" };
