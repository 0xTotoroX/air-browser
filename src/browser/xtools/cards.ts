// [INPUT] 已校验的 Air 回看记录和 X 图片地址
// [OUTPUT] 头像、转帖、相对时间、引用、媒体网格和浏览时段
// [ROLE] 复用 yetone/rewind-for-x 0.2.1 的 card、avatar、posted 和 sessionLabel
// Copyright (c) 2026 yetone · MIT · LICENSES/Rewind-for-X-MIT.txt
import { asset, target, type Visit } from "./model";
import { postTime } from "./insights";
import { el } from "../../utils";

const ICON_REPOST =
  "M4.5 3.88 8.93 8.02 7.57 9.48 5.5 7.55V16c0 1.1.9 2 2 2H13v2H7.5c-2.21 0-4-1.79-4-4V7.55L1.43 9.48.07 8.02 4.5 3.88ZM16.5 6H11V4h5.5c2.21 0 4 1.79 4 4v8.45l2.07-1.93 1.36 1.46-4.43 4.14-4.43-4.14 1.36-1.46 2.07 1.93V8c0-1.1-.9-2-2-2Z";
const ICON_PLAY = "M8 5.14v13.72L19 12 8 5.14Z";
const isVideo = (src: string) => /video_thumb|video_poster/i.test(src);
function svg(d: string) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    p = document.createElementNS(node.namespaceURI, "path");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("aria-hidden", "true");
  p.setAttribute("d", d);
  node.append(p);
  return node;
}
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  { class: className, text, ...attrs }: Record<string, string>,
  ...kids: (Node | string | null)[]
) {
  return el(tag, { className, text, attrs }, kids);
}
// X picks a photo's size by screen, and an image not yet loaded says
// "large"; keep one size, enough for the drawer, so a photo is one entry.
function sized(src: string) {
  try {
    const u = new URL(src);
    if (u.hostname === "pbs.twimg.com" && u.pathname.startsWith("/media/") && u.searchParams.has("name")) {
      u.searchParams.set("name", "small");
      return u.href;
    }
  } catch {}
  return src;
}
function preview(src: string) {
  const photo = h("img", {
    loading: "lazy",
    alt: isVideo(src) ? "视频封面" : "推文配图",
    referrerpolicy: "no-referrer",
    decoding: "async",
    src,
  });
  photo.onerror = () =>
    photo.parentElement?.replaceChildren(h("span", { class: "broken", text: "在 X 查看" }));
  return photo;
}
function quoteParts(it: Visit) {
  if (!it.quote) return null;
  // 旧版曾把作者和引文用间隔号合并，无法确认时保留原文。
  const i = it.quote.indexOf(" · ");
  const name =
    it.quoteName ?? (i > 0 && i <= 48 && !it.quote.slice(0, i).includes("\n") ? it.quote.slice(0, i) : "");
  return {
    name,
    text:
      name === it.quote
        ? ""
        : name && it.quote.startsWith(name + " · ")
          ? it.quote.slice(name.length + 3)
          : it.quote,
  };
}
const lang = "zh-CN";
const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto", style: "narrow" });
const clock = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
const yearFmt = new Intl.DateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" });
// When the post was written, the way X shows it: relative for a day, then a date.
function posted(ts: number) {
  const s = Math.round((ts - Date.now()) / 1000);
  if (s > -60) return rtf.format(0, "second");
  if (s > -3600) return rtf.format(Math.round(s / 60), "minute");
  if (s > -86400) return rtf.format(Math.round(s / 3600), "hour");
  return (new Date(ts).getFullYear() === new Date().getFullYear() ? dayFmt : yearFmt).format(ts);
}
export function sessionLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day = d >= today ? "今天" : d >= yesterday ? "昨天" : dayFmt.format(d);
  return `${day} ${clock.format(d)}`;
}

function avatar(it: Visit) {
  const fallback = () =>
    h("div", { class: "avatar", text: [...(it.name || it.handle)][0]?.toUpperCase() || "" });
  if (asset(it.avatar)) {
    const img = h("img", {
      class: "avatar",
      loading: "lazy",
      alt: "",
      referrerpolicy: "no-referrer",
      src: it.avatar,
    });
    img.onerror = () => img.replaceWith(fallback());
    return img;
  }
  return fallback();
}

export function card(it: Visit) {
  const sources = [...new Set(it.media.map(asset).filter(Boolean).map(sized))].slice(0, 4);
  const quote = quoteParts(it);
  const media = sources.length
    ? h(
        "div",
        { class: `media n${sources.length}` },
        ...sources.map((src) =>
          h(
            "div",
            { class: "cell" },
            preview(src),
            isVideo(src) || (it.video && sources.length === 1)
              ? h("div", { class: "play", title: "在 X 播放视频" }, svg(ICON_PLAY))
              : null,
          ),
        ),
      )
    : it.video || it.image
      ? h("div", { class: "media missing", text: "预览不可用，在 X 查看原帖" })
      : null;
  const when = Date.parse(it.postedAt) || postTime(it.id) || it.last;
  return h(
    "a",
    { class: "card", href: target(it), target: "_blank", rel: "noopener noreferrer" },
    avatar(it),
    h(
      "div",
      { class: "body" },
      it.context ? h("div", { class: "ctx" }, svg(ICON_REPOST), it.context) : null,
      h(
        "div",
        { class: "meta" },
        h("span", { class: "name", text: it.name }),
        h("span", { class: "handle", text: `@${it.handle}` }),
        h("span", { class: "ago", text: `· ${posted(Number.isNaN(when) ? it.last : when)}` }),
      ),
      it.text ? h("div", { class: "text", text: it.text }) : null,
      quote
        ? h(
            "div",
            { class: "quote" },
            quote.name ? h("b", { text: quote.name }) : null,
            h("span", { text: quote.text }),
          )
        : null,
      media,
    ),
  );
}
