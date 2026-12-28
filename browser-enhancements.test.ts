// [INPUT] 网站增强开关、列数、页面地址与独立构建清单
// [OUTPUT] 站点隔离、配置边界、路径和响应式规则回归
// [ROLE] 离线规则测试。页面行为见 tests/browser/enhancements.chromium.mjs
import {expect,test} from "bun:test";
import {catalog,origins,parseSite,sites,key} from "./src/browser/enhancements/config";
import {newsStyles} from "./src/browser/enhancements/ithome";
import {columns,youtubeStyles} from "./src/browser/enhancements/youtube";
import {timelineStyles} from "./src/browser/enhancements/x";
import {browserManifest,browserFiles} from "./browser-package.mjs";

test("三个站点仅限指定域名，未选中不运行，不新增常驻或管理权限",()=>{
  expect(new Set(sites.map(key)).size).toBe(3);
  expect(browserManifest).not.toHaveProperty("host_permissions");
  expect(browserManifest).not.toHaveProperty("content_scripts");
  for(const site of sites) {
    expect(parseSite(site,null).enabled).toBe(false);
    expect(parseSite(site,{enabled:"true"}).enabled).toBe(false);
    expect(browserFiles).toContain("web-"+site+".js");
    for(const pattern of origins(site)) expect(pattern).toMatch(/^https:\/\/[a-z.]+\/\*$/);
  }
  expect(catalog.youtube.hosts).toEqual(["www.youtube.com"]);
});
test("错误配置不会扩展 CSS 或把开关串到其他站点",()=>{
  expect(parseSite("x",{width:"600px;display:none",nav:false}).width).toBe(700);
  const yt=parseSite("youtube",{videos:30,channel:6,posts:1,shorts:false,nav:true});
  expect(yt.videos).toBe(4);
  expect(yt.channel).toBe(6);
  expect(yt.shorts).toBe(false);
  expect(yt).not.toHaveProperty("nav");
  expect(parseSite("x",{views:1}).views).toBe(false);
});
test("主页、双代文章路径和检索列表按域内地址分别处理，标题与评论原样保留",()=>{
  const cfg=parseSite("ithome",{nav:false});
  expect(newsStyles(cfg,"/")).toContain("#nnews");
  for(const path of ["/0/727/283.htm","/1/047/297.htm","/2/112/124.html"]) {
    expect(newsStyles(cfg,path)).toContain("#dt");
    expect(newsStyles({...cfg,article:false},path)).toBe("");
  }
  for(const path of ["/tags/AI/","/search/abc.html"]) expect(newsStyles(cfg,path)).toContain("#list");
  for(const path of ["/user","/foo/123.htm","/1/047/x.htm"]) expect(newsStyles(cfg,path)).toBe("");
});
test("视频网格跟随内容宽度，宽屏和频道页各自服从选择",()=>{
  expect([350,640,641,768,769,1000,1001].map(n=>columns(6,n,true))).toEqual([1,2,3,3,4,4,6]);
  expect(columns(4,570,false)).toBe(4);
  expect(columns(2,750,true)).toBe(2);
  const cfg=parseSite("youtube",{videos:5,channel:6,posts:2});
  for(const p of ["/","/feed/subscriptions"])expect(youtubeStyles(cfg,p,1340)).toContain("--air-cols:5");
  for(const p of ["/@sample/videos","/channel/abc/videos"])expect(youtubeStyles(cfg,p,1340)).toContain("--air-cols:6");
  for(const p of ["/shorts/abc","/@sample/shorts"])expect(youtubeStyles(cfg,p,1400)).not.toContain("shorts/");
  expect(youtubeStyles(cfg,"/watch",1180)).not.toContain("--air-cols");
});
test("X 保留搜索布局、打开的会话、写作和设置，私信悬浮按钮可独立隐藏",()=>{
  const cfg=parseSite("x",null);
  expect(timelineStyles(cfg,"/home")).toContain("700px");
  expect(timelineStyles(cfg,"/home")).not.toContain("data-engagement-action");
  expect(cfg.hideChat).toBe(true);
  expect(timelineStyles({...cfg,hideChat:false},"/home")).not.toContain("icon-chat");
  for(const path of ["/search","/explore"]){
    const css=timelineStyles(cfg,path);
    expect(css).toContain("icon-chat");
    expect(css).not.toContain("primaryColumn");
    expect(css).not.toContain("form[role=search]");
    expect(timelineStyles({...cfg,hideChat:false},path)).toBe("");
  }
  for(const p of ["/messages","/i/chat/abc","/compose/post","/settings/account","/i/grok"]) expect(timelineStyles(cfg,p)).toBe("");
  expect(timelineStyles({...cfg,promoted:false},"/home")).not.toContain("placementTracking");
  expect(timelineStyles({...cfg,grok:false},"/home")).not.toContain("GrokDrawer");
});
