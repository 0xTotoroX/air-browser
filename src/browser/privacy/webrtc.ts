// [INPUT] 独立开关、四种 Chromium 策略、浏览器实际控制权
// [OUTPUT] 只在用户启用时申请隐私权限，写后读取有效值，停用只清除本扩展的设置
// [ROLE] 选项页的 WebRTC 控制，不监听网页流量
// [PROTOCOL] 不改其他扩展，不在后台抢回控制权，不用本地意图冒充生效
export const policies = {
  default:"性能优先",
  default_public_and_private_interfaces:"默认网络",
  default_public_interface_only:"仅默认公网地址",
  disable_non_proxied_udp:"禁止非代理 UDP",
};
export type Policy = keyof typeof policies;
export const rtcKey = "air.webrtc.v1";
const permission:chrome.permissions.Permissions = {permissions:["privacy"]};
const api = ()=>chrome.privacy?.network?.webRTCIPHandlingPolicy;
const own = "controlled_by_this_extension";

export async function rtcState() {
  const raw = (await chrome.storage.local.get(rtcKey))[rtcKey];
  const saved = raw && typeof raw==="object" ? raw : {};
  const value = "selected" in saved ? saved.selected : undefined;
  const selected = typeof value==="string" && Object.hasOwn(policies,value)
    ? value as Policy : "disable_non_proxied_udp";
  const available = await chrome.permissions.contains(permission);
  const actual = available ? await api()?.get({}) : undefined;
  const managed = actual?.levelOfControl===own;
  const enabled = managed || ("enabled" in saved && saved.enabled===true);
  const conflict = actual?.levelOfControl==="not_controllable" ? "由浏览器策略控制" :
    actual?.levelOfControl==="controlled_by_other_extensions" ? "由其他扩展控制" :
    available && !actual ? "此浏览器不支持 WebRTC 设置" :
    enabled && !available ? "隐私权限已撤销" :
    enabled && (!managed || actual?.value!==selected) ? "所选策略尚未生效" : "";
  return {selected,enabled,managed,conflict,actual:actual?.value as Policy|undefined};
}

export async function saveInactivePolicy(selected:Policy) {
  await navigator.locks.request(rtcKey, async()=>{
    if ((await rtcState()).enabled) throw Error("控制状态已更改，请重新选择");
    if (!Object.hasOwn(policies,selected)) throw Error("网络策略无效");
    await chrome.storage.local.set({[rtcKey]:{enabled:false,selected}});
  });
}

export async function setRTC(enabled:boolean,selected:Policy) {
  if (!Object.hasOwn(policies,selected)) throw Error("网络策略无效");
  if (enabled && !await chrome.permissions.request(permission)) throw Error("未获得隐私设置权限");
  await navigator.locks.request(rtcKey,async()=>{
    const setting=api();
    const before=await rtcState();
    if (!enabled) {
      if (setting && await chrome.permissions.contains(permission)) {
        await setting.clear({scope:"regular"});
        if ((await setting.get({})).levelOfControl===own) throw Error("尚未解除 Air 的控制");
      }
      await chrome.storage.local.set({[rtcKey]:{enabled:false,selected}});
      return;
    }
    if (!setting) throw Error("此浏览器不支持 WebRTC 设置");
    const control=(await setting.get({})).levelOfControl;
    if (control!==own && control!=="controllable_by_this_extension")
      throw Error(before.conflict || "请先解除其他策略的控制");
    try {
      await setting.set({value:selected,scope:"regular"});
      const result=await setting.get({});
      if (result.levelOfControl!==own || result.value!==selected) throw Error("策略未生效，请检查其他扩展");
      await chrome.storage.local.set({[rtcKey]:{enabled,selected}});
    } catch (error) {
      if (before.managed && before.actual) await setting.set({value:before.actual,scope:"regular"});
      else await setting.clear({scope:"regular"});
      throw error;
    }
  });
}

export async function watchRTC(refresh:()=>void) {
  if (await chrome.permissions.contains(permission)) api()?.onChange.addListener(refresh);
}
