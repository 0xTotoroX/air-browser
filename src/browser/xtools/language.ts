// [INPUT] 推文原文、内置短语、页面内最近出现的文本
// [OUTPUT] 字符归一化、带上下文的引流与赠送判断、近似文案判断
// [ROLE] 仅在当前路由保存有限的去重样本，不联网
import { baitTerms, giveawayTerms } from "./phrases";
import { textShingles, jaccard } from "./radar";

const variants: Record<string, string> = {
  騙: "骗",
  詐: "诈",
  贊: "赞",
  頻: "频",
  門: "门",
  轉: "转",
  絡: "络",
  點: "点",
  領: "领",
  錢: "钱",
  獎: "奖",
  幣: "币",
  與: "与",
  視: "视",
  號: "号",
  廣: "广",
  發: "发",
  紅: "红",

  處: "处",
  區: "区",
  網: "网",
  賺: "赚",

  聯: "联",

  換: "换",
  開: "开",

  鏈: "链",

  電: "电",
  報: "报",
  贈: "赠",
  禮: "礼",
  認: "认",
  證: "证",
  買: "买",
  賣: "卖",
  約: "约",
  線: "线",
  頁: "页",
  國: "国",
  關: "关",
  鍵: "键",
  說: "说",
  賬: "账",
  戶: "户",
  會: "会",
  員: "员",
  戲: "戏",
  遊: "游",
  進: "进",
  個: "个",
  機: "机",
  資: "资",
  詞: "词",
  軟: "软",
  體: "体",
  風: "风",
  華: "华",
  時: "时",
  優: "优",
  碼: "码",
  氣: "气",
  價: "价",
  無: "无",
  見: "见",
  濾: "滤",
  過: "过",
  費: "费",
  歡: "欢",
  車: "车",
  後: "后",
  聞: "闻",
  賭: "赌",

  眾: "众",
  學: "学",
  給: "给",
  財: "财",
  務: "务",
  幫: "帮",
  誘: "诱",
};
export function normalized(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{Cf}\p{P}\p{Z}\p{M}\s]/gu, "")
    .replace(/[\u3400-\u9fff]/g, (ch) => variants[ch] ?? ch);
}

// 词包中有医学词、金额和普通英文短语，必须同时出现招揽、领取等证据。
function dictionary(terms: string[]) {
  const values = [...new Set(terms.map(signalText).filter(Boolean))];
  return new RegExp(values.map((w) => w.replace(/[.*+?^$()|[\]\\]/g, "\\$&")).join("|"), "u");
}
function signalText(value: string) {
  return normalized(value)
    .replace(/[☆★✦✧♡♥+~|=]/gu, "")
    .replace(/糹勺|纟勺/g, "约")
    .replace(/禾厶/g, "私")
    .replace(/彳亍/g, "行")
    .replace(/[薇葳徵]/g, "微");
}
const bait = dictionary(baitTerms),
  gift = dictionary(giveawayTerms);
const warning =
  /警惕|骗局|诈骗|谨防|请勿|提醒|防骗|反诈|不要|切勿|风险|举报|当心|别信|勿点|beware|warning|never|scamalert|donotclick/;
export function contentSignal(text: string, bio: string, checkBait: boolean, checkScams: boolean) {
  const body = signalText(text);
  if (!body || warning.test(body)) return;
  if (checkBait) {
    const hook = /同城约|私密视频|裸聊|成人资源|看片福利|约炮|上门服务|同城交友|福利群|私房照/;
    const direct =
      /加微|私信我|看主页|见主页|点主页|主页见|加我|进群|电报群|联系我|telegram|tme\w+|(?:微信|加v|qq|vx|tg)[a-z0-9]{4,}/.test(
        body,
      );
    const contact = direct || /https?/.test(body);
    if ((contact && hook.test(body)) || (direct && bait.test(body))) return "疑似引流";
    if (/福利在主页|同城约炮|上门约炮/.test(body) && body.length <= 32) return "疑似引流";
    if (bio && direct && body.length < 64) {
      const profile = signalText(bio);
      if (!warning.test(profile) && (hook.test(profile) || bait.test(profile))) return "疑似引流";
    }
  }
  if (checkScams) {
    const asset =
      /空投|usd[tc]|比特币|btc|bitcoin|airdrop|solana|以太坊|crypto|ethgiveaway|solgiveaway|trxgiveaway|tron/.test(
        body,
      );
    const wallet =
      /授权钱包|领币|领取奖励|助记词|私钥|seedphrase|connectwallet|链接钱包|连接钱包|连接你的钱包|walletconnect/.test(
        body,
      );
    const promise = /免费|限时|送出|领取|立即|claim|gi(?:v|w)[e3]away|中奖|奖励|翻倍|https?/.test(body);
    if (
      asset &&
      ((wallet && promise) ||
        (gift.test(body) &&
          /https?|claim|赠送|免费|私信|送出|领取|点击|follow|repost|retweet|connect|dmme|tme\w+/.test(body)))
    )
      return "疑似虚假赠送";
  }
}

type Seen = { body: string; grams?: Set<string>; duplicate: boolean };
export function recentTexts() {
  const recent = new Map<string, Seen>();
  return (id: string, text: string, reply: boolean) => {
    const body = normalized(text).slice(0, 1200);
    const prior = recent.get(id);
    if (prior?.body === body) return prior.duplicate;
    recent.delete(id);
    if (body.length < 18) return false;
    // 对回复比较局部词组重合度，长文和普通时间线只查完全重复。
    const grams =
      reply && body.length >= 24 && body.length <= 360 ? textShingles(text.slice(0, 600)) : undefined;
    let duplicate = false;
    for (const candidate of recent.values()) {
      if (candidate.body === body) {
        duplicate = true;
        break;
      }
      if (!grams || grams.size < 8 || !candidate.grams) continue;
      const a = grams.size,
        b = candidate.grams.size;
      if (Math.min(a, b) >= 0.8 * Math.max(a, b) && jaccard(grams, candidate.grams) >= 0.8) {
        duplicate = true;
        break;
      }
    }
    recent.set(id, { body, grams, duplicate });
    if (recent.size > 300) recent.delete(recent.keys().next().value!);
    return duplicate;
  };
}
