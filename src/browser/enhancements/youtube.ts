// [INPUT] 网格实际宽度、视频与帖子列数及可见性偏好
// [OUTPUT] 在首页、订阅和频道页调节布局，按需收起 Shorts 推荐和头像
// [ROLE] 只在 YouTube 主站使用浏览器样式和尺寸观察
// [PROTOCOL] 不改播放器或网站组件原型。保留 Shorts 专页和正常视频入口
import {mountSite} from "./page";
import type {Choices} from "./config";

type Options=Choices<"youtube">;
export function columns(count:number,width:number,adaptive:boolean) {
  if (!adaptive) return count;
  return Math.min(count,width<400?1:width<=640?2:width<=768?3:width<=1000?4:count);
}

const browse='ytd-browse:is([page-subtype="home"],[page-subtype="subscriptions"],[page-subtype="channels"])';
const grid=browse+' ytd-rich-grid-renderer:not([is-shorts-grid])';
export function youtubeStyles(cfg:Options,path:string,width:number) {
  const channel=/^\/(?:@[^/]+|(?:c|channel|user)\/[^/]+)(?:\/|$)/.test(path);
  const shortsPage=/^\/shorts(?:\/|$)/.test(path) || channel && /\/shorts\/?$/.test(path);
  const count=columns(channel?cfg.channel:cfg.videos,width,cfg.adaptive);
  const posts=columns(cfg.posts,width,cfg.adaptive);
  let css="";
  if (!shortsPage && (channel || path==="/" || /^\/feed\/subscriptions/.test(path))) {
    css+=`
      ${grid} {
        --ytd-rich-grid-items-per-row:${count}!important;
        --ytd-rich-grid-posts-per-row:${posts}!important;
        --ytd-rich-grid-item-min-width:0px!important;
        --ytd-rich-grid-item-max-width:100%!important;
      }
      ${grid} > #contents > ytd-rich-item-renderer:not([is-slim-media]) {
        --air-cols:${count};
        width:calc(100% / var(--air-cols) - var(--ytd-rich-grid-item-margin,16px) - .1px)!important;
        margin-inline:calc(var(--ytd-rich-grid-item-margin,16px) / 2)!important;
        min-width:0!important; max-width:none!important; flex-grow:0!important;
      }
      ${grid} > #contents > ytd-rich-item-renderer:is([is-post],:has(ytd-post-renderer,ytd-backstage-post-thread-renderer,yt-post-view-model)) {
        --air-cols:${posts};
      }
      #home-page-skeleton .rich-grid-media-skeleton {width:calc(100% / ${count} - 16px)!important;min-width:0!important}
    `;
    if (channel && cfg.wide) css+=`
      ytd-browse[page-subtype="channels"] ytd-two-column-browse-results-renderer:has(ytd-rich-grid-renderer) {
        width:100%!important;max-width:none!important
      }
      ytd-browse[page-subtype="channels"] #primary:has(ytd-rich-grid-renderer) {
        max-width:none!important; width:100%!important; padding-inline:20px!important;box-sizing:border-box
      }
    `;
  }
  if (cfg.avatars) css+=`
    ytd-rich-item-renderer :is(#avatar-link,#avatar-container,.ytLockupMetadataViewModelAvatar,
      .yt-lockup-metadata-view-model--avatar,.yt-lockup-metadata-view-model-wiz__avatar),
    #home-page-skeleton .channel-avatar {display:none!important}
  `;
  if (cfg.shorts && !shortsPage) css+=`
    :is(ytd-browse,ytd-search,ytd-watch-flexy,ytd-watch-grid)
      :is(ytd-reel-shelf-renderer,ytd-rich-shelf-renderer[is-shorts],yt-reel-shelf-view-model),
    ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts],ytd-reel-shelf-renderer),
    :is(ytd-browse,ytd-search) :is(ytd-rich-item-renderer,ytd-video-renderer,ytd-grid-video-renderer):has(
      a#thumbnail[href^="/shorts/"],yt-lockup-view-model > a[href^="/shorts/"],yt-shorts-lockup-view-model)
      {display:none!important}
  `;
  if (cfg.titles) css+=`
    :is(ytd-rich-item-renderer,ytd-video-renderer,ytd-compact-video-renderer,ytd-grid-video-renderer)
      :is(#video-title,.ytLockupMetadataViewModelTitle,.yt-lockup-metadata-view-model-wiz__title,h3.yt-lockup-metadata-view-model__title,yt-formatted-string#video-title, h3 .yt-core-attributed-string) {
        max-height:none!important; -webkit-line-clamp:unset!important; white-space:normal!important
      }
  `;
  return css;
}

let available=0;
function watch(signal:AbortSignal,refresh:()=>void) {
  let root:Element|null=null;
  let frame=0;
  const measure=()=>{
    frame=0;
    if (signal.aborted) return;
    const current=Array.from(document.querySelectorAll(grid)).find(g=>g.clientWidth>0)??null;
    if (current!==root) {
      resize.disconnect();
      root=current;
      if (root) resize.observe(root);
    }
    available=root?.clientWidth || innerWidth;
    refresh();
  };
  const schedule=()=>{if (!frame && !signal.aborted) frame=requestAnimationFrame(measure);};
  const resize=new ResizeObserver(entries=>{
    if (entries.some(entry=>entry.target.clientWidth!==available)) schedule();
  });
  for (const event of ["yt-navigate-finish","yt-page-data-updated","yt-rendererstamper-finished","DOMContentLoaded"])
    document.addEventListener(event,schedule,{signal});
  window.addEventListener("resize",schedule,{signal});
  signal.addEventListener("abort",()=>{cancelAnimationFrame(frame);resize.disconnect();},{once:true});
  measure();
}
if (typeof window!=="undefined") mountSite("youtube",(cfg,path)=>youtubeStyles(cfg,path,available||innerWidth),watch);
