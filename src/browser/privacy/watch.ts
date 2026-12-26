// [INPUT] 该文档的时区规则变化。
// [OUTPUT] 停用或移除时，让已打开的文档交还原生时间接口。
// [POS] 授权页的隔离脚本，页面只能收到本页的目标时区。
// [PROTOCOL] 切换到新时区需刷新页面，不主动重载用户网页。
import {choice, origin, zoneKey, type Zones} from "./rules";

const pattern = origin(location.origin);
if (pattern) {
  let seq = 0;
  function reconcile() {
    const tick = ++seq;
    void chrome.storage.local.get(zoneKey).then(data=>{
      if (seq!==tick) return;
      const config:Zones|undefined=data[zoneKey];
      const detail = config?.rules ? choice(config,pattern!) : "";
      window.dispatchEvent(new CustomEvent("air:clock:check",{detail}));
    });
  }
  chrome.storage.local.onChanged.addListener(changes=>{ if (changes[zoneKey]) reconcile(); });
  window.addEventListener("pageshow",reconcile);
  reconcile();
}
