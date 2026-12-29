// [INPUT] X 公开资料页、用户名片、单条顶层推文和回复上下文
// [OUTPUT] 目标作者的资料、已确认的关注信号、回复范围、可核对的上文和样本
// [ROLE] 只读取当前文档。排除引用、转帖和推荐卡，缺失数据保留未知
import type { Facts } from "./account";
import type { Tweet } from "./model";
import { postTime, type Observation } from "./insights";

export const quoteFrame = 'div[role="link"],[data-slot="embedded-tweet-frame"],[data-testid="quoteTweet"]';
export const posts =
  'article[data-testid="tweet"],article:has([data-engagement-action]),[role="article"][data-href]';
export const userSelector =
  '[data-testid="UserName"],[data-slot="profile-name"],[data-testid="User-Name"][data-profile-name]';
const reserved = new Set(
  "i home explore search notifications messages compose settings login logout signup account privacy tos communities premium bookmarks lists topics jobs grok connect_people intent share about help download".split(
    " ",
  ),
);
export function profileOf(path: string) {
  const m = path.match(/^\/(\w{1,15})(?:\/(?:with_replies|media|highlights|articles))?\/?$/i);
  if (m && !reserved.has(m[1].toLowerCase())) return m[1].toLowerCase();
}
export function inspectable(path: string) {
  const status = path.match(/^\/(\w{1,15})\/status\/\d+\/?$/);
  return profileOf(status ? "/" + status[1] : path);
}
// 新版详情主帖的时间是永久链接，没有单独的 time 标识。
// 同时匹配当前路由和作者链接，排除引文里的同名链接。
export function postClock(post: HTMLElement) {
  const own = (selector: string) =>
    [...post.querySelectorAll<HTMLElement>(selector)].find((el) => !el.closest(quoteFrame));
  const regular = own('time,[id$="-time"]');
  if (regular) return regular;
  if (!post.matches("article")) return;
  const current = location.pathname.match(/^\/(\w{1,15})\/status\/(\d{1,22})\/?$/);
  if (!current || !own('a[href="/' + current[1] + '" i]')) return;
  return own('a[data-base-ui-tooltip-trigger][href="/' + current[1] + "/status/" + current[2] + '" i]');
}
export function handleOf(raw?: string | null) {
  return raw
    ?.trim()
    .match(/^@?(\w{1,15})$/)?.[1]
    .toLowerCase();
}
export function countOf(text?: string | null) {
  const match = text?.replace(/[,，\u00a0\u202f]/g, "").match(/(\d+(?:\.\d+)?)\s*([kmb万亿萬億千])?(?!\d)/i);
  if (!match) return;
  const unit: Record<string, number> = {
    k: 1e3,
    m: 1e6,
    b: 1e9,
    千: 1e3,
    万: 1e4,
    萬: 1e4,
    亿: 1e8,
    億: 1e8,
  };
  const n = Math.round(Number(match[1]) * (unit[match[2]?.toLowerCase()] || 1));
  return Number.isSafeInteger(n) && n <= 1e10 ? n : undefined;
}
export function joinedAt(value?: string | null) {
  if (!value) return;
  const date = value.match(/(20\d\d)[年/.-]\s*(\d{1,2})(?:[月/.-]\s*(\d{1,2}))?/);
  const english = value.match(/\b([a-z]{3,9})\s+(20\d\d)\b/i);
  let ts = NaN;
  if (date && +date[2] >= 1 && +date[2] <= 12) ts = Date.UTC(+date[1], +date[2] - 1, +(date[3] || 1));
  else if (english) ts = Date.parse(english[1] + " 1, " + english[2] + " UTC");
  if (ts >= Date.UTC(2006, 2) && ts <= Date.now()) return ts;
}
function outsideQuote(el: Element, root: Element) {
  const frame = el.closest(quoteFrame);
  return !frame || !root.contains(frame);
}
// X 会原位替换按钮名称。只认完整的已关注动作和用户名，不从点击、粉丝徽章或正文猜关系。
export function confirmedFollows() {
  const authors = new Set<string>();
  for (const b of document.querySelectorAll('button[aria-label*="@"],[role="button"][aria-label*="@"]')) {
    if (b.closest('aside,[hidden],[aria-hidden="true"],[role=dialog],' + quoteFrame)) continue;
    const name = b
      .getAttribute("aria-label")
      ?.trim()
      .match(
        /^(?:取消关注|正在关注|已关注|取消關注|正在關注|已關注|Unfollow|Following)\s*@([a-z0-9_]{1,15})$/i,
      )?.[1];
    if (name) authors.add(name.toLowerCase());
  }
  return authors;
}
export function isFollowing(root: Element, handle: string) {
  if (root.getAttribute("data-following") === "true") return true;
  return [
    ...root.querySelectorAll(
      '[data-following=true],[data-testid$="-unfollow"],button[aria-label="已关注"],button[aria-label="正在关注"],button[aria-label="Following"],[aria-label*="Unfollow @" i],[aria-label*="取消关注 @"],[aria-label*="正在关注 @"],[aria-label*="已关注 @"],[aria-label*="Following @" i]',
    ),
  ].some((el) => {
    if (!outsideQuote(el, root)) return false;
    const owner = el
      .getAttribute("aria-label")
      ?.match(/@(\w{1,15})/)?.[1]
      ?.toLowerCase();
    return !owner || owner === handle;
  });
}
function publicFacts(root: HTMLElement, handle: string, profile = false): Facts {
  const find = (selector: string) =>
    [...root.querySelectorAll<HTMLElement>(selector)].find((el) => {
      if (!outsideQuote(el, root)) return false;
      return !profile || !el.closest(posts + ',aside,[data-testid="UserCell"],[data-testid="HoverCard"]');
    });
  const data = root.dataset;
  const audience = (kind: "followers" | "following") => {
    const metric = find(
      'a[href="/' +
        handle +
        "/" +
        kind +
        '" i]' +
        (kind === "followers" ? ',a[href="/' + handle + '/verified_followers" i]' : ""),
    );
    return countOf(
      (kind === "following" ? data.followingCount : data.followers) ??
        metric?.querySelector("[title]")?.getAttribute("title") ??
        metric?.textContent,
    );
  };
  const registered = find(
    '[data-testid="UserJoinDate"],[data-slot="join-date"],a[href="/' + handle + '/about" i]',
  );
  const title = find(
    profile
      ? userSelector + ",h1[dir=auto]"
      : '[data-testid="User-Name"],[id$="-author"],[data-testid="UserName"]',
  );
  const blue = (title?.matches("h1") ? title.parentElement : title)?.querySelector(
    '[data-testid="icon-verified"],[aria-label="Verified account"],[aria-label="已认证账号"],use[href^="#icon-verified"]',
  );
  const followed = profile
    ? !!find(
        '[data-testid$="-unfollow"],button[aria-label*="Unfollow @' +
          handle +
          '" i],button[aria-label*="取消关注 @' +
          handle +
          '" i]',
      )
    : isFollowing(root, handle);
  const facts: Facts = { handle };
  const bio =
    data.bio ??
    find('[data-testid="UserDescription"],[data-slot="user-bio"]')?.textContent ??
    (profile ? find(':scope > div > div[dir="auto"]')?.textContent : undefined);
  if (bio) facts.bio = bio.trim().slice(0, 500);
  const name = (title?.matches("h1") ? title : title?.querySelector("[dir=auto]"))?.textContent;
  if (name) facts.name = name.trim().slice(0, 160);
  const joined = joinedAt(data.joined ?? registered?.getAttribute("datetime") ?? registered?.textContent);
  if (joined !== undefined) facts.joined = joined;
  const followers = audience("followers"),
    following = audience("following");
  if (followers !== undefined) facts.followers = followers;
  if (following !== undefined) facts.following = following;
  if (followed) facts.followed = true;
  if (blue || data.verified === "true") facts.verified = true;
  else if (data.verified === "false") facts.verified = false;
  return facts;
}
export function tweetFacts(post: HTMLElement, t: Tweet) {
  return { ...publicFacts(post, t.handle.toLowerCase()), name: t.name };
}
export function selfHandle() {
  return handleOf(
    document
      .querySelector(
        'a[data-testid="AppTabBar_Profile_Link"],header nav a[aria-label="Profile"],nav [aria-label="个人资料"]',
      )
      ?.getAttribute("href")
      ?.split("/")[1],
  );
}
export function readProfile(path: string) {
  const user = profileOf(path);
  if (!user) return;
  const main =
    document.querySelector<HTMLElement>('[data-testid="primaryColumn"]') ??
    document.querySelector<HTMLElement>("main");
  if (!main) return;
  const modern = [...main.querySelectorAll<HTMLElement>("h1[dir=auto]")].find(
    (x) => !x.closest(posts + ",aside"),
  );
  if (modern) {
    const counts = main.querySelector<HTMLAnchorElement>(
      'a[href="/' +
        user +
        '/following" i],a[href="/' +
        user +
        '/verified_followers" i],a[href="/' +
        user +
        '/followers" i]',
    );
    const candidate = counts?.parentElement?.parentElement?.parentElement;
    const root = candidate?.contains(modern)
      ? candidate
      : modern.closest<HTMLElement>('[data-slot="profile-header"]');
    if (
      root &&
      [...root.querySelectorAll("span[dir=ltr]")].some(
        (e) => e.textContent?.trim().toLowerCase() === "@" + user,
      )
    ) {
      const facts = publicFacts(root, user, true);
      const follow = root.parentElement?.querySelector('button[aria-label$="@' + user + '" i]');
      if (
        follow &&
        /正在关注|已关注|取消关注|Following|Unfollow/i.test(
          follow.getAttribute("aria-label") + " " + follow.textContent,
        )
      )
        facts.followed = true;
      return { header: modern.parentElement ?? modern, facts };
    }
  }
  const heading = [
    ...main.querySelectorAll<HTMLElement>(
      userSelector + ', [data-profile-handle], [data-slot="profile-header"]',
    ),
  ].find((x) => !x.closest(posts + ',aside,[data-testid="UserCell"]'));
  if (!heading) return;
  const owner =
    handleOf(heading.dataset.profileHandle) ?? heading.textContent?.match(/@(\w{1,15})\b/)?.[1].toLowerCase();
  if (owner && owner !== user) return;
  const root = heading.closest<HTMLElement>('[data-profile-handle],[data-slot="profile-header"]') ?? main;
  return { header: heading, facts: publicFacts(root, user, true) };
}
export function userCards() {
  const cards: Facts[] = [];
  for (const card of document.querySelectorAll<HTMLElement>(
    '[data-testid="HoverCard"],[data-testid="UserCell"],[data-slot="user-hover-card"]',
  )) {
    if (card.closest(quoteFrame)) continue;
    const href = card.querySelector('a[href^="/"]')?.getAttribute("href");
    const user = (href && profileOf(href)) || handleOf(card.dataset.handle);
    if (user) cards.push(publicFacts(card, user));
  }
  return cards;
}

export type ContextPost = {
  post: HTMLElement;
  t: Tweet;
  reply?: boolean;
  replyDelayMs?: number;
  parentId?: string;
  parentText?: string;
};
const replyMarker = '[data-testid="replyingTo"],[id$="-replyingTo"],[data-slot="replying-to"]';
function replyLabel(post: HTMLElement) {
  return [...post.querySelectorAll(replyMarker)].find((el) => outsideQuote(el, post));
}
// 新版详情页把回复和后续推荐放在同一列表。串标识只说明是回复，不能用它推断父帖和耗时。
export function isReply({ post, t, reply }: ContextPost, detail: boolean) {
  if (/reposted|retweeted|转帖了|转发了|已转帖|已转发/i.test(t.context) || post.dataset.isReply === "false")
    return false;
  if (post.dataset.isReply === "true" || post.dataset.replyTo || post.dataset.parentId || replyLabel(post))
    return true;
  const key = post.closest<HTMLElement>("li[data-key]")?.dataset.key;
  if (detail && key) return key.startsWith("conversationthread-");
  // 旧版详情页的直接回复没有单独的标记。首页和搜索则只认明确的回复关系。
  return detail || !!reply;
}
// 原帖离开可视区后 X 可能移除节点。只沿用当前地址下已核对的正文。
export function threadContext() {
  let root: Tweet | undefined;
  return (rows: ContextPost[], rootId?: string) => {
    const byId = new Map(rows.map(({ t }) => [t.id, t]));
    root = rootId ? (byId.get(rootId) ?? (root?.id === rootId ? root : undefined)) : undefined;
    if (root) byId.set(root.id, root);
    for (const row of rows) {
      const { t, post } = row;
      if (t.id === rootId) continue;
      const direct = post.closest<HTMLElement>("li[data-key]")?.dataset.key === "conversationthread-" + t.id;
      const explicit = post.dataset.parentId;
      const target = replyTarget(post);
      const parentId =
        explicit ||
        (direct ? rootId : row.parentId) ||
        (root && (target === root.handle.toLowerCase() || post.dataset.isReply === "true")
          ? rootId
          : undefined);
      const parent = parentId && byId.get(parentId);
      if (
        !parent ||
        parent.id === t.id ||
        (target && parent.handle.toLowerCase() !== target) ||
        t.handle.toLowerCase() === parent.handle.toLowerCase()
      )
        continue;
      row.parentText = parent.text;
    }
  };
}

function replyTarget(post: HTMLElement) {
  const label = replyLabel(post);
  return (
    handleOf(post.dataset.replyTo) ||
    handleOf(label?.querySelector("a")?.getAttribute("href")?.slice(1)) ||
    handleOf(label?.textContent?.match(/@(\w{1,15})\b/)?.[1])
  );
}
export function replySample(
  { post, t }: ContextPost,
  previous?: ContextPost,
  root?: Tweet,
): Observation | undefined {
  if (!t.text.trim() || /reposted|retweeted|转帖了|转发了|已转帖|已转发/i.test(t.context)) return;
  const createdAt = postTime(t.id, t.postedAt);
  if (!createdAt) return;
  let target = replyTarget(post);
  if (!target && root && post.matches('[data-is-reply="true"]')) target = root.handle.toLowerCase();
  let parent = /^\d{1,22}$/.test(post.dataset.parentId || "") ? post.dataset.parentId : undefined;
  const cell = post.closest(
    '[data-testid="cellInnerDiv"],[data-slot="conversation"],[data-conversation-id],ul[data-virtualized] > li[data-index],ul > li[data-index][data-key]',
  );
  // 旧版沿用 FeedSieve 的相邻配对。新版初始 HTML 尚无虚拟列表标记，两种结构均要求同一会话项。
  const legacy =
    !!previous &&
    cell?.matches('[data-testid="cellInnerDiv"]') &&
    cell.previousElementSibling?.contains(previous.post) &&
    location.pathname.toLowerCase() === "/" + t.handle.toLowerCase() + "/with_replies" &&
    previous.post.matches("article") &&
    post.matches("article");
  const adjacent = previous && (cell?.contains(previous.post) || legacy) ? previous.t : undefined;
  // 详情页底部常混有推荐帖，没有明确回复关系时不能推断其目标或延迟。
  const source = [adjacent, target || parent ? root : undefined].find(
    (x) =>
      x && x.id !== t.id && (!parent || parent === x.id) && (!target || target === x.handle.toLowerCase()),
  );
  if (source) {
    target = source.handle.toLowerCase();
    parent = source.id;
  }
  if (!target || target === t.handle.toLowerCase()) return;
  const at = parent ? postTime(parent, source?.postedAt) : undefined;
  if (at !== undefined && at > createdAt) return;
  return {
    id: t.id,
    parent,
    text: t.text.slice(0, 360),
    targetAuthor: target,
    createdAt,
    isReply: true,
    ...(at === undefined ? {} : { replyDelayMs: createdAt - at }),
  };
}
