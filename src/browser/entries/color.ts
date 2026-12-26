// [INPUT] 面板或快捷键选择、本机全站配色和当前阅读区域。
// [OUTPUT] 同一文档同时只保留一个配色实例，返回原始或失去授权时清理。
// [POS] 独立的配色入口。全站选择原始时不在新网页运行。
// [PROTOCOL] 手动选择不跨页，已授权的全站模式以最新保存值为准。
import {lifetime, page, runOnLoad, subscribe} from "../core/page";
import {applies, read, sitePattern, type PageColor, type Settings} from "../core/settings";
import {mountColor} from "../features/color";

async function start(manual?:PageColor) {
  page.active.color?.abort();
  const scope=lifetime("color");
  const {signal}=scope;
  let active:AbortController|undefined;
  let latest:Settings["color"]|undefined;
  let shared=false;
  function stop() {
    active?.abort();
    delete page.color;
  }
  function paint(settings:Settings["color"]) {
    if (signal.aborted) return;
    const auto=applies(settings,sitePattern(location.href));
    const mode=auto ? settings.mode : shared ? undefined : manual;
    shared=auto;
    if (!settings.enabled || !mode || mode==="original") return scope.abort();
    if (mode===page.color) return;
    active?.abort();
    active=new AbortController();
    mountColor(mode,active.signal);
    page.color=mode;
  }
  signal.addEventListener("abort",stop,{once:true});
  subscribe("color",scope,settings=>{
    latest=settings;
    paint(settings);
  });
  try {
    const stored=await read("color");
    paint(latest ?? stored);
  } catch(error) {
    scope.abort();
    throw error;
  }
}

page.setColor=async mode=>{
  if (mode===page.color) return;
  await start(mode);
};
runOnLoad("color",()=>start());
