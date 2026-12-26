// [INPUT] 目标明暗、当前视口的背景和宿主发布的阅读区域。
// [OUTPUT] 仅在明暗不符时临时反色，阅读、原始、停用时释放样式。
// [POS] 普通网页顶层的轻量滤镜。只采样背景，不读取媒体内容或逐节点改写页面。
// [PROTOCOL] 样式只归本实例所有。阅读模式和浏览器顶层面板保持自身配色。
import {observeReadingRegion} from "../../shared/reading";
import type {PageColor} from "../../core/settings";

type Tone = Exclude<PageColor,"original">;
type RGB = [number,number,number];
const white:RGB = [255,255,255];
const black:RGB = [0,0,0];

export function isDark([r,g,b]:RGB) {
  return r*0.2126+g*0.7152+b*0.0722 < 128;
}

// 背景色来自浏览器计算后的值。透明背景沿父级合成，少数广色域颜色交给浏览器转换。
function over(css:string, back:RGB):RGB {
  if (css==="rgba(0, 0, 0, 0)" || css==="transparent") return back;
  const rgb = /^rgba?\((.+)\)$/.exec(css);
  let channels:number[];
  if (rgb) channels=rgb[1].split(",").map(Number);
  else {
    const ctx=new OffscreenCanvas(1,1).getContext("2d");
    if (!ctx) return back;
    ctx.fillStyle=css;
    ctx.fillRect(0,0,1,1);
    const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;
    channels=[r,g,b,a/255];
  }
  const alpha=channels[3]??1;
  return back.map((value,i)=>value*(1-alpha)+channels[i]*alpha) as RGB;
}

const points = [[.5,.36],[.24,.45],[.76,.45],[.34,.71],[.66,.71]];
const skip = "[data-air-panel],[data-air-outline],[data-air-preview],:popover-open,dialog:modal";
const media = "img,video,canvas,iframe,object,embed,svg image,input[type=image]";

function inspect(systemDark:boolean) {
  const root=document.documentElement;
  const style=getComputedStyle(root);
  const scheme=style.colorScheme.split(" ");
  const dark=scheme.includes("dark") && (!scheme.includes("light") || systemDark);
  const bg=style.backgroundColor;
  const canvas=over(bg,dark ? black : white);
  const body=document.body;
  const bodyColor=body ? getComputedStyle(body).backgroundColor : "";
  const transparent=(css:string)=>!css || css==="rgba(0, 0, 0, 0)" || css==="transparent";
  const needsBase=transparent(bg) && transparent(bodyColor);
  const base=body ? over(bodyColor,canvas) : canvas;
  const observed=new Set<Element>(body ? [root,body] : [root]);
  const colors=new Map<Element,RGB>();
  let count=0;
  for (const [x,y] of points) {
    const target=document.elementsFromPoint(innerWidth*x,innerHeight*y)
      .find(el=>!el.closest(skip) && !el.matches(media));
    const stack:Element[]=[];
    for (let el=target; el && el!==root && el!==body && stack.length<16; el=el.parentElement??undefined) {
      stack.push(el);
    }
    let color=base;
    for (const el of stack.reverse()) {
      if (!colors.has(el)) {
        const css=getComputedStyle(el).backgroundColor;
        if (!transparent(css) || el.parentElement===body) observed.add(el);
        colors.set(el,over(css,color));
      }
      color=colors.get(el)!;
    }
    if (isDark(color)) count++;
  }
  return {dark:count>points.length/2,needsBase,observed,filter:style.filter};
}

// 只用可逆的 RGB 反色。叠加色相旋转会裁掉高饱和彩色像素，再做一次也无法还原。
// 低优先级的媒体规则让位于网站自己设置的滤镜（例如模糊遮罩）。
function rules(needsBase:boolean,filter:string) {
  const original=filter==="none"?"":filter;
  return `@media screen {
    :root {
      filter: ${original} invert(1) !important;
      --air-preview-filter:invert(1);
      ${needsBase?"background-color: Canvas !important;":""}
    }
    @layer air-page-media {
      :where(${media},[style*="background" i][style*="url(" i]:empty):not(:where(:fullscreen,:fullscreen *,:popover-open,:popover-open *,dialog:modal,dialog:modal *)) {
        filter:invert(1);
      }
    }
  }`;
}

export function mountColor(target:Tone, signal:AbortSignal) {
  const sheet=new CSSStyleSheet();
  const dark=matchMedia("(prefers-color-scheme: dark)");
  const forced=matchMedia("(forced-colors: active)");
  const changes=new MutationObserver(schedule);
  let reading=false;
  let frame=0;
  let previous="";
  let backgrounds=new Set<Element>();
  function detach() {
    const index=document.adoptedStyleSheets.indexOf(sheet);
    if (index>=0) document.adoptedStyleSheets.splice(index,1);
  }
  function draw() {
    cancelAnimationFrame(frame);
    frame=0;
    changes.disconnect();
    backgrounds.clear();
    if (signal.aborted || reading || forced.matches || document.fullscreenElement) {
      detach();
      return;
    }
    if (!document.documentElement) {
      changes.observe(document,{childList:true});
      return;
    }
    // 检查原站背景时先去掉自己的背景填充，避免下一轮误判。
    sheet.disabled=true;
    const value=inspect(dark.matches);
    if (value.dark!==(target==="dark")) {
      const css=rules(value.needsBase,value.filter);
      if (css!==previous) sheet.replaceSync(previous=css);
      if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets.push(sheet);
      sheet.disabled=false;
    } else detach();
    backgrounds=value.observed;
    for (const el of backgrounds) changes.observe(el,{
      childList:el===document.body || el===document.documentElement,
      attributes:true,attributeFilter:["class","style","data-theme","data-color-mode","data-mode","data-dark","color-scheme"],
    });
    if (document.head) changes.observe(document.head,{childList:true,subtree:true,characterData:true});
  }
  function schedule() {
    if (!frame && !signal.aborted && !reading && !document.hidden) frame=requestAnimationFrame(draw);
  }
  signal.addEventListener("abort",()=>{
    cancelAnimationFrame(frame);
    changes.disconnect();
    detach();
  },{once:true});
  observeReadingRegion(region=>{
    reading=!!region;
    draw();
  },signal);
  // 网站切换主题有过渡时，class 改变的那一帧往往仍是旧颜色。
  document.addEventListener("transitionend",event=>{
    if (event.propertyName==="background-color" && backgrounds.has(event.target as Element)) schedule();
  },{signal});
  document.addEventListener("DOMContentLoaded",schedule,{signal});
  document.addEventListener("visibilitychange",schedule,{signal});
  document.addEventListener("fullscreenchange",draw,{signal});
  document.addEventListener("load",e=>{if (e.target instanceof HTMLLinkElement) schedule();},{capture:true,signal});
  window.addEventListener("pageshow",schedule,{signal});
  window.addEventListener("resize",schedule,{signal});
  dark.addEventListener("change",schedule,{signal});
  forced.addEventListener("change",draw,{signal});
  (window as Window & {navigation?:EventTarget}).navigation?.addEventListener("currententrychange",schedule,{signal});
}
