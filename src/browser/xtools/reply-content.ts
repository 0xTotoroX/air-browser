// [INPUT] 当前回复、可确认的上文、当前页面内不同作者的回复
// [OUTPUT] 单条套话、空洞附和、复述原文或跨账号模板的可解释线索
// [ROLE] 只在加强模式使用本地文本。页面切换释放模板，不给账号加分，不发起请求
import { cleanBodyText, disclosureEvidence, jaccard, templateEvidence, textShingles } from "./radar";

export const replyReasons = ["疑似 AI 套话", "空洞附和", "复述原文", "跨账号模板"] as const;
export type ReplyFinding = { reason: (typeof replyReasons)[number]; basis: string };

// 先保留能推进对话的内容。即使和原帖很像，改正数字、提出反例、引用资料也有阅读价值。
function contributes(raw: string) {
  return /[?？]|https?:\/\/|www\.|^\s*["“「『>]|(?:请问|求教|(?:^|[，,。])能否|有没有|为什么|怎么做|具体来说|比如|例如|举个例子|补充|更正|纠正|反例|不同意|不认同|不赞同|但[是我这里]|然而|反过来|实测|亲测|踩坑|遇到|报错|复现|实际上|建议|提示词|这类回复|这句话)|我(?:自己|昨|刚|今天|上周|之前|用|的(?!心声)|也|这边|试|在|发现|测|买|做|经历)|\b(?:but|however|except|unless|instead|disagree|actually|example|tested|measured|tried|in my experience|i (?:use|found|saw|built|had|got|am|have)|i['’](?:m|ve|d)|what if|how do|why does)\b/iu.test(
    raw,
  );
}

// 只有整条回复都由评价、附和或空泛的收尾组成时才命中，保留单独一句致谢或赞同。
const evaluations = [
  /^(?:确实|的确|真[的是]?|太对了|深有同感|确实如此|一针见血|很有道理|干货满满|学到了|受益匪浅|引人深思)$/,
  /^(?:完全|非常|十分|很|强烈|深表|真心)?(?:同意|赞同|认同|赞成|支持)(?:你|您|作者|博主)?的?(?:说法|观点|看法|分析)?$/,
  /^(?:说得太?(?:好|对|有道理|到位|透彻)了?|感谢(?:你|您|博主|作者)?的?(?:分享|分析|总结|解读)|(?:真是|确实)?说出了?(?:我|大家|很多人|我们|不少人)的心声)$/,
  /^(?:这个|这种|这篇|这条|这份|你的|您的|博主的)?(?:角度|视角|观点|思路|分析|分享|解读|总结|文章|见解|洞察)(?:确实|真的|说得|讲得|分析得)?(?:很|太|非常|特别|十分|相当|真|挺)?(?:有意思|有道理|有深度|有价值|有启发性?|深刻|独到|新颖|到位|透彻|精彩|重要|棒|精准|犀利|受用|中肯|赞)了?$/,
  /^(?:的确|确实|真的|非常|很|太|真)?值得(?:大家|我们)?(?:每个人|每一个人|所有人)?都?去?(?:好好|认真|深入|反复|仔细)?(?:思考|深思|学习|收藏|关注|反思|探讨|借鉴)(?:一下|一番)?$/,
  /^(?:真的|确实)?让(?:我|人|大家)(?:受益匪浅|深受启发|深思|醍醐灌顶)$/,
  /^(?:well said|great (?:point|post|perspective|take|insight|breakdown|analysis)|absolutely|so true|spot on|(?:totally |completely )?agree|this (?:really )?(?:resonates(?: with me)?|is so true))$/i,
  /^(?:thanks? (?:you )?for sharing(?: (?:this|your) (?:insights?|perspective))?|(?:definitely |really )?(?:something we (?:should|can) all (?:think about|reflect on|learn from)|worth (?:thinking about|reflecting on|considering)))$/i,
];
function generic(body: string, parent?: string): ReplyFinding | undefined {
  const clauses = body
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .split(/[,，。!.！、;；:\n]+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  if (clauses.length < 2) return;
  if (parent) {
    // 提到了原帖中的话题，但去掉话题后只有赞许。新主题或补充的内容不能被抹掉。
    const topic = clauses[0].match(/^(.{2,20}?)(?:这一点|这部分|这个方面|这个话题)(.{2,15})$/u);
    if (topic && parent.includes(topic[1])) clauses[0] = "这个观点" + topic[2];
  }
  if (clauses.length <= 5 && clauses.every((s) => evaluations.some((pattern) => pattern.test(s))))
    return { reason: "空洞附和", basis: "整条回复只表达赞同或评价，没有补充具体内容" };
  const [lead, ...rest] = clauses;
  const tagline = rest.join("");
  if (
    /^(?:说到底|归根结底|说白了|看完(?:了)?(?:只有|就)?(?:一个|一种)(?:感受|想法|感觉)|总结一句话|一句话总结|其实很简单)$/u.test(
      lead,
    ) &&
    /^(?:真正(?:拉开差距|决定上限|重要|起作用)的(?:从来)?(?:都)?不是(?:工具|技术|AI|资源|平台)(?:本身)?而是(?:使用|驾驭|掌握|善用|会用)?(?:工具|技术|它|AI|资源|平台)?的?人(?:本身)?|未来已来只是(?:还没(?:有)?均匀分布|分布(?:得|的)?(?:还)?不均匀))$/iu.test(
      tagline,
    )
  )
    return { reason: "疑似 AI 套话", basis: "用固定开场引出可以套在不同话题下的结论" };
}

// 将同义动作和单位对齐，再核对每个实词、数字和角色顺序。不能只看主题词的重合率。
const synonyms: [RegExp, string][] = [
  [/这(?:次|个|一轮|一版|次的)?更新|新版本|新版|本次更新|此次更新|最新版本/g, "更新"],
  [/启动耗时|启动用时|启动速度/g, "启动时间"],
  [/(?:离线|本地离线)检索/g, "离线搜索"],
  [/售价|定价|价格为|价格是/g, "售价"],
  [/开卖|开售|发售/g, "开售"],
  [/((?:上|下|本)?周[一二三四五六日天])起/g, "$1开始"],
  [/星期([一二三四五六日天])/g, "周$1"],
  [/降低|下降|缩短|减少|减小|降至|降到|下调/g, "降低"],
  [/提高|提升|上升|增长|延长|增加到|升至|上调/g, "提升"],
  [/新增|加入|添加|引入|支持|提供/g, "新增"],
  [/上线|推出|发布|面世|上架/g, "发布"],
  [/将于|将在|将会/g, "将"],
  [/\b(?:release|version|update)s?\b/g, "update"],
  [/\b(?:launch|startup|boot)\b/g, "startup"],
  [/\b(?:reduce|reduces|reduced|cuts?|decreases?|lowered|lowers?|shortens?)\b/g, "reduce"],
  [/\b(?:adds?|added|introduces?|introduced|supports?)\b/g, "add"],
  [/\b(?:increases?|raises?|boosts?|improves?)\b/g, "increase"],
  [/(\d)\s*(?:seconds?|secs?|s)\b/g, "$1秒"],
];
const filler =
  /^(?:在|的|地|得|了|从|到|有|和|也|与|把|还|将|就|都|这|可|并|并且|同时|及|是|功能|已经|了吧|the|a|an|this|that|and|with|of|has|new|to|from|is|in|now|also|just)$/i;
let words: Intl.Segmenter | undefined;
function concepts(text: string) {
  let body = text
    .toLowerCase()
    .replace(
      /^(?:换句话说|简单来说|也就是说|也就是|所以|意思是|说白了|总结一下|in other words|so basically|basically)[,，\s]*/iu,
      "",
    );
  for (const [pattern, term] of synonyms) body = body.replace(pattern, term);
  const terms: string[] = [];
  words ??= new Intl.Segmenter("zh", { granularity: "word" });
  for (const part of words.segment(body))
    if (part.isWordLike && !filler.test(part.segment)) terms.push(part.segment);
  return terms;
}

const negation =
  /(?:不(?!错|少|过|断|仅)|没|未(?!来)|禁止|取消|无法|拒绝)|\b(?:no|not|never|without|cannot)\b|n['’]t\b/iu;
const fixedOrder = (xs: string[]) => xs.filter((x) => !/^周[一二三四五六日天]$/.test(x));
function sourceTerms(text: string) {
  const source = concepts(text);
  const left = fixedOrder(source);
  const pairs = new Set(left.slice(1).map((t, i) => left[i] + " " + t));
  return { source, pairs, known: new Set(source) };
}
type Parent = { text: string; terms?: ReturnType<typeof sourceTerms> };
// 一屏内几十条回复常常指向同一原帖。仅在比较时分词，复用本轮相同的上文。
export function prepareParent(raw: string): Parent {
  return { text: cleanBodyText(raw.slice(0, 1800)) };
}
function restates(reply: string, context: Parent) {
  const parent = context.text;
  if (parent.length < 10 || reply.length > parent.length * 1.6 + 12 || /[?？]/.test(parent)) return false;
  if (negation.test(reply) || negation.test(parent) || reply.includes("被") !== parent.includes("被"))
    return false;
  const numbers = (s: string) => s.match(/\d+(?:\.\d+)?%?/g)?.join("|") ?? "";
  if (numbers(reply) !== numbers(parent)) return false;
  const { source, known, pairs } = (context.terms ??= sourceTerms(parent));
  const candidate = concepts(reply);
  // 时间状语可以移到句首，施事和受事互换时则应保留回复。
  const action = /^(?:收购|起诉|击败|战胜|取代|超过|超越|投资|买下|acquired?|sued|beat|replaced?)$/;
  const verb = candidate.findIndex((s) => action.test(s));
  if (verb >= 0 && candidate.slice(0, verb).some((s) => source.indexOf(s) > source.indexOf(candidate[verb])))
    return false;
  if (new Set(candidate).size < 4 || candidate.join("").length < 10) return false;
  if (candidate.some((t) => !known.has(t))) return false;
  // 分句可以调序，仍要求大部分相邻概念保留原顺序。
  const right = fixedOrder(candidate);
  let ordered = 0;
  for (let i = 1; i < right.length; i++) if (pairs.has(right[i - 1] + " " + right[i])) ordered++;
  return right.length >= 3 && ordered >= Math.ceil((right.length - 1) * 0.65);
}

export function replyFinding(
  raw: string,
  parentText?: string | Parent,
  delay?: number,
): ReplyFinding | undefined {
  if (!raw || raw.length > 900) return;
  const body = cleanBodyText(raw);
  const disclosure = disclosureEvidence(body);
  if (disclosure) return { reason: "疑似 AI 套话", basis: disclosure };
  if (body.length < 10 || body.length > 520 || contributes(raw)) return;
  const parent = typeof parentText === "string" ? prepareParent(parentText) : parentText;
  const empty = generic(body, parent?.text);
  if (empty) return empty;
  if (parent && restates(body, parent))
    return { reason: "复述原文", basis: "和上文的关键信息相同，没有发现新的事实或问题" };
  const basis = templateEvidence(body, delay);
  if (basis) return { reason: "疑似 AI 套话", basis };
}

type Candidate = { id: string; handle: string; text: string };
type Signature = { author: string; body: string; negative: boolean; grams: Set<string>; peers: Set<string> };
function sameTemplate(a: Signature, b: Signature) {
  if (a.author === b.author || a.negative !== b.negative) return false;
  const n = a.body.length,
    m = b.body.length,
    max = Math.max(m, n),
    min = Math.min(m, n);
  if (min < max * 0.65) return false;
  if (a.body === b.body) return true;
  let start = 0,
    end = 0;
  while (start < min && a.body[start] === b.body[start]) start++;
  while (end < min - start && a.body[n - end - 1] === b.body[m - end - 1]) end++;
  // 不同的主题填进相同的长开头和结尾；或多处填空，但其余文案仍有大段重合。
  if (start >= 6 && end >= 6 && start + end >= Math.max(18, max * 0.62)) return true;
  if (Math.min(a.grams.size, b.grams.size) < 14) return false;
  const overlap = jaccard(a.grams, b.grams);
  if (overlap >= 0.52) return true;
  // 开头和结尾都换过词时，要求中间的连续骨架足够长。
  if (overlap < 0.32) return false;
  const width = Math.max(15, Math.ceil(max * 0.52));
  for (let i = 0; i <= n - width; i++) if (b.body.includes(a.body.slice(i, i + width))) return true;
  return false;
}

// 只比较当前路由最近出现的回复。每条新文案只与前面的签名比一次，命中后两边都能给出提示。
export class ReplyTemplates {
  private recent = new Map<string, Signature>();
  add({ id, handle, text }: Candidate) {
    const author = handle.toLowerCase();
    if (text.length > 520 || text.length < 19 || contributes(text) || /\d/.test(text)) return this.forget(id);
    const clean = cleanBodyText(text);
    const body = clean.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
    if (body.length < 18 || (!/\p{Script=Han}/u.test(body) && clean.split(/\s+/).length < 9))
      return this.forget(id);
    const old = this.recent.get(id);
    if (old?.author === author && old.body === body) return;
    this.forget(id);
    const item: Signature = {
      author,
      body,
      negative: negation.test(clean),
      grams: textShingles(clean),
      peers: new Set(),
    };
    if (item.grams.size < 8) return;
    if (this.recent.size >= 160) this.forget(this.recent.keys().next().value!);
    for (const [key, row] of this.recent)
      if (sameTemplate(item, row)) {
        item.peers.add(key);
        row.peers.add(id);
      }
    this.recent.set(id, item);
  }
  matches(id: string) {
    return !!this.recent.get(id)?.peers.size;
  }
  forget(id: string) {
    const item = this.recent.get(id);
    if (!item) return;
    for (const key of item.peers) this.recent.get(key)?.peers.delete(id);
    this.recent.delete(id);
  }
  prune(protectedUser: (author: string) => unknown) {
    for (const [key, item] of this.recent) if (protectedUser(item.author)) this.forget(key);
  }
  clear() {
    this.recent.clear();
  }
}
