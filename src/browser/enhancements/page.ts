// [INPUT] 本站授权、开关和当前文档的路径
// [OUTPUT] 可撤销的独立样式表及受生命周期约束的页面监听
// [ROLE] 三个站点共用的隔离环境入口，不读取账号、正文或收藏
// [PROTOCOL] 重复注入、站内跳转、往返缓存、停用和扩展失效都要处理
import {catalog,key,parseSite,readSite,type Site,type Choices} from "./config";

export function mountSite<K extends Site>(id:K,css:(config:Choices<K>,path:string)=>string,
  listen?:(signal:AbortSignal,refresh:()=>void)=>void) {
  if (window!==top || location.protocol!=="https:" || !catalog[id].hosts.includes(location.hostname)) return;
  const name=Symbol.for(key(id));
  const world=globalThis as typeof globalThis & {[k:symbol]:AbortController|undefined};
  if (world[name]) return;
  const scope=world[name]=new AbortController();
  const {signal}=scope;
  const sheet=new CSSStyleSheet();
  let config:Choices<K>|undefined;
  let last="";
  const remove=()=>{
    const pos=document.adoptedStyleSheets.indexOf(sheet);
    if (pos>=0) document.adoptedStyleSheets.splice(pos,1);
  };
  function refresh() {
    if (signal.aborted || !config) return;
    if (!chrome.runtime?.id || !config.enabled) return scope.abort();
    const next=css(config,location.pathname);
    if (next!==last) sheet.replaceSync(next);
    last=next;
    if (!next) remove();
    else if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets.push(sheet);
  }
  const changed=(record:Record<string,chrome.storage.StorageChange>)=>{
    if (!record[key(id)]) return;
    config=parseSite(id,record[key(id)].newValue);
    refresh();
  };
  chrome.storage.local.onChanged.addListener(changed);
  let timer:number|undefined;
  function visibility() {
    clearInterval(timer);
    if (!document.hidden) {
      refresh();
      if (!signal.aborted) timer=window.setInterval(()=>{if (!chrome.runtime?.id) scope.abort();},2400);
    }
  }
  signal.addEventListener("abort",()=>{
    clearInterval(timer);
    if (chrome.runtime?.id) chrome.storage.local.onChanged.removeListener(changed);
    remove();
    delete world[name];
  },{once:true});
  window.addEventListener("pagehide",e=>{
    scope.abort();
    if (e.persisted) window.addEventListener("pageshow",()=>{
      if (chrome.runtime?.id) mountSite(id,css,listen);
    },{once:true});
  },{signal});
  window.addEventListener("popstate",refresh,{signal});
  (window as Window & {navigation?:EventTarget}).navigation?.addEventListener("currententrychange",refresh,{signal});
  document.addEventListener("visibilitychange",visibility,{signal});
  void readSite(id).then(value=>{
    if (signal.aborted) return;
    config??=value;
    if (!config.enabled) return scope.abort();
    listen?.(signal,refresh);
    refresh();
    visibility();
  }).catch(()=>scope.abort());
}
