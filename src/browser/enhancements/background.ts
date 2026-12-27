// [INPUT] 设置页的单项改动、扩展启动和网站权限变化
// [OUTPUT] 按站点持久注册、撤销和对现有文档的补装
// [ROLE] 网站增强的唯一写入者。仅接受本扩展设置页的请求
// [PROTOCOL] 不改其他工具的授权。脚本和配置不同步时回滚，缺权限时关闭对应站点
import {catalog,fields,key,origins,parseSite,readSite,sites,type Site} from "./config";

export const registration=(id:Site)=>"air-web-"+id;
export const file=(id:Site)=>"web-"+id+".js";
const access=(id:Site)=>chrome.permissions.contains({origins:origins(id)});

async function register(id:Site,enabled:boolean) {
  const item:chrome.scripting.RegisteredContentScript={
    id:registration(id),matches:origins(id),js:[file(id)],runAt:"document_start",persistAcrossSessions:true,
  };
  const ids=[item.id];
  const [prior]=await chrome.scripting.getRegisteredContentScripts({ids});
  if (!enabled) {
    if (prior) await chrome.scripting.unregisterContentScripts({ids});
    return;
  }
  if (!prior) await chrome.scripting.registerContentScripts([item]);
  else if (prior.js?.[0]!==file(id) || prior.matches?.slice().sort().join()!==origins(id).sort().join())
    await chrome.scripting.updateContentScripts([item]);
}

async function attach(id:Site) {
  const tabs=await chrome.tabs.query({url:origins(id)});
  await Promise.allSettled(tabs.flatMap(tab=>tab.discarded || tab.id==null ? [] : [
    chrome.scripting.executeScript({target:{tabId:tab.id},files:[file(id)],injectImmediately:true}),
  ]));
}

type Edit={field:string;value:unknown};
async function sync(id:Site,edit?:Edit) {
  await navigator.locks.request(key(id),async()=>{
    const before=await readSite(id);
    const next=edit ? parseSite(id,{...before,[edit.field]:edit.value}) : {...before};
    if (edit && ((edit.field!=="enabled" && !Object.hasOwn(fields(id),edit.field)) ||
        Reflect.get(next,edit.field)!==edit.value)) throw Error("无效的网站设置");
    if (next.enabled && !await access(id)) {
      if (edit) throw Error("尚未获得网站权限");
      next.enabled=false;
    }
    try {
      if (next.enabled!==before.enabled) await chrome.storage.local.set({[key(id)]:next});
      await register(id,next.enabled);
      if (edit && next.enabled===before.enabled) await chrome.storage.local.set({[key(id)]:next});
      if (JSON.stringify(await readSite(id))!==JSON.stringify(next)) throw Error("保存后未能确认网站设置");
    } catch {
      const restore=before.enabled && await access(id);
      await chrome.storage.local.set({[key(id)]:{...before,enabled:restore}});
      await register(id,restore);
      throw Error("网站增强未能更新，请检查网站权限后重试");
    }
    if (next.enabled && (!edit || !before.enabled)) void attach(id).catch(()=>{});
  });
}

export function registerEnhancements() {
  function restore() {
    for (const id of sites) void sync(id).catch(()=>console.warn(catalog[id].name+" 网站增强未能恢复"));
  }
  chrome.runtime.onInstalled.addListener(restore);
  chrome.runtime.onStartup.addListener(restore);
  chrome.permissions.onRemoved.addListener(removed=>{
    if (removed.origins?.length) restore();
  });
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (msg?.type!=="air.web.edit" || sender.id!==chrome.runtime.id ||
      sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL("options.html") ||
      !sites.includes(msg.id) || typeof msg.field!=="string") return;
    void sync(msg.id,msg).then(()=>reply({ok:true}),err=>reply({error:err.message}));
    return true;
  });
}
