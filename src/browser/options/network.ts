// [INPUT] 网站权限、实际 WebRTC 控制状态和选择设置入口的标签
// [OUTPUT] WebRTC、时区与原标签时间核对、Cookie 导出偏好与独立撤权
// [ROLE] 网络与隐私设置。只有点击启用或添加规则才请求权限
// [PROTOCOL] 不因全站倍速权限主动改变任何时区，切换后不自动刷新工作页面
import {button,el,text,toggle,type Icon,showError} from "../ui/controls";
import {exportDefault,formatLabels,setExportDefault} from "../cookies/preferences";
import {allSites} from "../core/settings";
import {origin,choice} from "../privacy/rules";
import {readZones,syncZones,zones} from "../privacy/timezone";
import {policies,rtcState,saveInactivePolicy,setRTC,type Policy} from "../privacy/webrtc";

type Row = (title:string,glyph?:Icon)=>HTMLDivElement;
type Commit = (write:()=>Promise<unknown>,control?:HTMLInputElement|HTMLButtonElement|HTMLSelectElement)=>Promise<void>;
const hints:Record<string,string> = {
  "America/Los_Angeles":"洛杉矶", "America/New_York":"纽约", "America/Chicago":"芝加哥",
  "Europe/Istanbul":"伊斯坦布尔", "Asia/Tokyo":"东京", "Asia/Shanghai":"上海",
  "Asia/Hong_Kong":"香港", "Asia/Taipei":"台北", "Asia/Singapore":"新加坡",
  "Europe/London":"伦敦","Europe/Berlin":"柏林","Europe/Paris":"巴黎","Australia/Sydney":"悉尼",
};
const descriptions:Record<Policy,string>={
  default:"允许浏览器尝试多条网络路径。",
  default_public_and_private_interfaces:"使用默认网络，允许局域网地址参与连接。",
  default_public_interface_only:"不提供默认局域网地址，仍可直接连接公网。",
  disable_non_proxied_udp:"限制 WebRTC 直连 UDP，可能影响语音和视频通话。",
};

function picker(label:string,values:Record<string,string>,value:string,onChange:(v:string)=>void) {
  const select=el("select",{attrs:{"aria-label":label}});
  for (const [key,title] of Object.entries(values)) select.append(new Option(title,key,false,key===value));
  select.onchange=()=>onChange(select.value);
  return select;
}

function zoneField(label:string,value:string,save?:(zone:string)=>void) {
  const input=el("input",{type:"search",value,className:"zone-input",
    placeholder:"城市或时区",attrs:{"aria-label":label,list:"zones",autocomplete:"off",spellcheck:"false"}});
  input.onfocus=()=>input.select();
  if (save) input.onchange=()=>{
    const zone=zones.find(z=>z.toLowerCase()===input.value.trim().toLowerCase() || hints[z]===input.value.trim());
    if (!zone) {
      input.value=value;
      showError(Error("请从列表中选择城市或时区"));
    } else if (zone!==value) save(zone);
  };
  return input;
}

async function grant(origins:string[]) {
  if (!await chrome.permissions.request({origins})) throw Error("未获得网站权限，原规则已保留");
}

async function currentZone(pattern:string) {
  const id=Number(new URL(location.href).searchParams.get("sourceTab"));
  if (!Number.isInteger(id) || id<=0) return;
  try {
    const tab=await chrome.tabs.get(id);
    if (!tab.url || origin(tab.url)!==pattern) return;
    const [result]=await chrome.scripting.executeScript({target:{tabId:id},world:"MAIN",
      func:(expected:string)=>{
        if (location.protocol+"//"+location.hostname+"/*"!==expected) return;
        return [new Intl.DateTimeFormat().resolvedOptions().timeZone,new Date().getTimezoneOffset()];
      },args:[pattern]});
    const info=result?.result;
    if (Array.isArray(info) && typeof info[0]==="string" && info[0].length<=80 && Number.isFinite(info[1]))
      return info[0];
  } catch { /* 原标签已关闭、导航或无权读取 */ }
}

export async function network(active:string|undefined,row:Row,commit:Commit) {
  const [config,rtc]=await Promise.all([readZones(),rtcState()]);
  const panel=el("div",{className:"network"});
  const web=row("WebRTC 网络控制","privacy");
  const policy=picker("网络策略",policies,rtc.selected,v=>{
    if (rtc.enabled) void commit(()=>setRTC(true,v as Policy));
    else void commit(()=>saveInactivePolicy(v as Policy));
  });
  const control=toggle("WebRTC 网络控制",rtc.enabled);
  control.onchange=()=>void commit(()=>setRTC(control.checked,policy.value as Policy),control);
  web.append(control);
  const line=row("网络策略");
  line.append(policy);
  const note=text("p",descriptions[rtc.selected],"network-help");
  panel.append(web,line,note);
  if (rtc.conflict) {
    const current=rtc.actual && policies[rtc.actual] ? "，当前为「"+policies[rtc.actual]+"」" : "";
    panel.append(text("p",rtc.conflict+current,"network-warning"));
  } else if (rtc.managed) {
    note.textContent="已生效。"+note.textContent;
  } else note.textContent+=" 开启时需授予隐私设置权限。";

  if (await chrome.permissions.contains({permissions:["cookies"]})) {
    const access=row("Cookie 管理","cookies");
    const revoke=button("撤销 Cookie 权限",undefined,"撤销权限");
    revoke.className="compact";
    revoke.onclick=()=>void commit(async()=>{
      if(!await chrome.permissions.remove({permissions:["cookies"]})||
         await chrome.permissions.contains({permissions:["cookies"]})) throw Error("未能撤销 Cookie 权限");
    },revoke);
    access.append(revoke);
    const format=row("默认导出格式");
    const select=picker("默认导出格式",formatLabels,await exportDefault(),value=>void commit(()=>setExportDefault(value),select));
    format.append(select);
    panel.append(access,format);
  }

  const title=row("网页时区","sites");
  title.classList.add("zone-heading");
  const enabled=toggle("网页时区",config.enabled);
  enabled.onchange=()=>void commit(()=>syncZones(s=>{s.enabled=enabled.checked;}),enabled);
  title.append(enabled);
  panel.append(title);
  if (!config.enabled) return panel;

  const list=el("datalist",{id:"zones"});
  for (const zone of zones) list.append(new Option(hints[zone] || zone.replaceAll("_"," "),zone));
  const standard=row("默认时区");
  standard.append(zoneField("默认时区",config.defaultZone,zone=>void commit(()=>syncZones(s=>{s.defaultZone=zone;}))));
  const scope=row("应用范围");
  scope.append(picker("应用范围",{listed:"仅指定网站",all:"所有网站，可单独排除"},
    config.everywhere?"all":"listed",v=>void commit(async()=>{
      if (v==="all") await grant(allSites);
      await syncZones(s=>{s.everywhere=v==="all";});
    })));
  panel.append(list,standard,scope);
  if (active) {
    const observed=await currentZone(active);
    const current=row(new URL(active).host);
    const target=choice(config,active);
    current.append(text("span",observed ? "网页读到 "+observed+(target && target!==observed?" · 请刷新":"") : "未能读取原页","status"));
    panel.append(current);
  }
  panel.append(text("h2","网站规则"));
  for (const [site,zone] of Object.entries(config.rules)) {
    const name=site.slice(0,-2);
    const item=row(name);
    const remove=button("移除 "+name,"close");
    remove.onclick=()=>void commit(()=>syncZones(s=>{delete s.rules[site];}),remove);
    const edit=button("修改 "+name,undefined,zone==="*"?"默认时区":zone || "跟随系统");
    edit.className="compact";
    edit.onclick=()=>{
      address.value=name;
      mode.value=zone==="*"?"default":zone?"custom":"exclude";
      custom.value=zone && zone!=="*"?zone:config.defaultZone;
      updateForm();
      mode.focus();
    };
    item.append(edit,remove);
    panel.append(item);
  }
  const form=el("form",{className:"zone-form"});
  const address=el("input",{type:"text",className:"zone-input",placeholder:"域名或网址",value:active?.slice(0,-2),
    attrs:{"aria-label":"网站地址",autocomplete:"off",required:""}});
  const mode=picker("网站时区规则",{default:"默认时区",custom:"指定时区",exclude:"跟随系统"},"default",updateForm);
  const custom=zoneField("网站时区",config.defaultZone);
  const add=button("保存网站规则",undefined,"添加");
  add.type="submit";
  add.className="compact";
  function updateForm() {
    custom.hidden=mode.value!=="custom";
    const site=origin(address.value);
    add.textContent=site && Object.hasOwn(config.rules,site)?"更新":"添加";
  }
  address.oninput=updateForm;
  form.onsubmit=e=>{
    e.preventDefault();
    const site=origin(address.value);
    if (!site) return showError(Error("请填写有效的 HTTP 或 HTTPS 网站"));
    const zone=mode.value==="custom"?zones.find(z=>z.toLowerCase()===custom.value.trim().toLowerCase() || hints[z]===custom.value.trim())
      :mode.value==="exclude"?"":"*";
    if (zone===undefined) return showError(Error("请选择有效的时区"));
    void commit(async()=>{
      if (zone) await grant([site]);
      await syncZones(s=>{s.rules[site]=zone;});
    },add);
  };
  updateForm();
  form.append(address,mode,custom,add);
  panel.append(form,text("p","只匹配所填网站，省略协议时使用 HTTPS。修改后请刷新已打开的网页。","network-help"));
  return panel;
}
