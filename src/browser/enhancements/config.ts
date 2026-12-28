// [INPUT] 用户选择的网站、内置选项与本机保存的值
// [OUTPUT] 独立网站的授权范围、默认值、选项校验和读取
// [ROLE] 设置页、后台与各站入口共用的配置契约
// [PROTOCOL] 新站默认关闭，不从全站授权推断用户已启用

type Field = {label:string; initial:boolean} | {label:string; initial:number; choices:number[]};
const columns=[2,3,4,5,6,7,8];
export const catalog = {
  ithome:{
    name:"IT之家", hosts:["www.ithome.com","ithome.com"],
    fields:{
      nav:{label:"精简导航与居中搜索",initial:true},
      news:{label:"双栏新闻列表",initial:true},
      article:{label:"精简文章侧栏",initial:true},
      results:{label:"精简搜索和标签页",initial:true},
    },
  },
  youtube:{
    name:"YouTube",hosts:["www.youtube.com"],
    fields:{
      videos:{label:"首页与订阅每行视频",initial:4,choices:columns},
      channel:{label:"频道页每行视频",initial:4,choices:columns},
      posts:{label:"每行社区帖子",initial:2,choices:[1,2,3,4,5,6]},
      adaptive:{label:"窄窗口自动减少列数",initial:true},
      shorts:{label:"隐藏 Shorts 推荐",initial:true},
      avatars:{label:"隐藏视频卡片的频道头像",initial:true},
      wide:{label:"频道页宽屏布局",initial:true},
      titles:{label:"显示完整视频标题",initial:false},
    },
  },
  x:{
    name:"X",hosts:["x.com","twitter.com","mobile.twitter.com"],
    fields:{
      width:{label:"时间线宽度",initial:700,choices:[600,650,700,750,800]},
      sidebar:{label:"隐藏右侧推荐",initial:true},
      nav:{label:"精简导航栏",initial:true},
      topics:{label:"隐藏推荐关注话题",initial:true},
      promoted:{label:"隐藏推广帖",initial:true},
      grok:{label:"隐藏 Grok 悬浮入口",initial:true},
      hideChat:{label:"隐藏右下角私信按钮",initial:true},
      counts:{label:"隐藏回复、转发和点赞数",initial:false},
      views:{label:"隐藏浏览量",initial:false},
      inspect:{label:"帖子时间旁显示账号分析",initial:true},
      record:{label:"记录首页浏览历史",initial:false},
      filter:{label:"本地智能过滤",initial:false},
    },
  },
} satisfies Record<string,{name:string;hosts:string[];fields:Record<string,Field>}>;

export type Site = keyof typeof catalog;
export const sites=Object.keys(catalog) as Site[];
export const key=(id:Site)=>"air.web."+id+".v1";
export const origins=(id:Site)=>catalog[id].hosts.map(host=>"https://"+host+"/*");
export const fields=(id:Site):Record<string,Field>=>catalog[id].fields;
export type Choices<K extends Site>={enabled:boolean} & {
  [P in keyof typeof catalog[K]["fields"]]: typeof catalog[K]["fields"][P] extends {choices:number[]} ? number : boolean
};

export function parseSite<K extends Site>(id:K, value:unknown):Choices<K> {
  const raw=value && typeof value==="object" ? value as Record<string,unknown> : {};
  const config:Record<string,number|boolean>={enabled:raw.enabled===true};
  for (const [field,spec] of Object.entries(fields(id))) {
    const item=raw[field];
    config[field]="choices" in spec ? typeof item==="number" && spec.choices.includes(item) ? item : spec.initial
      : typeof item==="boolean" ? item : spec.initial;
  }
  return config as Choices<K>;
}
export async function readSite<K extends Site>(id:K) {
  return parseSite(id,(await chrome.storage.local.get(key(id)))[key(id)]);
}
