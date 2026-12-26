// [INPUT] 网页原有的颜色、当前可见区域及浏览器 Air 共用色板。
// [OUTPUT] 只对浅底和低对比度文字应用临时的深灰配色，保留媒体、品牌色和深色区域。
// [POS] 配色模块内部的深色分支。以浏览器计算值为准，不访问或复制网站样式表。
// [PROTOCOL] 批量读取后再写入。只移除自己添加的标记，不改原始行内样式和类名。
import {graphite} from "../../ui/theme.mjs";
import {ink,luminance,spread,surface,type RGBA} from "./tones";

const tag="data-air-tone";
const batchSize=420;
const ahead=640;
const skip="head,script,style,noscript,link,template,svg,math,canvas,video,audio,img,iframe,embed,object,picture,[data-air-panel],[data-air-reader],[data-air-preview],[data-air-outline]";
const sides=["Top","Right","Bottom","Left"] as const;
const baseRules=`
  :root { background-color:${graphite.paper} !important; color-scheme:dark; }
  [${tag}~="paper"] { background-color:${graphite.paper} !important; }
  [${tag}~="key"] { background-color:${graphite.key} !important; }
  [${tag}~="line"] { background-color:${graphite.line} !important; }
  [${tag}~="ink"] { color:${graphite.ink} !important; }
  [${tag}~="body"] { color:color-mix(in srgb,${graphite.ink} 70%,${graphite.muted}) !important; }
  [${tag}~="muted"] { color:${graphite.muted} !important; }
  ${sides.map(side=>`[${tag}~="${side}"] { border-${side.toLowerCase()}-color:${graphite.line} !important; }`).join("")}
`;

export function darkPage(sheet:CSSStyleSheet,parse:(css:string)=>RGBA) {
  const accents=new Set<string>();
  const markers=new Map<Element,string>();
  const pending=new Set<Element>();
  const waiting=new Set<Element>();
  const dirty=new Set<Element>();
  const tracked=new WeakSet<Element>();
  let raf=0;
  let active=false;
  let drawn=-1;
  const queue=(el:Element)=>{
    if (!(el instanceof HTMLElement) || !el.isConnected || el.matches(skip) || el.isContentEditable) return;
    pending.add(el);
  };
  function tone(el:Element,style:CSSStyleDeclaration) {
    const value:string[]=[];
    const bg=parse(style.backgroundColor);
    const fill=surface(bg,el===document.body || el===document.documentElement);
    if (fill) value.push(fill);
    // 实色按钮和原生深色横栏保留自己的前景与背景搭配。
    const colored=bg[3]>.6 && spread(bg)>54;
    if (!colored) {
      const text=ink(parse(style.color));
      if (text) {
        if (text.startsWith("#")) {
          if (accents.has(text) || accents.size<128) {
            accents.add(text);
            value.push("c"+text.slice(1));
          } else value.push("muted");
        } else value.push(text);
      }
      for (const side of sides) {
        if (style[`border${side}Style`]==="none") continue;
        const edge=parse(style[`border${side}Color`]);
        if (edge[3]>.5 && luminance(edge)>148 && spread(edge)<32) value.push(side);
      }
    }
    return value.join(" ");
  }

  function publish() {
    if (drawn!==accents.size) {
      const rules=Array.from(accents,c=>`[${tag}~="c${c.slice(1)}"] { color:${c} !important; }`);
      // 具名层中的重要声明可覆盖原页未分层的高权重颜色，不需要覆盖行内样式。
      sheet.replaceSync("@media screen { @layer air-palette {"+baseRules+rules.join("")+"}}");
      drawn=accents.size;
    }
  }

  function paint() {
    raf=0;
    if (!active) return;
    // 仅局部颜色发生变化时重新读取这个元素，不重复遍历它的整棵子树。
    for (const el of dirty) release(el);
    const writes=new Map<Element,string>();
    // 优先处理视口附近。跳过屏幕外的大分支，滚动到附近时再处理。
    const limit=innerHeight;
    let count=0;
    for (const el of pending) {
      if (++count>batchSize) break;
      pending.delete(el);
      const localOnly=dirty.delete(el);
      if (!el.isConnected || el.hasAttribute(tag) && !markers.has(el)) continue;
      if (el!==document.body && el!==document.documentElement) {
        const rect=el.getBoundingClientRect();
        if (rect.height>0 && (rect.top>limit+ahead+80 || rect.bottom< -ahead-80)) {
          waiting.add(el);
          near.observe(el);
          continue;
        }
      }
      const style=getComputedStyle(el);
      if (style.display==="none") {
        waiting.add(el);
        near.observe(el);
        continue;
      }
      if (!localOnly) for (const child of el.children) queue(child);
      if (!markers.has(el)) {
        tracked.add(el);
        const attrs=tone(el,style);
        if (attrs) writes.set(el,attrs);
      }
    }
    publish();
    for (const [el,next] of writes) {
      el.setAttribute(tag,next);
      markers.set(el,next);
    }
    if (pending.size) raf=requestAnimationFrame(paint);
  }

  function schedule() {
    if (active && pending.size && !raf) raf=requestAnimationFrame(paint);
  }
  const near=new IntersectionObserver(entries=>{
    for (const entry of entries) if (entry.isIntersecting && waiting.delete(entry.target)) {
      near.unobserve(entry.target);
      queue(entry.target);
    }
    schedule();
  },{rootMargin:`${ahead}px 0px`});
  function release(el:Element) {
    if (markers.has(el) && el.getAttribute(tag)===markers.get(el)) el.removeAttribute(tag);
    markers.delete(el);
  }
  const added=new MutationObserver(records=>{
    let removed=false;
    for (const record of records) {
      if (record.type==="attributes") {
        const el=record.target as HTMLElement;
        if (!tracked.has(el) || !el.isConnected || el.isContentEditable) continue;
        if (record.attributeName==="style" && !/background|color|border/i.test((record.oldValue??"")+el.style.cssText)) continue;
        dirty.add(el);
        pending.add(el);
        continue;
      }
      for (const n of record.addedNodes) if (n instanceof Element) queue(n);
      for (const n of record.removedNodes) if (n instanceof Element && !n.isConnected) {
        removed=true;
        release(n);
        for (const child of n.querySelectorAll("["+tag+"]")) release(child);
      }
    }
    if (removed) for (const el of waiting) if (!el.isConnected) {
      near.unobserve(el);
      waiting.delete(el);
    }
    schedule();
  });
  function clear() {
    active=false;
    added.disconnect();
    near.disconnect();
    cancelAnimationFrame(raf);
    raf=0;
    pending.clear();
    waiting.clear();
    dirty.clear();
    for (const el of markers.keys()) release(el);
  }
  function apply(nativeBackgrounds?:Set<Element>) {
    clear();
    // 网站已有夜间主题时只对齐中性底色，留住顶栏、按钮、卡片和正文的原配色。
    if (nativeBackgrounds) {
      const bases:Element[]=[];
      for (const el of nativeBackgrounds) {
        if (el===document.documentElement || el.hasAttribute(tag)) continue;
        const color=parse(getComputedStyle(el).backgroundColor);
        if (color[3]<.8 || spread(color)>22 || luminance(color)>=128) continue;
        if (el!==document.body) {
          const rect=el.getBoundingClientRect();
          if (rect.width<innerWidth*.85 || rect.height<innerHeight*.8) continue;
        }
        bases.push(el);
      }
      publish();
      for (const el of bases) {
        el.setAttribute(tag,"paper");
        markers.set(el,"paper");
      }
      return;
    }
    active=true;
    queue(document.documentElement);
    paint();
    if (document.body) added.observe(document.body,{
      subtree:true,childList:true,attributeOldValue:true,attributeFilter:["class","style"],
    });
  }
  return {apply,clear,get active(){return active;}};
}
