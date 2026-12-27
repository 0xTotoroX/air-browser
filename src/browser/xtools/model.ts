// [INPUT] X 可见推文、旧版回看快照
// [OUTPUT] 规范的本地记录、筛选与可重复导入的历史
// [ROLE] 纯数据边界，不使用网页提供的网址作为跳转目标

export const caps = [3000, 10000, 30000, 100000];
const handleRE = /^[a-z0-9_]{1,15}$/i;
export type Tweet = {
  id: string;
  handle: string;
  name: string;
  text: string;
  quote: string;
  context: string;
  image: boolean;
  video: boolean;
  media: string[];
  avatar: string;
  postedAt: string;
};
export type Visit = Tweet & { first: number; last: number; visits: number };
export function target(t: Tweet) {
  return "https://x.com/" + t.handle + "/status/" + t.id;
}
const str = (s: unknown, len = 12000) => (typeof s === "string" ? s.trim().slice(0, len) : "");
function asset(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 4096) return "";
  const url = URL.parse(raw);
  return url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    ["pbs.twimg.com", "prod-fastly-p.video.pscp.tv"].includes(url.hostname)
    ? url.href
    : "";
}
export function tweet(raw: any): Tweet {
  const id = str(raw?.id, 32),
    user = str(raw?.handle, 32).replace(/^@/, "");
  if (!/^\d{1,22}$/.test(id) || !handleRE.test(user)) throw Error("推文编号或账号不正确");
  const media = Array.isArray(raw.media) ? raw.media.slice(0, 4).map(asset).filter(Boolean) : [];
  const poster = (src: string) => /video_thumb|video_poster/i.test(src);
  return {
    id,
    handle: user,
    media,
    avatar: asset(raw.avatar),
    postedAt: str(raw.postedAt, 48),
    name: str(raw.name, 160) || user,
    text: str(raw.text),
    quote:
      typeof raw.quote === "object"
        ? [str(raw.quote?.name, 160), str(raw.quote?.text, 4000)].filter(Boolean).join(" · ")
        : str(raw.quote, 4200),
    context: str(raw.context, 240),
    image:
      raw.image === true ||
      (raw.image !== false && media.some((x: string) => !poster(x) && !x.includes("/card_img/"))),
    video: raw.video === true || media.some(poster),
  };
}
export function visit(raw: any): Visit {
  const t = tweet(raw);
  const first = raw.first ?? raw.seenAt,
    last = raw.last ?? raw.seenAt,
    visits = raw.visits ?? 1;
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first <= 0 ||
    last < first ||
    last > Date.now() + 86400000 ||
    !Number.isSafeInteger(visits) ||
    visits < 1
  )
    throw Error("回看时间或次数无效");
  return { ...t, first, last, visits };
}
export function combine(old: Visit | undefined, v: Visit, live = false): Visit {
  if (!old) return v;
  const [a, b] = v.last >= old.last ? [v, old] : [old, v];
  return {
    ...a,
    postedAt: a.postedAt || b.postedAt,
    avatar: a.avatar || b.avatar,
    media: a.media.length ? a.media : b.media,
    text: a.text || b.text,
    quote: a.quote || b.quote,
    context: a.context || b.context,
    image: a.image || b.image,
    video: a.video || b.video,
    first: Math.min(old.first, v.first),
    last: Math.max(old.last, v.last),
    visits: live ? old.visits + 1 : Math.max(old.visits, v.visits),
  };
}
export const categories = ["全部", "图片", "视频", "引用", "转帖"];
export function matches(t: Tweet, kind: string, q: string) {
  return (
    (kind === "全部" ||
      (kind === "图片" && t.image) ||
      (kind === "视频" && t.video) ||
      (kind === "引用" && !!t.quote) ||
      (kind === "转帖" && !!t.context)) &&
    (!q ||
      [t.text, t.name, "@" + t.handle, t.quote, t.context].some((x) =>
        x.toLowerCase().includes(q.toLowerCase()),
      ))
  );
}
export function unpack(data: any) {
  const rows = Array.isArray(data) ? data : data?.items;
  if (!Array.isArray(rows) || rows.length > 100000)
    throw Error("请选择不超过 100,000 条的 Air 或 Rewind 历史 JSON");
  const history = new Map<string, Visit>();
  for (const raw of rows) {
    const v = visit(raw);
    history.set(v.id, combine(history.get(v.id), v));
  }
  return [...history.values()];
}
