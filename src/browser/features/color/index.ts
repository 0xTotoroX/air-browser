// [INPUT] 目标明暗、当前视口的背景和宿主发布的阅读区域。
// [OUTPUT] 明暗不符时按方向应用配色，阅读、原始、停用时释放样式。
// [POS] 普通网页顶层配色。深色只调整明暗，浅色使用带媒体补偿的滤镜。
// [PROTOCOL] 样式只归本实例所有。阅读模式和浏览器顶层面板保持自身配色。
import {createParser,luminance,type RGBA} from "./tones";
import {darkPage} from "./dark";
import {observeReadingRegion} from "../../shared/reading";
import type {PageColor} from "../../core/settings";

type Tone = Exclude<PageColor,"original">;
type RGB = [number,number,number];
const white:RGB = [255,255,255];
const black:RGB = [0,0,0];

export function isDark(color:RGB) {
  return luminance([...color,1])<128;
}

function over(color:RGBA,back:RGB):RGB {
  const alpha=color[3];
  return alpha ? back.map((value,i)=>value*(1-alpha)+color[i]*alpha) as RGB : back;
}

const points = [[.5,.36],[.24,.45],[.76,.45],[.34,.71],[.66,.71]];
const skip = "[data-air-panel],[data-air-outline],[data-air-preview],:popover-open,dialog:modal";
const media = "img,video,canvas,iframe,object,embed,svg image,input[type=image]";

function inspect(systemDark:boolean,parse:(css:string)=>RGBA) {
  const root=document.documentElement;
  const style=getComputedStyle(root);
  const scheme=style.colorScheme.split(" ");
  const dark=scheme.includes("dark") && (!scheme.includes("light") || systemDark);
  const bg=parse(style.backgroundColor);
  const canvas=over(bg,dark ? black : white);
  const body=document.body;
  const bodyColor=parse(body ? getComputedStyle(body).backgroundColor : "");
  const needsBase=!bg[3] && !bodyColor[3];
  const base=over(bodyColor,canvas);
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
        const css=parse(getComputedStyle(el).backgroundColor);
        if (css[3] || el.parentElement===body) observed.add(el);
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
function lightRules(needsBase:boolean,filter:string) {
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
  const parse=createParser();
  const darkStyle=target==="dark" ? darkPage(sheet,parse) : null;
  const dark=matchMedia("(prefers-color-scheme: dark)");
  const forced=matchMedia("(forced-colors: active)");
  const changes=new MutationObserver(records=>{
    // 深色模式下普通内容追加交给局部队列，避免插入浮层或一条新闻就重绘全文。
    if (darkStyle?.active && records.every(r=>r.type==="childList" &&
      (r.target===document.body || r.target===document.documentElement && backgrounds.has(document.body)))) return;
    schedule();
  });
  let reading=false;
  let frame=0;
  let previous="";
  let backgrounds=new Set<Element>();
  function detach() {
    darkStyle?.clear();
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
    const value=inspect(dark.matches,parse);
    if (darkStyle || value.dark) {
      if (darkStyle) darkStyle.apply(value.dark ? value.observed : undefined);
      else {
        const css=lightRules(value.needsBase,value.filter);
        if (css!==previous) sheet.replaceSync(previous=css);
      }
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
