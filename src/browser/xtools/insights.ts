// [INPUT] 顶层帖子的公开回复、原帖标识、公开时间与目标作者
// [OUTPUT] 账号样本数、重复度、异常行为及可解释的本地嫌疑分
// [ROLE] 使用 FeedSieve 的采集器和评分器，样本不足不定性
import { evaluatePassiveAiRadar } from "./radar";
import {
  ReplyCollector,
  snowflakeMs,
  MIN_REPLIES,
  MIN_AUTHORS,
  MAX_REPLIES,
  type Observation,
} from "./collector";
export type { Observation } from "./collector";

export const minSamples = MIN_REPLIES,
  minTargets = MIN_AUTHORS,
  maxSamples = MAX_REPLIES * 2;
export type Insight = {
  count: number;
  targets: number;
  repetition: number;
  fast: number | null;
  verdict: "few" | "uncertain" | "likely_human" | "suspect_ai";
  score?: number;
  details: string[];
  strong: boolean;
};
export function postTime(id: string, iso?: string, now = Date.now()) {
  const time = Date.parse(iso ?? "");
  if (time >= Date.UTC(2006, 2) && time <= now + 60000) return time;
  if (!/^\d{17,20}$/.test(id)) return;
  const ms = snowflakeMs(id);
  if (!ms) return;
  if (ms <= now + 60000 && ms >= Date.UTC(2011, 0)) return ms;
}
export function summarize(samples: Observation[]): Insight {
  const collector = new ReplyCollector();
  collector.observe([...samples].sort((a, b) => b.createdAt - a.createdAt));
  return describe(collector);
}
export function describe(collector: ReplyCollector): Insight {
  const count = collector.size,
    targets = collector.authorCount(),
    selected = collector.passiveSamples();
  const verdict = evaluatePassiveAiRadar(selected, { minSamples });
  const { templateRepetition, fastReplyRatio } = verdict.features;
  const base = {
    count,
    targets,
    repetition: Math.round(100 * templateRepetition),
    fast: fastReplyRatio === null ? null : Math.round(100 * fastReplyRatio),
  };
  if (!collector.enough) return { ...base, verdict: "few", details: [], strong: false };
  const { score, reasons, confidence } = verdict;
  // 单一行为（例如字数一致）不能替代多个独立证据。
  const decision = verdict.verdict === "suspect_ai" && reasons.length < 2 ? "uncertain" : verdict.verdict;
  return {
    ...base,
    score,
    verdict: decision,
    details: reasons,
    strong: decision === "suspect_ai" && score >= 80 && confidence >= 0.7 && reasons.length >= 2,
  };
}
type RecordSet = { rows: Map<string, Observation>; report?: Insight };
export class Evidence {
  private records = new Map<string, RecordSet>();
  observe(handle: string, item: Observation) {
    const user = handle.toLowerCase();
    if (
      !item.targetAuthor ||
      item.targetAuthor.toLowerCase() === user ||
      !item.text.trim() ||
      item.parent === item.id
    )
      return;
    let record = this.records.get(user);
    if (!record) {
      record = { rows: new Map() };
      this.records.set(user, record);
    }
    const row = { ...item, text: item.text.slice(0, 360) };
    const prior = record.rows.get(row.id);
    if (prior) {
      if (!row.parent && prior.parent) return;
      if (
        row.text === prior.text &&
        row.createdAt === prior.createdAt &&
        row.parent === prior.parent &&
        row.replyDelayMs === prior.replyDelayMs &&
        row.targetAuthor === prior.targetAuthor
      )
        return;
    }
    record.rows.set(row.id, row);
    record.report = undefined;
    if (record.rows.size > 40) record.rows.delete(record.rows.keys().next().value!);
    if (this.records.size > 160) this.records.delete(this.records.keys().next().value!);
  }
  report(handle: string, partial = false) {
    const record = this.records.get(handle.toLowerCase());
    if (!record || (!partial && record.rows.size < minSamples)) return;
    return (record.report ??= summarize([...record.rows.values()]));
  }
  clear() {
    this.records.clear();
  }
}
