// [INPUT] 构建时写入的单个 IANA 时区。只在登记的网站页面环境中运行。
// [OUTPUT] 同一瞬间的本地日历、时区偏移和默认格式，保留 UTC 及显式时区。
// [POS] 独立页面入口。无扩展 API、网络访问或站点清单。
// [PROTOCOL] 关闭时只撤销仍属于本次安装的修改。切换后刷新重建已缓存的格式器。
const zone = "__AIR_ZONE__";
const Native = Date;
const Formatter = Intl.DateTimeFormat;
const proto = Native.prototype;
const time = proto.getTime;
const iso = proto.toISOString;
const undo:Array<()=>void>=[];
const offsetFormat = new Formatter("en-US",{timeZone:zone,timeZoneName:"longOffset",hour:"2-digit"});
const labelFormat = new Formatter("en-US",{timeZone:zone,timeZoneName:"long"});
const part = (formatter:Intl.DateTimeFormat, ms:number)=>
  formatter.formatToParts(ms).find(item=>item.type==="timeZoneName")?.value ?? "";

function offset(ms:number) {
  if (!Number.isFinite(ms)) return NaN;
  const m = /^GMT([+-])(\d+):(\d+)(?::(\d+))?$/.exec(part(offsetFormat,ms));
  return m ? (m[1]==="-"?-1:1)*(Number(m[2])*3600+Number(m[3])*60+Number(m[4]??0))*1000 : 0;
}
function local(date:Date) {
  const ms=time.call(date);
  return new Native(ms+offset(ms));
}

// 本地无时区的日历时间转回绝对时刻。重叠取较早的一次，空缺按夏令时跳过的长度顺延。
function instant(wall:number) {
  if (!Number.isFinite(wall)) return NaN;
  const before=offset(Math.max(-8.64e15,wall-86400000));
  const after=offset(Math.min(8.64e15,wall+86400000));
  const early=wall-before;
  return before===after || offset(early)===before || offset(wall-after)!==after ? early : wall-after;
}
function replace(target:object,key:string,value:unknown) {
  const old=Object.getOwnPropertyDescriptor(target,key);
  if (!old?.configurable || !("value" in old)) return;
  Object.defineProperty(target,key,{...old,value});
  undo.push(()=>{
    if (Object.getOwnPropertyDescriptor(target,key)?.value===value) Object.defineProperty(target,key,old);
  });
}
function restore() {
  window.removeEventListener("air:clock:check",check);
  for (const revert of undo.reverse()) revert();
  undo.length=0;
}
function check(e:Event) {
  if ((e as CustomEvent).detail!==zone) restore();
}
function options(input?:Intl.DateTimeFormatOptions) {
  if (input===null || input?.timeZone!==undefined) return input;
  return Object.create(input===undefined?null:Object(input),{timeZone:{value:zone,enumerable:true}});
}
function display(date:Date,kind:string) {
  const ms=time.call(date);
  if (!Number.isFinite(ms)) return "Invalid Date";
  const value=local(date);
  const day=value.toUTCString().split(" ");
  const datePart=[day[0].slice(0,3),day[2],day[1],day[3]].join(" ");
  if (kind==="toDateString") return datePart;
  const clock=iso.call(value).split("T")[1].slice(0,8);
  const suffix=part(offsetFormat,ms).replace(":","").replace(/^GMT$/,"GMT+0000");
  const timePart=clock+" "+suffix+" ("+part(labelFormat,ms)+")";
  return kind==="toTimeString"?timePart:datePart+" "+timePart;
}
function parse(value:string) {
  // ISO 日期（无时间）按 UTC 解析，显式偏移和非 ISO 语法交给浏览器。
  const s=value.trim();
  return /^\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(s)
    ? instant(Native.parse(s+"Z")) : Native.parse(value);
}
function construct(args:unknown[],target:Function) {
  if (args.length>=2) return Reflect.construct(Native,[instant(Reflect.apply(Native.UTC,Native,args))],target);
  return Reflect.construct(Native,typeof args[0]==="string"?[parse(args[0])]:args,target);
}
const clock=new Proxy(Native,{
  apply:()=>display(new Native(),"toString"),
  construct:(_,args,target)=>construct(args,target),
  get:(obj,key,receiver)=>key==="parse"?parse:Reflect.get(obj,key,receiver),
});
const formatter=new Proxy(Formatter,{
  construct:(obj,[locale,opt],target)=>Reflect.construct(obj,[locale,options(opt)],target),
  apply:(obj,self,[locale,opt])=>Reflect.apply(obj,self,[locale,options(opt)]),
});
try {
  for (const name of ["FullYear","Month","Date","Day","Hours","Minutes","Seconds","Milliseconds"]) {
    const get=Reflect.get(proto,"getUTC"+name);
    replace(proto,"get"+name,function(this:Date){return get.call(local(this));});
    const set=Reflect.get(proto,"setUTC"+name);
    if (set) replace(proto,"set"+name,function(this:Date,...args:unknown[]){
      const value=local(this);
      return proto.setTime.call(this,instant(Reflect.apply(set,value,args) as number));
    });
  }
  replace(proto,"getYear",function(this:Date){return local(this).getUTCFullYear()-1900;});
  replace(proto,"setYear",function(this:Date,year:number){
    const n=Math.trunc(+year);
    return proto.setFullYear.call(this,n>=0 && n<100?n+1900:n);
  });
  replace(proto,"getTimezoneOffset",function(this:Date){return -offset(time.call(this))/60000;});
  for (const name of ["toString","toDateString","toTimeString"]) {
    replace(proto,name,function(this:Date){return display(this,name);});
  }
  for (const name of ["toLocaleString","toLocaleDateString","toLocaleTimeString"] as const) {
    const method=proto[name];
    replace(proto,name,function(this:Date,locale?:string,opt?:Intl.DateTimeFormatOptions){
      return Reflect.apply(method,this,[locale,options(opt)]);
    });
  }
  replace(window,"Date",clock);
  replace(proto,"constructor",clock);
  replace(Intl,"DateTimeFormat",formatter);
  replace(Formatter.prototype,"constructor",formatter);
  const now=Reflect.get(globalThis,"Temporal")?.Now;
  if (now) {
    replace(now,"timeZoneId",()=>zone);
    for (const key of ["plainDateISO","plainTimeISO","plainDateTimeISO","zonedDateTimeISO"]) {
      const method=now[key];
      if (method) replace(now,key,(tz=zone)=>method.call(now,tz));
    }
  }
  window.addEventListener("air:clock:check",check);
} catch {restore();}
