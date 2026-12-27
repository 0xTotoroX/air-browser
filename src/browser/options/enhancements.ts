// [INPUT] 各网站本机开关、真实权限和脚本登记
// [OUTPUT] 独立启停的网站增强设置及有界选项
// [ROLE] 浏览器设置页的按站配置，主面板不加载网站工具
// [PROTOCOL] 只在用户主动打开站点时申请它的权限，保存后按实际结果刷新
import {catalog,fields,origins,readSite,sites,type Site} from "../enhancements/config";
import {el,text,toggle} from "../ui/controls";

type Commit=(op:()=>Promise<unknown>,control?:HTMLInputElement|HTMLButtonElement|HTMLSelectElement)=>Promise<void>;
async function change(id:Site,field:string,value:number|boolean) {
  if (field==="enabled" && value && !await chrome.permissions.request({origins:origins(id)}))
    throw Error("未获得网站权限，设置保持关闭");
  const result=await chrome.runtime.sendMessage({type:"air.web.edit",id,field,value});
  if (!result?.ok) throw Error(result?.error || "网站设置未保存");
}

export async function enhancements(row:(title:string)=>HTMLDivElement,commit:Commit) {
  const host=el("div",{className:"enhancements"});
  const registrations=await chrome.scripting.getRegisteredContentScripts();
  const groups=await Promise.all(sites.map(async id=>{
    const {name,hosts}=catalog[id];
    const config=await readSite(id);
    const group=el("section",{attrs:{"data-website":id,"aria-label":name}});
    const line=row(name);
    line.classList.add("website-title");
    const input=toggle(name,config.enabled);
    input.title="仅在 "+hosts.join("、")+" 上自动运行";
    input.onchange=()=>void commit(()=>change(id,"enabled",input.checked),input);
    line.append(input);
    group.append(line);
    if (!config.enabled) return group;
    if (!registrations.some(s=>s.id==="air-web-"+id) || !await chrome.permissions.contains({origins:origins(id)}))
      group.append(text("p","尚未生效，请检查网站权限后重新开启","website-error"));
    for (const [field,spec] of Object.entries(fields(id))) {
      const current=Reflect.get(config,field);
      const sub=row(spec.label);
      const label=name+" · "+spec.label;
      if ("choices" in spec) {
        const select=el("select",{attrs:{"aria-label":label}});
        for (const n of spec.choices)
          select.append(new Option(String(n)+(field==="width"?" px":""),String(n),false,n===current));
        select.onchange=()=>void commit(()=>change(id,field,Number(select.value)),select);
        sub.append(select);
      } else {
        const check=toggle(label,current===true);
        check.onchange=()=>void commit(()=>change(id,field,check.checked),check);
        sub.append(check);
      }
      group.append(sub);
    }
    if(id==="x"){
      const history=row("浏览历史");
      history.append(el("a",{className:"compact",text:"查看与管理",attrs:{href:"rewind.html",target:"_blank",rel:"noopener"}}));
      const rules=row("过滤规则");
      rules.append(el("a",{className:"compact",text:"配置与试用",attrs:{href:"filters.html",target:"_blank",rel:"noopener"}}));
      group.append(history,rules);
    }
    return group;
  }));
  host.append(...groups);
  return host;
}
