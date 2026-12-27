// [INPUT] Bun 按文本装入的悬浮层标记和样式
// [OUTPUT] 独立 HTML 与 CSS 资源的字符串类型
// [ROLE] 与入口的导入属性对应，不引入运行时依赖
declare module "*.html" {
  const markup: string;
  export default markup;
}
declare module "*.css" {
  const css: string;
  export default css;
}
