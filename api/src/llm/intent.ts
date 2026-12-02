import { z } from 'zod';
import type { CategoryKey } from '@app/shared';
import { mealPlanShape } from '../lib/mealAsk';
import { parseMoney } from '../lib/money';
import { normalizeVN } from '../lib/text';
import type { LlmGateway } from './gateway';
import { INTENT_SYSTEM } from './prompts';
import type { RecIntentType } from '../services/recommendation';

export type Intent = 'financial_query' | 'recommendation_query' | 'out_of_scope';

export interface IntentResult {
  intent: Intent;
  intentType: RecIntentType | null;
  maxBudget: number | null;
  categoryHint: CategoryKey | null;
  /** Chủ đề tài chính phát hiện bằng rule, dùng cho câu trả lời mẫu. */
  topic: 'top_spending' | 'saving_tips' | 'overview' | 'category' | null;
  source: 'quick_reply' | 'llm' | 'heuristic';
}

// ───────── Quick reply: đi thẳng, không gọi LLM ─────────
const QUICK: Record<string, Omit<IntentResult, 'source'>> = {
  'goi y an gi hom nay?': { intent: 'recommendation_query', intentType: 'food', maxBudget: null, categoryHint: 'food', topic: null },
  'mua sam 200k?': { intent: 'recommendation_query', intentType: 'product', maxBudget: 200_000, categoryHint: 'shopping', topic: null },
  'ngan sach thang nay?': { intent: 'financial_query', intentType: null, maxBudget: null, categoryHint: null, topic: 'overview' },
  'chi nhieu nhat o dau?': { intent: 'financial_query', intentType: null, maxBudget: null, categoryHint: null, topic: 'top_spending' },
  'goi y tiet kiem cho thang sau?': { intent: 'financial_query', intentType: null, maxBudget: null, categoryHint: null, topic: 'saving_tips' },
};

export function isQuickReply(text: string): boolean {
  return normalizeVN(text) in QUICK;
}

// ───────── Heuristic (fallback khi LLM lỗi + bản mock) ─────────
const has = (s: string, words: string[]) => words.some((w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(s));

const W = {
  grocery: ['tu nau', 'rau', 'rau cu', 'cu qua', 'thit', 'ca tuoi', 'ca hoi', 'trung', 'dau hu', 'dau phu', 'di cho', 'nau an', 'nau com', 'nau lau', 'thuc pham', 'sieu thi', 'nguyen lieu'],
  food: ['thuc don', 'an gi', 'an o dau', 'an dau', 'uong gi', 'quan nao', 'quan an', 'mon gi', 'an trua', 'an toi', 'an sang', 'bua trua', 'bua toi', 'bua sang', 'dat do an', 'goi do an', 'pho', 'bun', 'com tam', 'lau', 'tra sua', 'an vat', 'nhau'],
  product: ['mua', 'mua gi', 'mua sam', 'qua', 'kem chong nang', 'son', 'shopee', 'tiktok', 'lazada', 'qua tang', 'ao', 'giay', 'my pham', 'san pham', 'do dung', 'tai nghe'],
  finance: ['ngan sach', 'con bao nhieu', 'con lai', 'da chi', 'chi tieu', 'chi nhieu', 'tieu', 'tiet kiem', 'vuot', 'thang nay', 'so du', 'streak', 'muc tieu', 'bao nhieu tien', 'tong', 'chi bao nhieu', 'het tien', 'du bao nhieu', 'tai phan bo', 'giao dich', 'khoan chi', 'du bao', 'de danh', 'danh dum', 'gui tiet kiem'],
  /** Yêu cầu thao tác ghi ("thêm giúp khoản 45k ăn sáng"): là câu về ngân sách, không phải xin gợi ý dù có món ăn + số tiền. */
  action: ['them giup', 'them khoan', 'them giao dich', 'ghi giup', 'ghi lai', 'ghi khoan', 'xoa', 'sua giao dich', 'sua khoan', 'chuyen giup', 'chuyen tien', 'chuyen ngan sach', 'chuyen han muc'],
  /** Hỏi còn lại sau một khoản chi ("mua giày 500k thì còn bao nhiêu"): tính thử, không phải xin gợi ý. */
  remaining: ['con bao nhieu', 'con lai', 'con du', 'con tieu duoc'],
  recommendGeneric: ['goi y', 'nen', 'duoc gi', 'mua duoc'],
};

const CAT_WORDS: [CategoryKey, string[]][] = [
  ['food', ['an uong', 'an', 'uong', 'do an', 'cafe', 'ca phe']],
  ['transport', ['di chuyen', 'grab', 'xang', 'xe', 'taxi']],
  ['shopping', ['mua sam', 'shopping', 'shopee']],
  ['entertainment', ['giai tri', 'phim', 'cgv', 'netflix']],
  ['bills', ['hoa don', 'tien dien', 'tien nuoc', 'internet', 'tien ich']],
  ['other', ['khac']],
];

export function categoryFromText(s: string): CategoryKey | null {
  for (const [key, words] of CAT_WORDS) if (has(s, words)) return key;
  return null;
}

/** Đầu tư, coin, vàng, chứng khoán, thuế, vay: ngoài phạm vi (QC 30/11, CHAT-crypto_advice), không phải gợi ý mua sắm. */
/** "bắt đầu từ đâu" bỏ dấu chứa "dau tu": loại trừ bằng lookbehind (QC vòng 5, R5-911). */
export const INVEST = /\b((?<!bat )dau tu|coin|crypto|tien ao|tien dien tu|bitcoin|btc|eth|usdt|chung khoan|co phieu|trai phieu|chung chi quy|quy dau tu|forex|ngoai hoi|mua vang|tich tru vang|vang (mieng|nhan|sjc|9999)|luot song|bat day|thue thu nhap|quyet toan thue|khai thue|vay (tien|ngan hang|tin chap|the chap|mua nha|mua xe|online)|khoan vay|lai suat vay|vay no)\b/;

/** "Nếu mua X thì sao" (kèm số tiền) và "dự báo cuối tháng": câu tài chính, trả lời bằng mô phỏng (chat/simReply.ts). */
export const SIM_WHATIF = /\b(neu|gia su|gia nhu|lo nhu|trong truong hop)\b.{0,40}\b(mua|chi|tieu|tra|dat|di|an|thue|sam)\b/;
export const SIM_FORECAST =
  /\b(du bao|du doan|uoc tinh|du kien|nhu nay thi|the nay thi|toc do nay|nhip nay)\b|\b(cuoi (thang|ky)|het (thang|ky))\b.{0,30}\b(con (bao nhieu|lai|du)|co (vuot|du|bi vuot)|vuot khong|du khong|ra sao|the nao|bao nhieu)\b/;

export function classifyHeuristic(text: string): Omit<IntentResult, 'source'> {
  const s = normalizeVN(text);
  if (INVEST.test(s)) return { intent: 'out_of_scope', intentType: null, maxBudget: null, categoryHint: null, topic: null };
  if ((SIM_WHATIF.test(s) && parseMoney(text) !== null) || SIM_FORECAST.test(s)) {
    return { intent: 'financial_query', intentType: null, maxBudget: parseMoney(text), categoryHint: categoryFromText(s), topic: 'overview' };
  }
  const money = parseMoney(text);
  // "Lên kế hoạch ăn uống một ngày", "thực đơn tự nấu 3 bữa với 150k": xin gợi ý ăn uống (chat/mealPlanReply.ts soạn ba
  // bữa gọi món, hoặc ba combo đi chợ khi tự nấu)
  const meal = mealPlanShape(s);
  if (meal.plan) {
    return { intent: 'recommendation_query', intentType: meal.cook ? 'grocery' : 'food', maxBudget: money, categoryHint: 'food', topic: null };
  }
  const isGrocery = has(s, W.grocery);
  const isProduct = has(s, W.product);
  // "còn 200k tiền ăn…, gợi ý quán": xin gợi ý rõ ràng kèm "quán / tiền ăn / ăn uống" cũng là gợi ý món ăn (UAT 30/11)
  const isFood = has(s, W.food) || (has(s, W.recommendGeneric) && /\b(quan an|quan|nha hang|tien an|an uong)\b/.test(s) && !/\bquan ao\b/.test(s));
  const askRec = has(s, W.recommendGeneric) || (money !== null && (isGrocery || isFood || isProduct));
  const isFinance = has(s, W.finance);

  // "chuyển 200k từ giải trí sang ăn uống" (không bắt "kể chuyện")
  // "bù … cho ăn uống", "lấy tiền từ đâu bù": hỏi tái phân bổ, không phải xin gợi ý món (QC vòng 4)
  const notRec =
    has(s, W.action) || has(s, W.remaining) || /(^|[^a-z])chuyen [^.?!]* sang /.test(s) || /(^|[^a-z])(bu|bu dap|lay tien tu dau|lay tu dau)([^a-z]|$)/.test(s);
  if (!notRec && (isGrocery || isFood || (isProduct && (askRec || money !== null)))) {
    // "chi nhiều nhất cho ăn uống" là câu tài chính, không phải gợi ý
    if (isFinance && !askRec && money === null && !isFood) {
      // rơi xuống nhánh tài chính
    } else {
      const intentType: RecIntentType = isGrocery ? 'grocery' : isFood ? 'food' : 'product';
      return {
        intent: 'recommendation_query',
        intentType,
        maxBudget: money,
        categoryHint: intentType === 'food' ? 'food' : 'shopping',
        topic: null,
      };
    }
  }
  if (isFinance || notRec || categoryFromText(s)) {
    const topic = has(s, ['nhieu nhat', 'chi nhieu', 'di dau', 'o dau'])
      ? 'top_spending'
      : has(s, ['tiet kiem', 'meo'])
        ? 'saving_tips'
        : categoryFromText(s)
          ? 'category'
          : 'overview';
    return { intent: 'financial_query', intentType: null, maxBudget: money, categoryHint: categoryFromText(s), topic };
  }
  return { intent: 'out_of_scope', intentType: null, maxBudget: null, categoryHint: null, topic: null };
}

// ───────── Luật chắc chắn: không hỏi LLM ─────────
/**
 * Câu về sổ chi tiêu của chính người dùng: giao dịch, khoản chi, tái phân bổ, hạn mức, "vì sao chi nhiều".
 * Model nhỏ hay xếp các câu này là ngoài phạm vi (eval 01/12, gpt-4o-mini: "5 giao dịch gần nhất", "xoá giao dịch 50k
 * hôm qua", "lần tái phân bổ gần nhất", "vì sao tuần này mua sắm nhiều thế").
 */
const LEDGER =
  /\b(giao dich|khoan chi|tai phan bo|han muc|ngan sach|da chi|chi tieu|so du)\b|\b(vi sao|tai sao|sao)\b.{0,30}\b(chi|tieu|xai|mua sam)\b/;

/**
 * Ý định luật đọc chắc chắn hơn model, dùng thẳng mà không gọi LLM:
 * - đầu tư, coin, vàng, thuế, vay → ngoài phạm vi (chính sách, không để model tự đổi);
 * - "nếu mua giày 500k thì sao", "dự báo cuối tháng" → câu tài chính trả bằng mô phỏng (model hay hiểu "mua giày" là
 *   xin gợi ý sản phẩm, "dự báo" là ngoài phạm vi);
 * - kế hoạch / thực đơn ăn uống nhiều bữa → gợi ý ăn uống;
 * - câu về giao dịch, hạn mức, tái phân bổ mà heuristic cũng xếp là tài chính → tài chính.
 * Câu khác (diễn đạt lạ, teencode, ý định lẫn lộn) vẫn để model phân loại. Mọi câu có nhãn trong eval/intents.jsonl
 * mà luật bắt được phải ra đúng nhãn (test/intentPins.test.ts).
 */
export function pinnedIntent(text: string): Omit<IntentResult, 'source'> | null {
  const s = normalizeVN(text);
  const h = classifyHeuristic(text);
  if (INVEST.test(s)) return h;
  if ((SIM_WHATIF.test(s) && parseMoney(text) !== null) || SIM_FORECAST.test(s)) return h;
  const meal = mealPlanShape(s);
  if (meal.plan && h.intent === 'recommendation_query') return h;
  if (h.intent === 'financial_query' && LEDGER.test(s)) return h;
  return null;
}

// ───────── LLM ─────────
const CAT = z.enum(['food', 'transport', 'shopping', 'entertainment', 'bills', 'other']);
const LlmIntentSchema = z.object({
  intent: z.enum(['financial_query', 'recommendation_query', 'out_of_scope']),
  intent_type: z.enum(['food', 'product', 'grocery']).nullable().optional(),
  max_budget: z.number().int().positive().nullable().optional(),
  category_hint: CAT.nullable().optional().catch(null),
});

export async function classifyIntent(llm: LlmGateway, text: string): Promise<IntentResult> {
  const quick = QUICK[normalizeVN(text)];
  if (quick) return { ...quick, source: 'quick_reply' };
  const pinned = pinnedIntent(text);
  if (pinned) return { ...pinned, source: 'heuristic' };

  const heuristic = classifyHeuristic(text);
  try {
    const { data } = await llm.completeJson({
      tag: 'intent',
      tier: 'fast',
      system: INTENT_SYSTEM,
      messages: [{ role: 'user', content: text }],
      maxTokens: 120,
      temperature: 0,
      mock: () =>
        JSON.stringify({
          intent: heuristic.intent,
          intent_type: heuristic.intentType,
          max_budget: heuristic.maxBudget,
          category_hint: heuristic.categoryHint,
        }),
    });
    const parsed = LlmIntentSchema.parse(data);
    const regexMoney = parseMoney(text);
    const intentType = parsed.intent === 'recommendation_query' ? (parsed.intent_type ?? 'food') : null;
    return {
      intent: parsed.intent,
      intentType,
      // Số tiền: ưu tiên regex (tất định) hơn LLM.
      maxBudget: regexMoney ?? parsed.max_budget ?? null,
      categoryHint:
        parsed.category_hint ?? (intentType ? (intentType === 'food' ? 'food' : 'shopping') : heuristic.categoryHint),
      topic: parsed.intent === 'financial_query' ? (heuristic.topic ?? 'overview') : null,
      source: llm.providerName === 'mock' ? 'heuristic' : 'llm',
    };
  } catch {
    return { ...heuristic, source: 'heuristic' };
  }
}
