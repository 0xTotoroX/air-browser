// [INPUT] 时间线宽度、界面精简选项和 X 当前页面
// [OUTPUT] 信息流样式、固定右栏搜索与收起态私信入口，保留左侧导航和已展开会话
// [ROLE] 兼容主栏标识和新版导航栏两种页面结构
// [PROTOCOL] 布局不读取推文。回看和过滤分别启用，只有回看保存可见内容，不调用账号操作
import {timelineTools} from "../xtools/capture";
import {mountSite} from "./page";
import type {Choices} from "./config";

export function timelineStyles(cfg:Choices<"x">,path:string) {
  if (/^\/(?:messages|compose|settings|login|signup|i\/(?:chat|grok|flow|premium|settings))(?:\/|$)/.test(path)) return "";
  // 右下角浮钮独立于布局和 Grok。搜索页只动收起态按钮，不动搜索布局。
  const chat=cfg.hideChat?`
    [data-slot="xds-dock-window"][data-closed]:not([data-closed="false"]):has(
      [data-slot="xds-dock-launcher"]:not([aria-expanded="true"]) [data-icon="icon-chat"]
    ):not(:has([data-slot="xds-dock-panel"]:not([data-closed]):not([hidden]))),
    [data-testid="DMDrawer"]:has([aria-expanded="false"]):not(:has([aria-expanded="true"],[role="dialog"],textarea,[contenteditable="true"])) {
      display:none!important
    }
  `:"";
  if (/^\/(?:search|explore)(?:\/|$)/.test(path)) return chat;
  const primary='main [data-testid="primaryColumn"]';
  const rail='[data-rail-overflow]';
  const app='html[data-app-version]';
  const main='main[class*="--x-main-column-width"]';
  const width=cfg.width;
  const right=`${app} ${main} ~ aside`;
  const classic='main [data-testid="sidebarColumn"]';
  // 主栏居中后，搜索框不能比实际留白宽，尤其是 1024 像素窗口与 800 像素主栏的组合。
  const room=`max(0px,calc((100vw - ${width}px)/2 - 12px))`;
  let css=`
    @media(min-width:1000px) {
      ${primary} {width:min(${width}px,100%)!important;max-width:${width}px!important}
      ${app} ${main} {--x-main-column-width:${width}px; max-width:min(100%,${width}px)!important}
    }
  `;
  if (cfg.nav) css+=`
    :is(header[role=banner],${rail}) nav a:is(
      [href="/i/premium"],[href^="/i/premium/"],[href="/i/verified-orgs"],[href="/i/jobs"],
      [href="/jobs"],[href="/compose/articles"],[href="/i/topics"],[href="/i/organizations"]
    ):not(:has([data-icon="icon-person"])) {display:none!important}
    ${app} div:has(> ${rail}) {--x-sidebar-expanded:0!important;--x-sidebar-open:0!important}
    header[role=banner] nav[role=navigation] a[aria-label] > div > div:has(> span):not(:has(svg)) {display:none!important}
    header[role=banner] nav[role=navigation] a[aria-label] > div {justify-content:center}
    @media(min-width:1024px) {
      header[role=banner]:has(nav[role=navigation]),header[role=banner] > div:has(nav[role=navigation]) {
        flex:0 0 76px!important;width:76px!important
      }
      header[role=banner] > div > div:has(nav[role=navigation]) {width:76px!important}
    }
  `;
  if (cfg.sidebar) css+=`
    @media(min-width:1024px) {
      ${app} div:has(> ${main} ~ aside) {display:block!important}
      ${app} div:has(> div > ${rail}) {position:fixed!important;inset-block:0;inset-inline-start:0;z-index:10}
      ${app} ${main} {
        width:min(${width}px,calc(100vw - 200px))!important; margin-inline:auto!important;
        --x-timeline-max-width:100%;
      }
      ${right} {
        position:fixed!important;inset:0 0 auto auto!important;
        width:min(340px,${room})!important;min-width:0!important;max-width:340px!important;
        box-sizing:border-box!important;height:auto!important;margin:0!important;z-index:9
      }
      ${right} > div > div > :not(:has(form[role=search])):not(form),
      ${right}:not(:has(form[role=search])) {display:none!important}
      /* X 会在滚动时给内层写入 top 和 bottom，外层 fixed 无法抵消这段位移。 */
      :is(${right},${classic}) :is(div.sticky,div[style*="top:"]):has(form[role=search]),
      ${right} > div > div:has(form[role=search]) {
        position:static!important;inset:auto!important;transform:none!important;translate:none!important;
        min-width:0!important;max-width:100%!important;box-sizing:border-box!important
      }
      ${right} > div > div:has(form[role=search]) {
        --sidebar-pad:10px!important;padding:12px 10px!important;gap:0!important;margin:0!important;
      }
      ${right} > div > div > div:has(form[role=search]) {
        margin-block:0!important;padding-block:0!important;
      }
      /* 搜索底板本来左右各延伸 24px，精简右栏后会盖过时间线边框。 */
      ${right} div:has(form[role=search])::before,
      ${classic} div:has(form[role=search])::before {content:none!important}
      ${right} form[role=search] {min-width:0!important;max-width:100%!important}
      main [data-testid="sidebarColumn"] :is(aside[role=complementary],section[role=region],[data-testid="trend"],[data-testid="premium-signup-promo"]) {
        display:none!important
      }
      main [data-testid="sidebarColumn"]:not(:has([role=search],input[type=search])) {display:none!important}
      main [data-testid="sidebarColumn"]:has([role=search],input[type=search]) {position:fixed!important;inset:0 14px auto auto!important;
        min-width:0!important;max-width:min(320px,max(0px,calc((100vw - ${width}px)/2 - 26px)))!important}
      main[role=main]:has([data-testid="primaryColumn"]) {flex-grow:1!important;align-items:center!important}
      header[role=banner]:has(nav[role=navigation]):has(+ main [data-testid="primaryColumn"]) {
        position:fixed!important;left:0;top:0;z-index:9
      }
      ${primary} {margin-inline:auto!important}
    }
    ${cfg.nav?"":`@media(min-width:1280px) {
      ${app} ${main} {margin-inline-start:max(270px,calc((100% - ${width}px)/2))!important}
      ${right} {max-width:min(340px,calc(100vw - ${width}px - 282px))!important}
    }`}
  `;
  if (cfg.topics) css+=`
    main :is([data-testid="topicRecommendation"],[data-testid="TopicCarousel"],
      a[href^="/i/flow/topics_selector"],a[href^="/i/topics/picker/home"]),
    main li[data-index]:has(a[href^="/i/flow/topics_selector"]):not(:has(article)) {display:none!important}
  `;
  if (cfg.promoted) css+=`
    main [data-testid="placementTracking"] article,
    main article:is([data-promoted="true"],[data-testid="promotedTweet"]),
    main article:has([data-testid="promotedIndicator"]) {display:none!important}
    ${app} main li[data-index]:has(article :is([data-testid="promotedIndicator"],[data-ad-id],
      a[href*="ads.twitter.com/"] + button[data-slot="xds-menu-trigger"],
      a[href*="/i/ads/"] + button[data-slot="xds-menu-trigger"])) {
      block-size:1px!important; overflow:hidden!important; visibility:hidden!important
    }
  `;
  if (cfg.grok) css+=`
    [data-slot="xds-dock-window"][data-closed]:has([data-slot="xds-dock-launcher"] [data-icon="icon-logo-grok"]),
    [data-testid="GrokDrawer"]:not(:has([aria-expanded="true"],[role="dialog"],textarea,[contenteditable="true"])) {
      display:none!important
    }
  `;
  if (cfg.counts) css+=`
    main article :is([data-engagement-action="like"],[data-engagement-action="retweet"],[data-engagement-action="reply"],
      [data-testid="like"],[data-testid="unlike"],[data-testid="retweet"],[data-testid="unretweet"],[data-testid="reply"])
      span[dir] {visibility:hidden!important}
  `;
  if (cfg.views) css+=`
    main article a[href*="/status/"][href$="/analytics"] span[dir],
    main article [data-testid="viewCount"] {visibility:hidden!important}
  `;
  return css+chat;
}

if (typeof window!=="undefined") mountSite("x",timelineStyles,timelineTools);
