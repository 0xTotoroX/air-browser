// [INPUT] 公开回复的时间、正文、可核实的延迟与回复对象
// [OUTPUT] 账号行为评分与置信度，以及回复内容匹配用的句式、词组和文本清洗
// [ROLE] 适配 FeedSieve v0.24.0 的纯计算模块，不联网，来源与 MIT 许可见 THIRD_PARTY_NOTICES.md
// Copyright (c) 2026 FeedSieve contributors

/** 除 ZWJ（U+200D）外的 Unicode 格式控制符与常见不可见占位符。 */
const INVISIBLE_NON_ZWJ_RE =
  /(?!\u200D)\p{Cf}|\u034F|\u115F|\u1160|\u17B4|\u17B5|[\u180E\u2800\u3164\uFFA0]/gu;

/**
 * 孤立的 ZWJ（U+200D）：只有在两侧连接 emoji/pictographic 时才保留（维持 👨‍👩‍👧 等组合 emoji），
 * 夹在普通字母/汉字之间时视为零宽拆字干扰并剥离。
 */
const STRAY_ZWJ_RE =
  /(?<![\p{Extended_Pictographic}\uFE0E\uFE0F])\u200D|\u200D(?!\p{Extended_Pictographic})/gu;

/** 非换行水平空白统一折叠为 ASCII 半角空格。 */
const HORIZONTAL_SPACE_RE = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;
/** 剥离零宽字符与不可见格式占位符，保留合法 emoji ZWJ 序列。 */
function stripZeroWidth(text: string): string {
  if (!text) return "";
  return text.replace(INVISIBLE_NON_ZWJ_RE, "").replace(STRAY_ZWJ_RE, "");
}

/**
 * 基础归一化：NFKC（全角/数学字体/兼容字符折叠）+ 剥离零宽与不可见字符 + 特殊水平空白归半角。
 * 保留原始大小写、标点与常规空格。
 */
function normalizeText(text: string): string {
  if (!text) return "";
  return stripZeroWidth(text.normalize("NFKC")).replace(HORIZONTAL_SPACE_RE, " ");
}
function normalizeHandle(handle: string): string {
  return normalizeText(handle).trim().replace(/^@+/, "").toLowerCase();
}

export interface PassiveAiSample {
  /** 发帖或回复的 Unix 毫秒时间戳。 */
  createdAt: number;
  /** 推文/回复正文。 */
  text: string;
  /** 是否为回复；缺省时若提供 replyDelayMs 或 targetAuthor 则按回复计。 */
  isReply?: boolean;
  /** 回复目标帖的耗时（毫秒，即 reply.createdAt - parent.createdAt）；未知时省略。 */
  replyDelayMs?: number;
  /** 被回复的目标作者 handle（不含或含 @ 均可）。 */
  targetAuthor?: string;
}

export interface PassiveAiRadarOptions {
  minSamples?: number;
  /** 实质性秒回判定阈值（毫秒，默认 45_000）。 */
  fastReplyMs?: number;
  /** 计算 24h 昼夜活跃熵的最低样本数（默认 8）。 */
  minSamplesForCircadian?: number;
  /** 判定为 suspect_ai 的分数门槛（默认 65）。 */
  suspectThreshold?: number;
  /** 判定为 likely_human 的分数上限（默认 28）。 */
  humanThreshold?: number;
}

export type PassiveAiVerdict = "likely_human" | "uncertain" | "suspect_ai";

export interface PassiveAiFeatures {
  sampleCount: number;
  replyDelaySampleCount: number;
  /** 实质性秒回比例（0..1；短口语秒回不计入；无延迟样本时为 null）。 */
  fastReplyRatio: number | null;
  /** 回复延迟中位数（毫秒；无延迟样本时为 null）。 */
  medianReplyDelayMs: number | null;
  /** 清洗后正文平均字符长度。 */
  meanLength: number;
  /** 正文长度变异系数 CV = std / mean（越低说明字数越像固定 prompt 模板）。 */
  lengthCv: number;
  /** 极短句 / 口语 / 纯表情反应占比（0..1；真人通常偏高，AI 回复机趋近 0）。 */
  shortCasualRatio: number;
  /** 24 小时活跃归一化香农熵（0..1；越接近 1 越全天候无休；样本或跨度不足为 null）。 */
  circadianEntropy: number | null;
  /** 覆盖的独立小时桶数量（0..24）。 */
  activeHourBuckets: number;
  /** 24 小时环形时钟上最长连续沉默（睡眠）时长（小时；无昼夜样本时为 null）。 */
  longestSleepGapHours: number | null;
  /** 跨帖起手式与句式 n-gram 重复度（0..1）。 */
  templateRepetition: number;
  /** 命中典型 AI 起手式 / 破折号转折 / 三段式机械结构的样本占比（0..1）。 */
  aiStructureRatio: number;
  /** 回复目标作者多样性（uniqueTargets / repliesWithTarget；无足够目标样本为 null）。 */
  targetDiversityRatio: number | null;
}

export interface PassiveAiRadarResult {
  verdict: PassiveAiVerdict;
  /** 0–100 综合 AI 嫌疑分（越高越像 AI 回复机，越低越像真人）。 */
  score: number;
  /** 0–1 判定置信度。 */
  confidence: number;
  /** 极简可解释判定依据。 */
  reasons: string[];
  /** 细粒度本地特征快照。 */
  features: PassiveAiFeatures;
}

const HOUR_MS = 60 * 60 * 1000;
const MAX_PAIRWISE_SAMPLES = 40;
const LN_24 = Math.log(24);

const LEADING_MENTIONS_RE = /^(?:@[A-Za-z0-9_]{1,15}\s+)+/;
const URL_RE = /https?:\/\/\S+|\bwww\.\S+/gi;
const PURE_EMOJI_OR_PUNCT_RE = /^[\p{Extended_Pictographic}\p{S}\p{P}\s\uFE0E\uFE0F\u200D]+$/u;
const CASUAL_INTERJECTION_RE =
  /^(?:ha(?:ha)+|he(?:he)+|lol+|lmao+|lmfao+|rofl|wtf|omg|fr|imo|tbh|real|true|same|nice|gg|rip|yes|no|yep|nope|wow|damn|bruh|based|facts|agreed|this|thanks|thx|ty|gm|gn|哈哈+|嘿嘿+|笑死|确实|牛逼|牛批|卧槽|我靠|离谱|真的吗|太真实了|懂了|好家伙|赞|顶|蹲|同感|同意|谢谢|感谢|666+|nb|yyds|绝了|麻了|笑不活了)[!！?？~～.\s\p{Extended_Pictographic}]*$/iu;

/** AI 高频英文起手式 */
const AI_OPENER_EN_RE =
  /^(?:great\s+(?:point|post|breakdown|insight|take|thread|analysis|perspective)|this\s+is\s+(?:a\s+great|such\s+a|so\s+true|spot\s+on)|totally\s+agree|couldn'?t\s+agree\s+more|love\s+this\s+(?:take|perspective|breakdown|insight)|spot\s+on|well\s+said|absolutely[!,.]|100%\s+this|interesting\s+(?:point|take|perspective)|such\s+an?\s+(?:important|underrated|insightful))\b/i;

/** AI 高频英文转折与总结腔 */
const AI_CLICHE_EN_RE =
  /\b(?:it'?s\s+not\s+(?:just\s+)?about\b.{2,60}\bit'?s\s+about\b|the\s+real\s+(?:unlock|shift|value|game[- ]changer|bottleneck)\s+is|at\s+the\s+end\s+of\s+the\s+day|game[- ]changer|underscores?\s+the\s+importance|serves?\s+as\s+a\s+reminder|in\s+today'?s\s+(?:fast[- ]paced|ever[- ]evolving)|delve\s+into|tapestry\s+of|testament\s+to|navigating\s+the\s+(?:complexities|landscape))\b/i;

/** AI 高频中文复读起手式 */
const AI_OPENER_ZH_RE =
  /^(?:说得太好了|非常赞同|完全同意|很有道理|深有同感|写得太透彻了|一针见血|太有启发了|干货满满|感谢分享|确实如此|非常认同|很棒的(?:分享|观点|总结|拆解)|这(?:个观点|段话|篇分析)(?:太|非常|很)(?:到位|透彻|深刻|精准))[！!，,。.\s]/;

/** AI 高频中文递进与总结腔 */
const AI_CLICHE_ZH_RE =
  /(?:不仅仅?是.{1,28}更是|归根结底|总而言之|换句话说|值得注意的是|不可否认的是|核心在于|本质上来说|真正(?:决定|拉开差距)的(?:不是|在于)|从长远来看|某种程度上来说)/;

/** 机械破折号转折（中英文 LLM 高频特征） */
const MECHANICAL_DASH_RE = /(?:—|——|\s--\s)/;
/** 短回复里的机械三段式/编号列表 */
const TRIADIC_STRUCTURE_RE =
  /(?:(?:^|\s)1[.、)]\s*.+(?:\s+)2[.、)]\s*.+(?:\s+)3[.、)]|①.+②.+③|首先.{2,60}其次.{2,60}(?:最后|再者|此外)|(?:^|\n)\s*[-•]\s+.+\n\s*[-•]\s+.+\n\s*[-•]\s+)/s;

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function cleanBodyText(raw: string): string {
  return normalizeText(raw).replace(LEADING_MENTIONS_RE, "").replace(URL_RE, "").replace(/\s+/g, " ").trim();
}

// 下面只说明一条回复的文本特征，不生成账号分数，也不把“AI”这个词作为证据。
const MODEL_REPLY =
  /^(?:作为(?:一个|一款|一名)?\s*(?:(?:AI|人工智能|大型?)?\s*语言模型|(?:AI|人工智能)(?:\s*(?:助手|模型))?)[,、:\s]*我(?:无法|没有|不能|并不具备|并没有|不具备)|as an? (?:ai(?: (?:language )?model| assistant)?|large language model)[,:\s]+i (?:can(?:not|'t)|don'?t|do not|have no|am unable)\b)/iu;
const DRAFT_REPLY =
  /^(?:以下是(?:一条|几条|一则|几种|[1-9一二三四五]条)(?:适合|可供|你可以|为你|可以).{0,28}(?:推文回复|评论文案|回复(?:建议|示例|版本|文案))|here(?:'s| is| are) (?:a |an |some |\d+ )?(?:\w+ ){0,4}(?:repl(?:y|ies)|responses?) (?:you (?:can|could) (?:use|post|send)|to (?:the|this) (?:tweet|post)))\s*[:：]/iu;
const STOCK_CONTRAST =
  /(?:不是|不只是|并非|不在于).{2,52}?(?:而是|而在于|更在于)|\b(?:it|this)(?:'s| is) not (?:just )?.{3,72}?[,.!—]\s*it(?:'s| is) /iu;
// 完整的铺垫、转折和收尾才算一种排版信号，普通的“不是……而是……”不单独命中。
const STOCK_PIVOT =
  /^[^。！？!?]{6,100}[。！？!?]\s*真正[^。！？!?]{0,18}(?:不是|不在于)[^。！？!?]{2,40}(?:而是|而在于)[^。！？!?]{2,52}。\s*[^。！？!?]{4,36}[。！!]$/u;
const STOCK_CLOSE =
  /(?:期待(?:看到)?(?:更多|未来).{0,20}(?:可能性|精彩|突破|创新|发展)|让我们拭目以待|你(?:们)?(?:对此|又)?怎么看[?？]|what (?:are your thoughts|do you think)\?|excited to see (?:how|where) this (?:evolves|goes|plays out))/iu;
function fastReply(length: number, delay: number, limit: number) {
  return delay >= 0 && ((delay <= limit && length >= 35) || (delay <= 15_000 && length >= 18));
}

export function disclosureEvidence(text: string) {
  const body = text.replace(/[‘’]/g, "'").replace(/\bisn't\b/gi, "is not");
  if (
    !body ||
    /^["“「『>]/.test(body) ||
    /(?:\x60\x60\x60|提示词|这类回复|这句(?:话)?|system prompt|prompt injection)/i.test(body)
  )
    return;
  if (MODEL_REPLY.test(body)) return "开头自述为模型，并说明能力限制";
  if (DRAFT_REPLY.test(body)) return "保留了生成回复草稿的提示语";
}

export function templateEvidence(text: string, delay?: number) {
  const body = text.replace(/[‘’]/g, "'").replace(/\bisn't\b/gi, "is not");
  if (body.length < 24 || body.length > 520 || isShortCasualReply(body)) return;
  // 具体的个人经历、测量结果和操作步骤容易与礼貌开头共现。
  if (
    /(?:我(?:自己|昨[天晚]|今天|刚刚?|上周|实测|试过|试了|用的)|亲测|\bi (?:tried|tested|measured|ran|built|used)\b|\d+(?:\.\d+)?\s*(?:ms|gb|mb|毫秒|分钟|小时|元|公里))/iu.test(
      body,
    )
  )
    return;
  const opening = AI_OPENER_ZH_RE.test(body) || AI_OPENER_EN_RE.test(body);
  const summary = AI_CLICHE_ZH_RE.test(body) || AI_CLICHE_EN_RE.test(body);
  const contrast = STOCK_CONTRAST.test(body);
  // 避免在没有任何套话信号的长回复上反复检查编号列表。
  if (!opening && !summary && !contrast) return;
  const closing = STOCK_CLOSE.test(body);
  const list = TRIADIC_STRUCTURE_RE.test(body);
  const pivot = contrast && STOCK_PIVOT.test(body);
  const fast = delay !== undefined && fastReply(body.length, delay, 45_000);
  // 总结和转折可能命中同一句，合并算一项。排版、短时间回复单独都不触发。
  const clues = [
    opening && "套用赞同开场",
    summary ? "使用概括套话" : contrast && "套用转折句式",
    closing && "使用固定结尾",
    list && "三段式罗列",
    pivot && "用固定的三句结构铺垫和收尾",
    fast && "短时间发出长回复",
  ].filter(Boolean);
  return clues.length >= 2 ? clues.join("、") : undefined;
}

function isShortCasualReply(cleanText: string): boolean {
  if (!cleanText) return true;
  if (PURE_EMOJI_OR_PUNCT_RE.test(cleanText)) return true;
  if (CASUAL_INTERJECTION_RE.test(cleanText)) return true;
  if (
    cleanText.length <= 18 &&
    !MECHANICAL_DASH_RE.test(cleanText) &&
    !AI_OPENER_EN_RE.test(cleanText) &&
    !AI_OPENER_ZH_RE.test(cleanText)
  ) {
    return true;
  }
  return false;
}

function hasAiStructureMarker(cleanText: string): boolean {
  if (cleanText.length < 24) return false;
  if (AI_OPENER_EN_RE.test(cleanText) || AI_OPENER_ZH_RE.test(cleanText)) return true;
  if (AI_CLICHE_EN_RE.test(cleanText) || AI_CLICHE_ZH_RE.test(cleanText)) return true;
  if (TRIADIC_STRUCTURE_RE.test(cleanText)) return true;
  // 破折号单独在长文中偶发属正常写作，仅在回复长度适中且带明显结构化特征或双破折号时计入
  if (MECHANICAL_DASH_RE.test(cleanText)) {
    const dashCount = cleanText.match(/(?:—|——|\s--\s)/g)?.length ?? 0;
    if (dashCount >= 2 || (cleanText.length >= 45 && cleanText.length <= 280)) {
      return true;
    }
  }
  return false;
}

/** 提取归一化起手式骨架（英文取前 3 词，中文取前 5 个汉字），用于捕捉跨帖模板复读。 */
function openerKey(cleanText: string): string | null {
  const lower = cleanText.toLowerCase();
  const cjk = lower.match(/\p{Script=Han}/gu);
  if (cjk && cjk.length >= 4) {
    // 若以汉字开头（忽略少量标点/空白），取前 4 个汉字作起手骨架
    const leadHan = lower.replace(/^[\s\p{P}\p{S}]+/u, "").match(/^\p{Script=Han}{4}/u);
    if (leadHan) return `zh:${leadHan[0]}`;
  }
  const words = lower.match(/[a-z]{2,}/g);
  if (words && words.length >= 3) {
    return `en:${words.slice(0, 3).join(" ")}`;
  }
  return null;
}

/** 构造用于跨帖相似度比较的轻量 shingle 集合（CJK 3-gram + 英文 2-word gram）。 */
export function textShingles(cleanText: string): Set<string> {
  const out = new Set<string>();
  const lower = cleanText.toLowerCase();
  const han = (lower.match(/\p{Script=Han}/gu) ?? []).join("");
  for (let i = 0; i <= han.length - 3; i += 1) {
    out.add(`c:${han.slice(i, i + 3)}`);
  }
  const words = lower.match(/[a-z0-9']{2,}/g) ?? [];
  for (let i = 0; i <= words.length - 2; i += 1) {
    out.add(`w:${words[i]} ${words[i + 1]}`);
  }
  return out;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) {
    if (large.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function computeTemplateRepetition(cleanTexts: readonly string[]): number {
  const recent = cleanTexts.slice(-MAX_PAIRWISE_SAMPLES).filter((t) => t.length >= 16);
  if (recent.length < 3) return 0;

  // 1. 起手式重复占比
  const openerCounts = new Map<string, number>();
  let openerTotal = 0;
  for (const text of recent) {
    const key = openerKey(text);
    if (!key) continue;
    openerTotal += 1;
    openerCounts.set(key, (openerCounts.get(key) ?? 0) + 1);
  }
  let repeatedOpenerSamples = 0;
  for (const count of openerCounts.values()) {
    if (count >= 2) repeatedOpenerSamples += count;
  }
  const openerRatio = openerTotal > 0 ? repeatedOpenerSamples / openerTotal : 0;

  // 2. 跨帖近邻 Jaccard 相似度（O(n²) 但受 MAX_PAIRWISE_SAMPLES=40 封顶，耗时 < 0.5ms）
  const shingleSets = recent.map(textShingles);
  let maxSimSum = 0;
  let highSimCount = 0;
  let validCount = 0;
  for (let i = 0; i < shingleSets.length; i += 1) {
    const setI = shingleSets[i]!;
    if (setI.size < 2) continue;
    validCount += 1;
    let best = 0;
    for (let j = 0; j < shingleSets.length; j += 1) {
      if (i === j) continue;
      const sim = jaccard(setI, shingleSets[j]!);
      if (sim > best) best = sim;
    }
    maxSimSum += best;
    if (best >= 0.25) highSimCount += 1;
  }
  const avgNearestSim = validCount > 0 ? maxSimSum / validCount : 0;
  const highSimRatio = validCount > 0 ? highSimCount / validCount : 0;

  return clamp01(0.45 * openerRatio + 0.35 * highSimRatio + 0.2 * clamp01(avgNearestSim / 0.5));
}

function computeLongestCircularZeroGap(hourBuckets: readonly number[]): number {
  let maxGap = 0;
  let current = 0;
  // 扫描两圈处理跨午夜的连续睡眠窗口
  for (let i = 0; i < 48; i += 1) {
    if ((hourBuckets[i % 24] ?? 0) === 0) {
      current += 1;
      if (current > maxGap) maxGap = current;
    } else {
      current = 0;
    }
  }
  return Math.min(24, maxGap);
}

/**
 * 纯 CPU 端侧被动 AI 雷达初筛。
 *
 * 仅依赖本地已观测样本，无任何外部请求或模型权重；可直接用于扩展端
 */
export function evaluatePassiveAiRadar(
  samples: readonly PassiveAiSample[],
  options: PassiveAiRadarOptions = {},
): PassiveAiRadarResult {
  const minSamples = Math.max(1, options.minSamples ?? 5);
  const fastReplyMs = Math.max(1_000, options.fastReplyMs ?? 45_000);
  const minSamplesForCircadian = Math.max(4, options.minSamplesForCircadian ?? 8);
  const suspectThreshold = options.suspectThreshold ?? 65;
  const humanThreshold = options.humanThreshold ?? 28;

  const valid = samples
    .filter((s) => typeof s.createdAt === "number" && Number.isFinite(s.createdAt))
    .map((s) => ({
      ...s,
      cleanText: cleanBodyText(typeof s.text === "string" ? s.text : ""),
    }));

  const n = valid.length;
  if (n === 0) {
    return {
      verdict: "uncertain",
      score: 50,
      confidence: 0,
      reasons: [],
      features: {
        sampleCount: 0,
        replyDelaySampleCount: 0,
        fastReplyRatio: null,
        medianReplyDelayMs: null,
        meanLength: 0,
        lengthCv: 0,
        shortCasualRatio: 0,
        circadianEntropy: null,
        activeHourBuckets: 0,
        longestSleepGapHours: null,
        templateRepetition: 0,
        aiStructureRatio: 0,
        targetDiversityRatio: null,
      },
    };
  }

  // 1. 长度分布与口语短句比例
  const lengths = valid.map((s) => s.cleanText.length);
  const meanLength = lengths.reduce((sum, len) => sum + len, 0) / n;
  const variance = lengths.reduce((sum, len) => sum + (len - meanLength) ** 2, 0) / n;
  const lengthCv = meanLength > 0 ? Math.sqrt(variance) / meanLength : 0;

  let shortCasualCount = 0;
  let aiStructureCount = 0;
  for (const s of valid) {
    if (isShortCasualReply(s.cleanText)) shortCasualCount += 1;
    if (hasAiStructureMarker(s.cleanText)) aiStructureCount += 1;
  }
  const shortCasualRatio = shortCasualCount / n;
  const aiStructureRatio = aiStructureCount / n;

  // 2. 回复延迟节奏（区分实质长回复秒回 vs 真人短词秒回）
  const delaySamples = valid.filter(
    (s) => typeof s.replyDelayMs === "number" && Number.isFinite(s.replyDelayMs) && s.replyDelayMs >= 0,
  );
  const delayValues = delaySamples.map((s) => s.replyDelayMs!);
  const medianReplyDelayMs = medianOf(delayValues);
  let fastReplyRatio: number | null = null;
  if (delaySamples.length > 0) {
    let fastSubstantive = 0;
    for (const s of delaySamples) {
      const delay = s.replyDelayMs!;
      const len = s.cleanText.length;
      if (fastReply(len, delay, fastReplyMs)) {
        fastSubstantive += 1;
      }
    }
    fastReplyRatio = fastSubstantive / delaySamples.length;
  }

  // 3. 24h 昼夜活跃熵（UTC 小时旋转不变，跨时区确定性一致）
  const hourBuckets = Array.from<number>({ length: 24 }).fill(0);
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;
  for (const s of valid) {
    const hour = new Date(s.createdAt).getUTCHours();
    hourBuckets[hour] = (hourBuckets[hour] ?? 0) + 1;
    if (s.createdAt < minTs) minTs = s.createdAt;
    if (s.createdAt > maxTs) maxTs = s.createdAt;
  }
  const activeHourBuckets = hourBuckets.filter((c) => c > 0).length;
  const spanHours = (maxTs - minTs) / HOUR_MS;
  let circadianEntropy: number | null = null;
  let longestSleepGapHours: number | null = null;
  if (n >= minSamplesForCircadian && spanHours >= 18) {
    let entropy = 0;
    for (const count of hourBuckets) {
      if (count <= 0) continue;
      const p = count / n;
      entropy -= p * Math.log(p);
    }
    circadianEntropy = clamp01(entropy / LN_24);
    longestSleepGapHours = computeLongestCircularZeroGap(hourBuckets);
  }

  // 4. 跨帖模板重复度
  const templateRepetition = computeTemplateRepetition(valid.map((s) => s.cleanText));

  // 5. 目标作者多样性（广撒网式单次机械回复辅助特征）
  const targetHandles = valid
    .map((s) => (s.targetAuthor ? normalizeHandle(s.targetAuthor) : ""))
    .filter(Boolean);
  const targetDiversityRatio =
    targetHandles.length >= 5 ? new Set(targetHandles).size / targetHandles.length : null;

  const features: PassiveAiFeatures = {
    sampleCount: n,
    replyDelaySampleCount: delaySamples.length,
    fastReplyRatio: fastReplyRatio !== null ? round3(fastReplyRatio) : null,
    medianReplyDelayMs: medianReplyDelayMs !== null ? Math.round(medianReplyDelayMs) : null,
    meanLength: round2(meanLength),
    lengthCv: round3(lengthCv),
    shortCasualRatio: round3(shortCasualRatio),
    circadianEntropy: circadianEntropy !== null ? round3(circadianEntropy) : null,
    activeHourBuckets,
    longestSleepGapHours,
    templateRepetition: round3(templateRepetition),
    aiStructureRatio: round3(aiStructureRatio),
    targetDiversityRatio: targetDiversityRatio !== null ? round3(targetDiversityRatio) : null,
  };

  if (n < minSamples) {
    return {
      verdict: "uncertain",
      score: 50,
      confidence: round2((n / minSamples) * 0.3),
      reasons: [`样本不足（${n}/${minSamples}）`],
      features,
    };
  }

  // 6. 综合计分（中性偏低基线 25：默认善意假设账号为真人）
  let aiPoints = 0;
  let humanBonus = 0;
  const aiReasons: string[] = [];
  const humanReasons: string[] = [];

  // 6a. 实质性秒回特征（最高 +26）
  if (fastReplyRatio !== null && delaySamples.length >= 3) {
    if (fastReplyRatio >= 0.2) {
      const pts = Math.round(clamp01((fastReplyRatio - 0.15) / 0.5) * 26);
      aiPoints += pts;
      if (fastReplyRatio >= 0.35) {
        aiReasons.push(`经常在很短时间内发出长回复`);
      }
    } else if (fastReplyRatio === 0 && medianReplyDelayMs !== null && medianReplyDelayMs >= 3 * 60_000) {
      humanBonus += 6;
    }
  }

  // 6b. 长度均一性与口语短句缺失（最高 +28 / 真人减分最高 -26）
  if (meanLength >= 50 && lengthCv <= 0.34) {
    const pts = Math.round(clamp01((0.36 - lengthCv) / 0.2) * 18);
    aiPoints += pts;
    if (lengthCv <= 0.26) {
      aiReasons.push(`多条回复的长度几乎一样`);
    }
  } else if (lengthCv >= 0.52) {
    humanBonus += 10;
    humanReasons.push("回复有长有短");
  }

  if (shortCasualRatio <= 0.05 && meanLength >= 50) {
    aiPoints += 10;
  } else if (shortCasualRatio >= 0.35) {
    humanBonus += 16;
    humanReasons.push("有较多简短的口语交流");
  } else if (shortCasualRatio >= 0.2) {
    humanBonus += 8;
  }

  // 6c. 24h 昼夜活跃熵（最高 +22 / 真人规律作息减分 -6）
  if (circadianEntropy !== null && longestSleepGapHours !== null) {
    if (circadianEntropy >= 0.85 && activeHourBuckets >= 14) {
      let pts = Math.round(clamp01((circadianEntropy - 0.82) / 0.14) * 18);
      if (longestSleepGapHours <= 2) pts += 4;
      aiPoints += pts;
      aiReasons.push(`昼夜各时段都在回复`);
    } else if (longestSleepGapHours >= 6 && circadianEntropy < 0.8) {
      humanBonus += 6;
      humanReasons.push("有规律的休息时段");
    }
  }

  // 6d. 跨帖模板重复度（最高 +24）
  if (templateRepetition >= 0.22) {
    const pts = Math.round(clamp01((templateRepetition - 0.18) / 0.45) * 24);
    aiPoints += pts;
    if (templateRepetition >= 0.3) {
      aiReasons.push(`在不同帖子下套用相近句式`);
    }
  }

  // 6e. AI 高频起手式与机械结构（最高 +24 / 零命中减分 -8）
  if (aiStructureRatio >= 0.3) {
    const pts = Math.round(clamp01((aiStructureRatio - 0.25) / 0.55) * 24);
    aiPoints += pts;
    if (aiStructureRatio >= 0.4) {
      aiReasons.push(`频繁出现相同的行文结构`);
    }
  } else if (aiStructureRatio === 0) {
    humanBonus += 8;
  }

  // 6f. 目标广撒网佐证（仅在已有明显 AI 信号时加分，绝不单独推高普通人）
  if (
    targetDiversityRatio !== null &&
    targetHandles.length >= 6 &&
    targetDiversityRatio >= 0.9 &&
    aiPoints >= 30
  ) {
    aiPoints += 6;
    aiReasons.push("短期内向许多不同作者回复");
  }

  const rawScore = 25 + aiPoints - humanBonus;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  let verdict: PassiveAiVerdict;
  if (score >= suspectThreshold) {
    verdict = "suspect_ai";
  } else if (score <= humanThreshold) {
    verdict = "likely_human";
  } else {
    verdict = "uncertain";
  }

  // 7. 置信度计算：结合样本量、距边界裕度与多维信号覆盖度
  const sampleFactor = clamp01(0.45 + 0.55 * ((n - minSamples) / 10));
  const coverageSignals =
    (delaySamples.length >= 3 ? 0.45 : 0) +
    (circadianEntropy !== null ? 0.35 : 0) +
    (targetDiversityRatio !== null ? 0.2 : 0);

  let confidence: number;
  if (verdict === "likely_human") {
    const margin = humanThreshold > 0 ? clamp01((humanThreshold - score) / humanThreshold) : 1;
    confidence = clamp01(0.4 * sampleFactor + 0.45 * (0.4 + 0.6 * margin) + 0.15 * coverageSignals);
  } else if (verdict === "suspect_ai") {
    const denom = Math.max(1, 100 - suspectThreshold);
    const margin = clamp01((score - suspectThreshold) / denom);
    // 至少两条独立 AI 原因时置信度更高，单一信号封顶 0.72
    const signalCap = aiReasons.length >= 2 ? 1 : 0.72;
    confidence = Math.min(
      signalCap,
      clamp01(0.35 * sampleFactor + 0.5 * (0.45 + 0.55 * margin) + 0.15 * coverageSignals),
    );
  } else {
    confidence = clamp01(0.25 + 0.25 * sampleFactor);
  }
  confidence = round2(confidence);

  const reasons =
    verdict === "suspect_ai"
      ? aiReasons
      : verdict === "likely_human"
        ? humanReasons.length > 0
          ? humanReasons
          : ["未发现明显的批量回复特征"]
        : aiReasons.length > 0
          ? aiReasons
          : ["现有特征不足以下结论"];

  return {
    verdict,
    score,
    confidence,
    reasons,
    features,
  };
}
