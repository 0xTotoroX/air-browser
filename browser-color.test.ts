// [INPUT] 合成页面状态、授权范围、浏览器命令和受控的存储替身。
// [OUTPUT] 默认原始、全站记忆、快捷键循环和阅读主题独立性。
// [POS] 纯规则与命令层。真实页面与媒体颜色见 tests/browser/color.chromium.mjs。
// [PROTOCOL] 不在真实浏览器调用权限或键盘事件。
import {test,expect} from "bun:test";
import {allSites,parse,storageKey,type PageColor} from "./src/browser/core/settings";
import {selectColor,type Snapshot} from "./src/browser/core/dispatch";
import {patterns, setScope, removeUnavailable} from "./src/browser/core/sites";
import {isDark} from "./src/browser/features/color";
import {ink, surface, createParser} from "./src/browser/features/color/tones";
import {graphite, palette} from "./src/browser/ui/theme.mjs";

test("网页配色只允许整套网站范围，原始与停用都不注册脚本", async()=>{
  expect(parse("color",null)).toEqual({enabled:false,mode:"original",sites:[],excluded:[]});
  const base={enabled:true,mode:"dark",sites:allSites};
  expect(patterns(parse("color",base))).toEqual(allSites);
  for (const change of [{mode:"original"},{mode:"invalid"},{enabled:false},{sites:["https://a.test/*"]},{sites:allSites.slice(1)}]) {
    expect(patterns(parse("color",{...base,...change}))).toEqual([]);
  }
  await expect(setScope("color",true,"https://a.test/*")).rejects.toThrow();
});

test("背景按可见亮度区分明暗",()=>{
  expect(isDark([31,31,32])).toBe(true);
  expect(isDark([247,241,228])).toBe(false);
  expect(isDark([0,0,255])).toBe(true);
  expect(isDark([0,255,0])).toBe(false);
});

test("浅底落到首页深灰，已经深色、透明或带品牌色的表面原样保留",()=>{
  const parse=createParser();
  expect(surface(parse("rgb(255, 255, 255)"),true)).toBe("paper");
  expect(surface(parse("rgb(250, 250, 250)"),true)).toBe("paper");
  expect(surface(parse("rgb(250, 250, 250)"),false)).toBe("key");
  expect(surface(parse("rgb(26, 26, 26)"),false)).toBeUndefined();
  expect(surface(parse("rgba(255, 255, 255, 0.2)"),false)).toBeUndefined();
  expect(surface(parse("rgb(210, 34, 34)"),false)).toBeUndefined();
  expect(surface(parse("rgb(255, 205, 20)"),false)).toBeUndefined();
  expect(graphite.paper).toBe("#1f1f20");
  expect(palette).toContain(graphite.paper);
});

test("普通字使用灰阶，低亮度彩色文字提亮后仍保留色相",()=>{
  expect(ink([34,34,34,1])).toBe("ink");
  expect(ink([153,153,153,1])).toBe("muted");
  expect(ink([250,250,250,1])).toBeUndefined();
  expect(ink([255,0,0,1])).toMatch(/^#ff([0-9a-f]{2})\1$/);
  expect(ink([0,0,255,1])).toMatch(/^#([0-9a-f]{2})\1ff$/);
  expect(ink([90,90,90,0])).toBeUndefined();
});

test("配色快捷键按当前页面循环，在阅读区域只改阅读主题",async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,"chrome");
  const locks=Object.getOwnPropertyDescriptor(navigator,"locks");
  const color=storageKey("color"),reader=storageKey("reader");
  const store:Record<string,unknown>={[color]:{enabled:true},[reader]:{enabled:true,theme:"paper"}};
  const state:Snapshot={documentId:"current",reader:false,systemDark:false,color:"original",outline:false,keys:false,panel:false,"image-preview":false};
  const chrome={
    permissions:{contains:async({origins}:{origins:string[]})=>origins.every(site=>site.startsWith("https://"))},
    scripting:{executeScript:async({args,target}:{args?:[PageColor];target:unknown})=>{
      expect(target).toEqual({tabId:7,documentIds:["current"]});
      if (args) state.color=args[0];
      return [{result:state.color}];
    }},
    storage:{local:{get:async()=>structuredClone(store),set:async(v:object)=>Object.assign(store,v)}},
  };
  Object.defineProperty(globalThis,"chrome",{configurable:true,value:chrome});
  Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_:string,fn:()=>unknown)=>fn()}});
  try {
    for (const mode of ["dark","light","original"]) expect(await selectColor(7,state)).toBe(mode);
    expect(store[color]).toEqual({enabled:true});
    store[color]={enabled:true,sites:allSites,mode:"original"};
    expect(await selectColor(7,state)).toBe("dark");
    const saved=structuredClone(store[color]);
    state.reader=true;
    expect(await selectColor(7,state)).toBe("dark");
    expect(await selectColor(7,state)).toBe("light");
    expect(await selectColor(7,state,"system")).toBe("system");
    state.systemDark=true;
    expect(await selectColor(7,state)).toBe("light");
    expect(await selectColor(7,state,"paper")).toBe("paper");
    await expect(selectColor(7,state,"original")).rejects.toThrow();
    expect(store[color]).toEqual(saved);
    state.reader=false;
    await expect(selectColor(7,state,"paper")).rejects.toThrow();
    expect(await selectColor(7,state)).toBe("light");
    expect(parse("reader",store[reader]).theme).toBe("paper");
    await removeUnavailable();
    expect(parse("color",store[color]).sites).toEqual([]);
    expect(patterns(parse("color",store[color]))).toEqual([]);
    expect(parse("reader",store[reader]).theme).toBe("paper");
    store[color]={enabled:false};
    await expect(selectColor(7,state)).rejects.toThrow();
  } finally {
    if (previous) Object.defineProperty(globalThis,"chrome",previous); else Reflect.deleteProperty(globalThis,"chrome");
    if (locks) Object.defineProperty(navigator,"locks",locks); else Reflect.deleteProperty(navigator,"locks");
  }
});
