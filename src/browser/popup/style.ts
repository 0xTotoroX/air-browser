// [INPUT] 浏览器配色、网页可用尺寸和按钮真实状态
// [OUTPUT] 无外层底色的圆角工具面板，样式仅作用于面板自己的 Shadow DOM
// [ROLE] 与网页、首页和设置页的页面级样式分开
// [PROTOCOL] 用像素指定字号，避免宿主的根字号和网页样式改变布局
import { palette, switchStyle } from "../ui/theme.mjs";

export const panelStyle = `
:host {
  all:initial !important; display:contents !important;
  direction:ltr !important; color-scheme:light dark !important;
}
*, *::before, *::after { box-sizing:border-box; }
[hidden] { display:none !important; }
.panel {
  ${palette}
  --relief:0 1px 1px #17142508;
  position:fixed; inset:12px 14px auto auto; margin:0;
  width:min(304px,calc(100vw - 28px)); max-height:calc(100dvh - 24px);
  padding:13px 14px 14px; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
  background:var(--paper); color:var(--ink); border:1px solid var(--line); border-radius:20px;
  box-shadow:0 10px 32px #17142520,0 2px 6px #1714250b;
  font:14px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  text-align:left; letter-spacing:normal; text-transform:none; user-select:none;
  isolation:isolate; -webkit-font-smoothing:antialiased;
}
.panel::backdrop { background:transparent; pointer-events:none; }
.panel:focus { outline:0; }
@media (prefers-color-scheme:dark) {
  .panel {
    --relief:0 1px 1px #0002;
    box-shadow:0 10px 36px #0003,0 2px 7px #0002;
  }
}
header,nav,.choice,.media,.stepper { display:flex; align-items:center; }
header { justify-content:space-between; padding:0 1px 12px 4px; }
.brand { display:inline-flex; align-items:center; gap:7px; font:italic 700 27px/1 Georgia,"Times New Roman",serif; letter-spacing:-1.5px; }
svg { display:block; flex:none; width:19px; height:19px; fill:none; stroke:currentColor;
  stroke-linecap:round; stroke-linejoin:round; stroke-width:1.65; }
button,input { cursor:pointer; color:inherit; font:inherit; margin:0; }
button {
  display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0;
  border:1px solid var(--line); background:var(--key); border-radius:10px;
  padding:0 8px; min-height:36px; box-shadow:var(--relief); white-space:nowrap;
  font-variant-numeric:tabular-nums;
}
button:enabled:hover,.choice:hover { background:var(--hover); transition:background-color 80ms; }
button:enabled:active { background:var(--press); box-shadow:none; transform:translateY(1px); }
button:disabled,input:disabled { opacity:.46; cursor:default; }
button:focus-visible,input:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
nav { gap:7px; }
nav button { width:32px; min-height:32px; padding:0; color:var(--muted); }
nav svg { width:17px; height:17px; }
.soot-tools { padding:6px 0; margin-bottom:6px; border-bottom:1px solid var(--line) }
.soot-actions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px }
.soot-actions button { min-height:34px; font-size:14px; background:var(--key) }
.soot-actions button:first-child { color:var(--accent); font-weight:600 }
.soot-actions button:last-child:nth-child(odd) { grid-column:1/-1 }
.soot-site { display:flex; min-height:38px; align-items:center; justify-content:space-between; gap:8px; padding:5px; cursor:pointer }
.soot-site .switch { flex-shrink:0 }
@media(max-width:255px){.soot-actions {grid-template-columns:1fr}}
.actions { display:grid; grid-template-columns:repeat(auto-fit,minmax(76px,1fr)); gap:8px; }
.actions button { position:relative; flex-direction:column; padding:11px 3px 10px; border-radius:12px; }
.actions svg { width:21px; height:21px; }
.actions button:only-child { flex-direction:row; gap:9px; }
button[aria-pressed=true] { background:var(--selected); border-color:var(--accent); color:var(--accent); }
button[aria-pressed=true]:hover { background:var(--selected); }
.actions .check { position:absolute; top:5px; right:5px; width:13px; height:13px; stroke-width:2.4; }
:is(.actions:not(:empty),.scheme) + #media:not(:empty) { margin-top:12px; padding-top:12px; border-top:1px solid var(--line); }
.media { gap:10px; flex-wrap:wrap; }
.media > button { flex:1 1 88px; min-height:38px; }
.stepper,.rates,.shades {
  overflow:hidden; background:var(--key); border:1px solid var(--line);
  box-shadow:var(--relief); border-radius:10px; font-variant-numeric:tabular-nums;
}
.stepper { flex:1.7 1 136px; font-weight:550; }
.stepper button,.rates button,.shades button {
  border:0; padding:0; box-shadow:none; position:relative; background:transparent; border-radius:0;
}
.stepper button { flex:1; }
.stepper button+button::before,.rates button+button::before,.shades button+button::before {
  content:""; position:absolute; left:0; width:1px; height:14px; background:var(--line);
}
.stepper button:focus-visible,.rates button:focus-visible,.shades button:focus-visible { outline-offset:-2px; border-radius:8px; }
.stepper button[data-action=reset] { flex:1.55; min-width:55px; font-size:16px; }
.stepper svg { width:16px; height:16px; }
.rates { display:grid; grid-template-columns:repeat(6,1fr); margin-top:8px; }
.scheme { display:flex; align-items:center; gap:12px; padding-left:3px; }
.actions:not(:empty) + .scheme { margin-top:10px; }
.scheme > span { color:var(--muted); flex:none; }
.shades { display:flex; flex:1; }
.shades button { flex:1; }
.narrow .scheme { display:block; padding:0; }
.narrow .shades { margin-top:6px; }
.rates button,.shades button { min-height:33px; }
:is(.rates,.shades) button[aria-pressed=true] { font-weight:650; background:var(--on); color:var(--on-ink); border-radius:8px; }
:is(.rates,.shades) button[aria-pressed=true]::before,:is(.rates,.shades) button[aria-pressed=true]+button::before { display:none; }
.picture { margin-top:10px; }
.picture div { display:flex; align-items:center; gap:8px; }
.picture button { min-height:30px; width:30px; padding:0; border-radius:9px; }
.picture button:last-of-type { margin-left:auto; }
.picture svg { width:17px; height:17px; }
.picture span { font:500 12px system-ui; font-variant-numeric:tabular-nums; white-space:nowrap; }
.picture input { appearance:none; width:100%; height:22px; background:transparent; border-radius:5px; display:block; }
.picture div input { width:24%; min-width:32px; }
.picture input::-webkit-slider-runnable-track {
  height:4px; border-radius:4px;
  background:linear-gradient(to right,var(--on) var(--level),var(--line) var(--level));
}
.picture input::-webkit-slider-thumb {
  appearance:none; width:12px; height:12px; margin-top:-4px; border-radius:50%; background:var(--accent);
}
.narrow .picture div { flex-wrap:wrap; gap:5px; }
.narrow .picture div input { flex:1; }
.choice { min-height:42px; gap:10px; padding:5px 8px; border-radius:10px; cursor:pointer; }
.choice svg { color:var(--muted); }
${switchStyle}
.choice .switch { margin-left:auto; }
.finish { width:100%; margin-top:10px; font-weight:550; }
.retry { width:100%; }
p { margin:0; color:var(--muted); font-size:14px; padding:5px; }
[role=alert] { margin-top:8px; color:var(--danger); overflow-wrap:anywhere; }
.panel.narrow { padding:10px; }
.narrow .actions { grid-template-columns:1fr; gap:5px; }
.narrow .actions button { flex-direction:row; gap:10px; padding:8px; }
.narrow .rates { grid-template-columns:repeat(3,1fr); row-gap:1px; }
.narrow .rates button:nth-child(4)::before { display:none; }
@media (prefers-reduced-motion:reduce) {
  button:enabled:hover,.choice:hover { transition:none; }
  button:enabled:active { transform:none; }
}
@media (forced-colors:active) {
  .picture input { appearance:auto; }
  button[aria-pressed=true] { outline:2px solid Highlight; outline-offset:-3px; }
}
`;
