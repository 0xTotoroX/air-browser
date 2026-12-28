// [INPUT] 由 Air 核对过作者、会话边界与时间的公开回复
// [OUTPUT] 跨多轮滚动去重、限制同一作者样本数、判断样本是否够用
// [ROLE] 复用 FeedSieve 0.24.0 的 ReplyCollector、短链清洗和时间换算，去掉接口与云端字段
// Copyright (c) 2026 FeedSieve contributors · MIT · LICENSES/FeedSieve-MIT.txt
import type { PassiveAiSample } from "./radar";
export type Observation = PassiveAiSample & { id: string; targetAuthor: string; parent?: string };
export const MAX_REPLIES = 10;
export const MIN_REPLIES = 6;
/** 至少回给这么多个不同的人：都回同一个人时看不出「换个话题照样套模板」 */
export const MIN_AUTHORS = 4;
/** 同一个原帖作者最多取几条 */
export const MAX_PER_AUTHOR = 2;
const TWITTER_EPOCH = 1288834974657n;
const MAX_TEXT = 200;
const TCO = /https:\/\/t\.co\/\S+/g;
const cut = (value: string, max: number) =>
  Array.from(value.replace(TCO, "").trim()).slice(0, max).join("").trim();

/** snowflake 帖子 ID → 发帖时间（毫秒）；不是合法 ID 返回 null。 */
export function snowflakeMs(id: string): number | null {
  if (!/^\d{1,20}$/.test(id)) return null;
  const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH);
  return ms > Number(TWITTER_EPOCH) ? ms : null;
}
export class ReplyCollector {
  private replies = new Map<string, Observation>();
  private parents = new Set<string>();
  private perAuthor = new Map<string, number>();
  limit = MAX_REPLIES * 2;
  constructor(readonly handle: string = "") {}

  get size(): number {
    return this.replies.size;
  }

  get full(): boolean {
    return this.replies.size >= this.limit;
  }

  /** 证据够判：条数够、回给的人也够分散 */
  get enough(): boolean {
    return this.replies.size >= MIN_REPLIES && this.authorCount() >= MIN_AUTHORS;
  }

  authorCount() {
    return this.perAuthor.size;
  }
  // 页面适配器已从同一会话取出原帖和回复，排除作者自答及跨卡片的相邻帖子。
  observe(tweets: readonly Observation[]): number {
    const owner = this.handle.toLowerCase();
    let added = 0;
    for (const tweet of tweets) {
      if (this.full) break;
      if (
        !tweet.id ||
        !tweet.targetAuthor ||
        !Number.isFinite(tweet.createdAt) ||
        tweet.parent === tweet.id ||
        this.replies.has(tweet.id)
      )
        continue;
      const text = cut(tweet.text, MAX_TEXT);
      const parentKey = tweet.parent;
      const author = tweet.targetAuthor.toLowerCase();
      if (!text || author === owner) continue;
      if (parentKey && this.parents.has(parentKey)) continue;
      if ((this.perAuthor.get(author) ?? 0) >= MAX_PER_AUTHOR) continue;
      if (parentKey) this.parents.add(parentKey);
      this.perAuthor.set(author, (this.perAuthor.get(author) ?? 0) + 1);

      this.replies.set(tweet.id, { ...tweet, text, targetAuthor: author });
      added++;
    }
    return added;
  }
  passiveSamples() {
    return [...this.replies.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
}
