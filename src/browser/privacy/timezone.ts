// [INPUT] 目录内的时区、本机规则、浏览器实际网站授权。
// [OUTPUT] 按时区合并互不重叠的页面脚本，在首段网页代码之前运行。
// [POS] 后台与设置页共用。只管理 air-zone- 前缀，不改变媒体和休眠权限。
// [PROTOCOL] 写入串行，失去全站权限时缩小范围，失败撤回本次登记。
import zones from "./zones.json";
import {allSites} from "../core/settings";
import {origin, zoneKey, type Zones} from "./rules";
export {zones};
const prefix = "air-zone-";

export function parseZones(value?:Partial<Zones>):Zones {
  const rules:Record<string,string> = {};
  for (const [pattern,zone] of Object.entries(value?.rules ?? {})) {
    if (origin(pattern.replace(/\*$/,""))===pattern && (zone==="" || zone==="*" || zones.includes(zone))) rules[pattern]=zone;
  }
  const valid = !!value?.defaultZone && zones.includes(value.defaultZone);
  return {enabled:valid && value?.enabled===true, everywhere:valid && value?.everywhere===true,
    defaultZone:valid ? value!.defaultZone! : "UTC",rules};
}

export async function readZones() {
  return parseZones((await chrome.storage.local.get(zoneKey))[zoneKey]);
}

export function scripts(config:Zones):chrome.scripting.RegisteredContentScript[] {
  if (!config.enabled) return [];
  const byZone = new Map<string,string[]>();
  const excluded:string[] = [];
  if (config.everywhere) byZone.set(config.defaultZone,[...allSites]);
  for (const [pattern,rule] of Object.entries(config.rules)) {
    const zone = rule==="*" ? config.defaultZone : rule;
    if (config.everywhere) {
      if (zone===config.defaultZone) continue;
      excluded.push(pattern);
    }
    if (!zone) continue;
    if (!byZone.has(zone)) byZone.set(zone,[]);
    byZone.get(zone)!.push(pattern);
  }
  const items:chrome.scripting.RegisteredContentScript[] = [];
  for (const [zone,matches] of byZone) {
    const id = prefix+zone.replaceAll("/","_");
    items.push({id,matches,excludeMatches:config.everywhere && zone===config.defaultZone ? excluded : [],
      js:["zones/"+zone.replaceAll("/","_")+".js"],
      runAt:"document_start",world:"MAIN",allFrames:true,persistAcrossSessions:true});
  }
  if (byZone.size) items.push({
    id:prefix+"watch",matches:Array.from(byZone.values()).flat().filter(p=>!config.everywhere || allSites.includes(p)),
    excludeMatches:config.everywhere ? Object.keys(config.rules).filter(p=>!config.rules[p]) : [],
    js:["zone-watch.js"],runAt:"document_start",world:"ISOLATED",allFrames:true,persistAcrossSessions:true,
  });
  return items;
}

async function install(config:Zones) {
  const current = (await chrome.scripting.getRegisteredContentScripts()).filter(s=>s.id.startsWith(prefix));
  const target = scripts(config);
  const same = (a?:string[],b?:string[]) => [...(a??[])].sort().join("\n")===[...(b??[])].sort().join("\n");
  const identical = (s:chrome.scripting.RegisteredContentScript)=>target.some(t=>t.id===s.id
    && same(s.matches,t.matches) && same(s.excludeMatches,t.excludeMatches) && same(s.js,t.js)
    && s.world===t.world && s.runAt===t.runAt && s.allFrames===true);
  const ids = current.filter(s=>!identical(s)).map(s=>s.id);
  const add = target.filter(t=>!current.some(s=>s.id===t.id && identical(s)));
  if (ids.length) await chrome.scripting.unregisterContentScripts({ids});
  if (add.length) await chrome.scripting.registerContentScripts(add);
}

export async function syncZones(edit?:(next:Zones)=>void) {
  await navigator.locks.request(zoneKey, async()=>{
    const old = await readZones();
    const next = structuredClone(old);
    edit?.(next);
    const has = (origins:string[])=>chrome.permissions.contains({origins});
    if (next.everywhere && !await has(allSites)) {
      if (edit && !old.everywhere) throw Error("尚未授权所有网站");
      next.everywhere=false;
    }
    for (const site of Object.keys(next.rules)) {
      if (next.rules[site] && !await has([site])) {
        if (edit && next.rules[site]!==old.rules[site]) throw Error("尚未获得该网站权限");
        delete next.rules[site];
      }
    }
    const valid = parseZones(next);
    if (JSON.stringify(valid)!==JSON.stringify(next)) throw Error("请核对网站和时区");
    try {
      await install(next);
      if (JSON.stringify(old)!==JSON.stringify(next)) await chrome.storage.local.set({[zoneKey]:next});
    } catch {
      await install(old);
      throw Error("时区未能更新，请检查网站权限后重试");
    }
  });
}
