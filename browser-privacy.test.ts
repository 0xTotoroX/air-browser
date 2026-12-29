// [INPUT] 模拟网站授权、时区清单和浏览器隐私设置
// [OUTPUT] 范围隔离、撤回、权限拒绝、其他扩展抢占与重试回归
// [ROLE] 无网页的单元测试，真实页面见 tests/browser/privacy.chromium.mjs
// [PROTOCOL] 不接触日常配置和真实浏览器设置
import {test,expect} from "bun:test";
import {origin,choice,zoneKey} from "./src/browser/privacy/rules";
import {parseZones,scripts,syncZones,zones} from "./src/browser/privacy/timezone";
import {rtcKey,rtcState,setRTC} from "./src/browser/privacy/webrtc";
import {zoneNames,zoneFile} from "./browser-package.mjs";

const west="America/Los_Angeles",east="Asia/Tokyo";
const a="https://one.test/*",b="https://two.test/*",c="https://three.test/*";
const config={enabled:true,defaultZone:west,everywhere:false,rules:{[a]:"*",[b]:east,[c]:""}};

test("仅完整站点可入册，非法范围不放宽",()=>{
  expect(origin("one.test/posts")).toBe(a);
  expect(origin("http://one.test")).toBe("http://one.test/*");
  for (const name of ["*","*.one.test","https://user@one.test","chrome://settings","data://test","file:///etc"]) {
    expect(origin(name)).toBeUndefined();
  }
  expect(parseZones({...config,rules:{["https://*/*"]:west,[a]:"unknown"}}).rules).toEqual({});
  expect(parseZones({...config,defaultZone:"unknown"}).enabled).toBe(false);
  expect(scripts(parseZones())).toEqual([]);
  expect(new Set(zoneNames.map(zoneFile)).size).toBe(zones.length);
});
test("单站、全站例外和系统时区互斥，子域和不同协议不会跟随单站",()=>{
  expect(choice(config,a)).toBe(west);
  expect(choice(config,b)).toBe(east);
  expect(choice(config,c)).toBe("");
  expect(choice(config,"https://sub.one.test/*")).toBe("");
  expect(choice(config,"http://one.test/*")).toBe("");
  const global={...config,everywhere:true};
  expect(choice(global,"http://any.test/*")).toBe(west);
  expect(choice(global,c)).toBe("");
  const all=scripts(global);
  expect(all.find(s=>s.js?.[0]===zoneFile(west))?.excludeMatches).toEqual([b,c]);
  expect(all.find(s=>s.js?.[0]===zoneFile(east))?.matches).toEqual([b]);
  expect(all.find(s=>s.world==="ISOLATED")?.excludeMatches).toEqual([c]);
});

async function fixture(fn:(ctx:any)=>Promise<void>){
  const saved=Object.getOwnPropertyDescriptor(globalThis,"chrome");
  const locks=Object.getOwnPropertyDescriptor(navigator,"locks");
  const db:Record<string,any>={[zoneKey]:structuredClone(config)};
  const ctx={db,granted:true,locked:false,overwrite:false,fail:false,writes:0,
    value:"default",owner:"controllable_by_this_extension",registry:[...scripts(config),{id:"air-speed"}]};
  const setting={
    get:async()=>({value:ctx.value,levelOfControl:ctx.locked?"controlled_by_other_extensions":ctx.owner}),
    set:async({value}:any)=>{ctx.writes++;ctx.owner="controlled_by_this_extension";ctx.value=ctx.overwrite?"default":value;},
    clear:async()=>{ctx.owner="controllable_by_this_extension";ctx.value="default";},
  };
  Object.defineProperty(globalThis,"chrome",{configurable:true,value:{
    privacy:{network:{webRTCIPHandlingPolicy:setting}},
    permissions:{request:async()=>ctx.granted,contains:async({origins}:any)=>ctx.granted || origins?.[0]===a},
    storage:{local:{get:async()=>structuredClone(db),set:async(v:any)=>Object.assign(db,v)}},
    scripting:{
      getRegisteredContentScripts:async()=>ctx.registry,
      unregisterContentScripts:async({ids}:any)=>{ctx.registry=ctx.registry.filter(r=>!ids.includes(r.id));},
      registerContentScripts:async(items:any)=>{if(ctx.fail){ctx.fail=false;throw Error("test");}ctx.registry.push(...items);},
    },
  }});
  Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_:string,fn:()=>unknown)=>fn()}});
  try{await fn(ctx);}finally{
    if(saved) Object.defineProperty(globalThis,"chrome",saved); else Reflect.deleteProperty(globalThis,"chrome");
    if(locks) Object.defineProperty(navigator,"locks",locks); else Reflect.deleteProperty(navigator,"locks");
  }
}
test("登记失败回退，撤销单站权限只取消受影响时区",()=>fixture(async ctx=>{
  ctx.fail=true;
  await expect(syncZones(s=>{s.defaultZone="UTC";})).rejects.toThrow();
  expect(ctx.db[zoneKey]).toEqual(config);
  expect(ctx.registry.some((s:any)=>s.js?.[0]===zoneFile(west))).toBe(true);
  ctx.granted=false;
  await syncZones();
  expect(ctx.db[zoneKey].rules).toEqual({[a]:"*",[c]:""});
  expect(ctx.registry.some((s:any)=>s.id==="air-speed")).toBe(true);
}));
test("读取旧 WebRTC 配置不会采纳非布尔开关、数组或继承属性",()=>fixture(async ctx=>{
  for(const selected of [["default"],"toString",null,{name:"default"}]) {
    ctx.db[rtcKey]={enabled:"true",selected};
    const state=await rtcState();
    expect(state.enabled).toBe(false);
    expect(state.selected).toBe("disable_non_proxied_udp");
  }
  ctx.db[rtcKey]={enabled:false,selected:"default_public_interface_only"};
  expect((await rtcState()).selected).toBe("default_public_interface_only");
  expect(ctx.writes).toBe(0);
}));
test("隐私权限被拒、控制权冲突、设置被覆盖时都不能标为已生效",()=>fixture(async ctx=>{
  ctx.granted=false;
  await expect(setRTC(true,"default")).rejects.toThrow();
  ctx.granted=true;ctx.locked=true;
  await expect(setRTC(true,"default")).rejects.toThrow();
  expect(ctx.writes).toBe(0);
  ctx.locked=false;ctx.overwrite=true;
  await expect(setRTC(true,"disable_non_proxied_udp")).rejects.toThrow();
  expect(ctx.db[rtcKey]).toBeUndefined();
  ctx.overwrite=false;
  await setRTC(true,"disable_non_proxied_udp");
  expect((await rtcState()).managed).toBe(true);
  ctx.locked=true;
  expect((await rtcState()).conflict).toContain("其他扩展");
  await setRTC(false,"disable_non_proxied_udp");
  expect((await rtcState()).enabled).toBe(false);
}));
