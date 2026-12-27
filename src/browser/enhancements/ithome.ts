// [INPUT] IT之家独立设置和当前路径
// [OUTPUT] 首页精简与新闻双栏、搜索区、文章和检索页的可撤销布局
// [ROLE] 仅在主站顶层文档生效，配色交给独立网页配色模块
// [PROTOCOL] 不删改标题、链接、评论和表单，不强制显示未选中的新闻面板
import {mountSite} from "./page";
import type {Choices} from "./config";

export function newsStyles(cfg:Choices<"ithome">,path:string) {
  const home=path==="/";
  const story=/^\/\d+\/\d+\/\d+\.htm[l]?\/?$/.test(path);
  const list=/^\/(search|tags)\//.test(path);
  if (!home && !story && !list) return "";
  let css="";
  if (cfg.nav) css+=`
    #top .fl, #top .fr > :not(#toplogin), #nav > .fl,
    #side_func > :is(.app,.sideweixin,.tougao) {display:none!important}
    #nav:has(.search) {height:auto!important; display:flex;justify-content:center; padding-bottom:18px!important}
    #nav .fr:has(.search) {float:none!important; margin-inline:auto!important; width:min(780px,96%)!important}
    #nav .search {width:100%!important; display:flex; height:44px!important; border:0!important; border-radius:5px; overflow:hidden}
    #nav .search input {position:static!important; flex:1; min-width:0; width:auto!important; height:100%!important; padding:0 14px!important;box-sizing:border-box!important; border:1px solid #8886!important;border-right:none!important}
    #nav .search button {position:static!important; flex:0 0 80px; width:80px!important; height:100%!important; box-sizing:border-box!important; margin:0!important; padding:0!important; font-size:16px!important}
    #nav .search input:focus {outline:2px solid currentColor!important;outline-offset:-3px}
    #nav .hotkeyword {max-width:100%;margin-inline:auto!important;overflow:hidden}
  `;
  if (home && cfg.news) css+=`
    #news:has(> #nnews .nl) > .fl, #nnews:has(.nl) > .t-h {display:none!important}
    #news:has(> #nnews .nl) {width:min(1780px,94%)!important; padding-top:0!important; margin-inline:auto}
    #news > #nnews:has(.nl) {float:none!important; width:100%!important; min-width:0}
    #nnews .t-b.sel:has(.nl) {
      display:grid!important; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:clamp(20px,4vw,64px);
      width:100%!important; margin:0!important; padding-top:24px!important
    }
    #nnews .t-b.sel::before, #nnews .t-b.sel::after {content:none!important}
    #nnews .t-b.sel .nl li:not(.t) > a::before {display:none!important}
    #nnews .t-b.sel > :not(.nl) {grid-column:1/-1}
    #nnews .t-b.sel .nl {width:auto!important; min-width:0; margin:0!important; float:none!important}
    #nnews .t-b.sel .nl li {display:flex; align-items:center; gap:14px; min-height:39px; height:auto!important}
    #nnews .nl li > a {flex:1; min-width:0; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; line-height:39px!important; height:39px!important}
    #nnews .nl li > :is(i,b) {flex:none; width:auto!important; line-height:39px!important; height:39px!important}
    @media(max-width:920px) {
      #nnews .t-b.sel:has(.nl) {grid-template-columns:minmax(0,1fr)}
      #news .nl li > a {white-space:normal; height:auto!important; line-height:1.6!important}
    }
  `;
  if (story && cfg.article) css+=`
    #dt:has(> .fl) > .fr {display:none!important}
    #dt:has(> .fl) {width:min(94%,940px)!important;margin-inline:auto!important}
    #dt > .fl {width:100%!important;float:none!important}
    #dt .post_content img {max-width:100%;height:auto}
    #dt > .fl :is(.post_content,.post_title,.post_dc) {max-width:100%;box-sizing:border-box}
  `;
  if (list && cfg.results) css+=`
    #list:has(> .fl) > .fr {display:none!important}
    #list:has(> .fl) {margin-inline:auto!important;width:min(94%,1050px)!important}
    #list > .fl {width:100%!important;float:none!important}
  `;
  if (css) css+=`
    @media(max-width:1000px) {
      html,body {min-width:0!important}
      .bb {max-width:96vw!important;min-width:0!important}
      #tt {display:flex; gap:12px}
      #tt > a {flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    }
  `;
  if (home) css+=`
    #side_func > #gotop, #cp.bb {display:none!important}
  `;
  return css;
}

if (typeof window!=="undefined") mountSite("ithome",newsStyles);
