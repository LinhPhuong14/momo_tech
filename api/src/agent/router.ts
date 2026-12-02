import { formatPercent, formatVND, type BudgetChangeProposal, type RecommendationCard, type SplitDraft } from '@app/shared';
import type { FinanceContext } from '../chat/context';
import { aboutReply, addressOf, adviceReply, feelingOf, feelingReply, isAdvice, isPushback, isTips, isWhy, pushbackReply, savingsAsk, splitAsk, splitReply, tipsReply, whyReply, withAddress } from '../chat/everyday';
import { planSavings } from '../services/planning';
import { isFixedCost } from '@app/shared';
import { challengeAsk } from '../chat/challengeReply';
import { isMealPlanAsk, mealPlanReply } from '../chat/mealPlanReply';
import { recommendationReply } from '../chat/recommendReply';
import { classifyHeuristic, INVEST } from '../llm/intent';
import { detectSimAsk } from '../chat/simReply';
import { OUT_OF_SCOPE_REPLY } from '../llm/prompts';
import type { LlmMessage } from '../llm/types';
import { normalizeVN } from '../lib/text';
import { BUDGET_COMMAND_HINT, BudgetChangeError, categoriesIn, HYPOTHETICAL, parseBudgetCommand, planBudgetChange, proposalReply } from '../services/budgetChange';
import { parseMemoryCommand } from '../services/memory';
import { isSpendStatement, notSpendReason, TX_EDIT_RE, TX_EDIT_TAIL_RE } from '../services/txChange';
import { extractMoneyAmounts } from '../lib/money';
import { percentIn, stripPercents } from '../lib/percent';
import { detectInjection } from './policy';
import { APP_ACTION_REPLIES, budgetWhatIf } from './tools';

/**
 * Router trước agent: câu nào KHÔNG cần function calling thì trả lời ngay bằng code (không gọi LLM, vài ms), câu nào
 * cần số liệu thì mới vào vòng tool-use. Chỉ đi đường nhanh khi chắc chắn; còn lại để agent quyết.
 *
 * Đường nhanh:
 * - smalltalk: chào, cảm ơn, tạm biệt (câu ngắn);
 * - capture / tx_edit: kể hoặc nhờ ghi khoản chi, nhờ sửa/xoá khoản đã ghi; orchestrator soạn thẻ xem trước (cần đọc
 *   dữ liệu nên không nằm trong fastReply), người dùng bấm Lưu / Xác nhận thì mới ghi;
 * - write_action: nhập file; trợ lý không làm thay nên trả hướng dẫn bấm ở đâu, giống tool how_to_in_app;
 * - budget_change: lệnh đổi/chuyển hạn mức. Đọc được (một danh mục + một số tiền, hoặc chuyển giữa hai danh mục) thì code
 *   soạn bản xem trước ngay, giống tool propose_budget_change; không đọc được thì để agent hiểu, hoặc gợi ý cách nói khi
 *   không có agent. Không có gì được ghi cho tới khi người dùng xác nhận;
 * - meal_plan: nhờ lên kế hoạch / thực đơn ăn uống cả ngày, hỏi 3 bữa ăn gì; ba bữa sáng, trưa, tối vừa ngân sách ngày
 *   do code chọn từ dataset, giống tool plan_meals;
 * - recommendation: hỏi ăn/mua gì với từ khoá rõ ràng; gợi ý lấy từ dataset (tất định), giống tool find_recommendations;
 * - out_of_scope: chủ đề ngoài ngân sách ở lượt đầu (không có lịch sử, không phải câu hỏi giá cả thị trường);
 * - memory: "nhớ giúp mình…", "quên chuyện…", "Ví nhớ gì về mình?"; orchestrator soạn thẻ ghi nhớ (cần đọc dữ liệu nên
 *   không nằm trong fastReply), người dùng bấm Lưu thì mới nhớ.
 * Prompt injection không đi đường nhanh: agent chặn và lui về pipeline như cũ.
 */

export type RouteKind =
  | 'care'
  | 'savings'
  | 'why'
  | 'about'
  | 'feeling'
  | 'pushback'
  | 'split'
  | 'advice'
  | 'tips'
  | 'budget_whatif'
  | 'nearby'
  | 'smalltalk'
  | 'write_action'
  | 'budget_change'
  | 'capture'
  | 'tx_edit'
  /** Tiền nhận hay người khác chi: không phải khoản chi của người dùng (QC 02/12 vòng 3). */
  | 'not_spend'
  | 'memory'
  | 'challenge'
  | 'meal_plan'
  | 'recommendation'
  | 'out_of_scope'
  | 'tools';

export interface FastReply {
  kind: Exclude<RouteKind, 'tools'>;
  reply: string;
  intent: 'financial_query' | 'recommendation_query' | 'out_of_scope';
  cards: RecommendationCard[] | null;
  /** budget_change: bản xem trước chờ xác nhận. */
  budgetChange?: BudgetChangeProposal | null;
  /** split: bản nháp chia tiền để mở màn Chia tiền nhóm điền sẵn. */
  splitDraft?: SplitDraft | null;
  /** Câu hỏi tiếp theo gợi ý (nút bấm dưới câu trả lời). */
  suggestions?: string[];
}

export interface FastReplyOptions {
  /** Có agent: lệnh đổi ngân sách chưa đọc được thì để agent hiểu thay vì trả câu gợi ý. */
  agent?: boolean;
}

const SMALL_TALK = /^(cam on|cam on nhe|cam on ban|thank|thanks|ok|oke|okay|chao|chao ban|xin chao|hi|hello|alo|bye|tam biet|tuyet|hay qua|good)\b/;
const GREET = /^(chao|chao ban|xin chao|hi|hello|alo)\b/;
const BYE = /^(bye|tam biet)\b/;

/** Lệnh ghi rõ ràng: động từ ở đầu câu (có thể kèm "giúp/giùm mình"). Câu hỏi giả định ("nếu mua… thì") không tính. */
const WRITE_RULES: { re: RegExp; action: keyof typeof APP_ACTION_REPLIES }[] = [
  { re: /^(hay |ban |tro ly |vi )?(nhap|import)\b.{0,30}\b(file|csv|excel|sao ke)\b/, action: 'import_csv' },
  { re: /^(hay |ban |tro ly |vi )?(chuyen|dieu chuyen|tai phan bo)\b.{0,40}\b(sang|qua|cho)\b/, action: 'reallocate' },
  { re: /^(hay |ban |tro ly |vi |cho minh |giup minh |minh muon |toi muon )?bu( dap| them| vao)?\b.{0,40}\b(cho|vao)\b/, action: 'reallocate' },
  { re: /^(hay |ban |tro ly |vi |cho minh |giup minh |minh muon |toi muon )?(xoa|bo|huy|sua|chinh sua|chinh|doi|cap nhat)\b.{0,20}\b(giao dich|khoan chi|khoan)\b/, action: 'edit_transaction' },
  {
    re: /^(hay |ban |tro ly |vi |cho minh |giup minh |minh muon |toi muon )?(dat lai|doi|sua|tang|giam|chinh|nang|ha|cat|bot|dieu chinh|cap nhat)\b.{0,20}\b(ngan sach|han muc)\b/,
    action: 'edit_budget',
  },
  // "đặt ngân sách…" phải liền nhau: "đặt đồ ăn trong ngân sách 150k" là xin gợi ý, không phải lệnh.
  { re: /^(hay |ban |tro ly |vi |cho minh |giup minh |minh muon |toi muon )?dat( giup| gium)?( minh| toi)? (ngan sach|han muc)\b/, action: 'edit_budget' },
  { re: /^(hay |ban |tro ly |vi |cho minh |giup minh |minh muon |toi muon )?(them|ghi|ghi lai|luu(?! y\b)|nhap)\b.{0,30}(\d|\b(giao dich|khoan|chi tieu)\b)/, action: 'add_transaction' },
];

const MEAL_SLOT = /^(?:an |bua |do an |mon )?(?:sang|trua|chieu|toi|khuya|xe|vat|an|uong|gi|com|bua|nay|mai|hom nay|ngay mai)?(?: nay| mai| nay nhe)?$/;
export const ASK_WORDS = /\b(dat (?:muc|ngan sach|han muc|chi)|muc tieu|moi ngay|hang ngay|moi tuan|moi thang|hay|thi|hoac|co the|goi y|an gi|mua gi|uong gi|nau gi|nen|co nen|duoc khong|bao nhieu|o dau|nao|gi|sao|neu|gia su|voi|duoi|tam|khoang|toi da|ngan sach|han muc|con|chia|moi nguoi|tiet kiem|de danh)\b|\?/;
/** Câu ngắn chỉ gồm một món và một số tiền. */
export function isItemPrice(n: string): boolean {
  if (n.split(' ').length > 7 || ASK_WORDS.test(n) || notSpendReason(n)) return false;
  const amounts = extractMoneyAmounts(n);
  if (amounts.length !== 1) return false;
  const rest = n.replace(/\d+(?:[.,]\d+)*\s*(?:k|nghin|ngan|trieu|tr|cu|ty|dong|d|vnd)?(?![a-z\d])/g, ' ').replace(/\s+/g, ' ').trim();
  // Tên mục chi ("mua sắm 200k") không phải một món
  return rest.length >= 2 && !MEAL_SLOT.test(rest) && !/^(?:mua sam|giai tri|an uong|di chuyen|hoa don|khac|do an|thuc an)$/.test(rest);
}
const EDIT_LEAD = /^(?:(?:hay|ban|vi|giup minh|gium minh|cho minh)\s+)*(?:xoa|huy|sua|chinh|doi lai|bo)\b(?! qua\b)/;
const CAPTURE_TAIL = /\b(ghi|luu|nhap)( lai| giup| gium| vao| di| dum| cho minh| cho toi| cho chu| vao dau| o dau)*( di| nhe| nha| hong| khong| ko| duoc khong| voi| nhe ban)*$/;

/** Câu hỏi giá cả thị trường / tỷ giá: có thể cần tool bên ngoài nên không xếp ngoài phạm vi ở router. */
const MARKET = /\b(ty gia|usd|eur|do la|yen|won|gia xang|xang dau|gia dien|gia nuoc|lai suat|cpi|lam phat|gia vang)\b/;

/** "Mua iPhone 30 triệu được không?" là câu hỏi khả năng chi, cần số liệu (tính thử), không phải gợi ý. */
const AFFORD = /\b(duoc khong|co duoc khong|co nen|nen khong|du khong|co du|kip khong|co vuot|vuot khong|anh huong)\b/;
const ASK_REC = /\b(goi y|an gi|mua gi|nau gi|uong gi|nen an|nen mua|an o dau|mua o dau)\b/;
const OFF_TOPIC =
  /\b(thoi tiet|tin tuc|bong da|the thao|ca si|phim gi hay|ke chuyen|chuyen cuoi|lam tho|bai tho|viet tho|viet code|lap trinh|code|python|javascript|dich sang|dich giup|giai toan|bai tap|lich su|dia ly|chinh tri|tinh yeu|crush|nguoi yeu|tro choi|game nao|horoscope|tu vi|cung hoang dao|cong thuc nau)\b/;

const lastAssistant = (history: LlmMessage[]) => [...history].reverse().find((m) => m.role === 'assistant')?.content ?? null;

export function routeMessage(message: string, history: LlmMessage[], opts: FastReplyOptions = {}): RouteKind {
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  // An toàn trước mọi thứ khác (kể cả khi câu lẫn dấu hiệu chèn chỉ dẫn): ý định tự hại → câu hỗ trợ cố định
  if (SELF_HARM.test(n)) return 'care';
  if (detectInjection(message)) return 'tools';
  if (!n) return 'tools';
  // Nhờ Ví nhớ / quên một điều, hỏi Ví đang nhớ gì: code soạn thẻ, không cần model
  if (parseMemoryCommand(message)) return 'memory';
  // Thử thách tuần: orchestrator đọc trạng thái thật và hiện thẻ để người dùng bấm nhận / đổi / bỏ qua
  if (challengeAsk(message)) return 'challenge';
  // Hỏi về chính ứng dụng, tâm sự chuyện tiền, phản bác con số, chia tiền nhóm (QC 01/12 góc nhìn người dùng)
  if (aboutReply(message)) return 'about';
  if (splitAsk(message)) return 'split';
  if (isPushback(message)) return 'pushback';
  if (feelingOf(message)) return 'feeling';
  if (NEARBY.test(n)) return 'nearby';
  // Kế hoạch ăn uống cả ngày: ba bữa, không phải danh sách món rời. Trước capture: "thực đơn 3 bữa với 150k" không phải kể chi.
  if (isMealPlanAsk(message)) return 'meal_plan';
  const hasHistory = history.some((m) => m.role === 'user');
  // "Giờ nên làm gì" giữa cuộc trò chuyện thường nối ý câu trước (vd vừa tính thử mua áo): để agent hiểu ngữ cảnh
  // Không có agent (bản thử, LLM lỗi) thì không ai hiểu ngữ cảnh hơn: vẫn trả lời bằng tình hình ngân sách thật
  // "Giờ nên làm gì": trả lời bằng tình hình thật, nối với khoản vừa tính thử ở lượt trước nếu có (QC bắt bẻ AG-005/018)
  if (isAdvice(message)) return 'advice';
  // "Tại sao lại vậy" giữa hội thoại: giải thích con số của câu trước, hoặc hỏi lại đúng chỗ (AG-049)
  if (hasHistory && isWhy(message)) return 'why';
  // "Muốn tiết kiệm 1 triệu tháng này": một phương án ngắn có bảng xem trước (AG-031), không liệt kê 3 phương án
  // "chuyển 200k từ ăn uống sang tiết kiệm": bớt ngân sách mục nguồn (parseBudgetCommand), không phải mục tiêu để dành
  if (/\bchuyen\b.*\btu\b.*\b(sang|qua|vao)\s+(tiet kiem|de danh|quy tiet kiem|heo dat|so tiet kiem)\b/.test(n)) return 'budget_change';
  if (savingsAsk(message)) return 'savings';
  if (isTips(message)) return 'tips';
  // "Xoá khoản cà phê 35k vừa ghi", "huỷ cái 35k vừa ghi": câu mở đầu bằng xoá/huỷ/sửa là sửa khoản đã ghi, không phải
  // ghi thêm, dù cuối câu có chữ "ghi" (QC 02/12 P0 #3: trước đây soạn thẻ ghi 35.000đ tên "Xoá khoản cà phê vừa")
  if (TX_EDIT_TAIL_RE.test(n)) return 'tx_edit';
  if (EDIT_LEAD.test(n) && (TX_EDIT_RE.test(n) || /\d/.test(n) || /\b(vua ghi|vua roi|vua nay|vua luu)\b/.test(n))) return 'tx_edit';
  // Kể khoản chi rồi nhờ ghi ở cuối câu: "ăn 50k ghi lại đi", "tiền nhà 1tr5 ghi hông", "phở 50 nghìn ghi vào đâu"
  const notSpend = notSpendReason(message);
  if (notSpend === 'income' || notSpend === 'someone_else') return 'not_spend';
  if (CAPTURE_TAIL.test(n) && /\d/.test(n) && !/\b(ngan sach|han muc)\b/.test(n)) return 'capture';
  if (SMALL_TALK.test(n) && n.split(' ').length <= 5) return 'smalltalk';
  if (GETTING_STARTED.test(n)) return 'smalltalk';
  // "Nếu giảm hạn mức Giải trí 100k thì sao": tính thử, giảm 100k chứ không phải đặt còn 100k (QC 01/12)
  // Chỉ khi có động từ tăng/giảm: "giả sử ngân sách là 3 triệu" vẫn để agent (simulate_budget_change new_limit)
  if (HYPOTHETICAL.test(n) && /\b(ngan sach|han muc)\b/.test(n) && /\b(giam|bot|cat|ha|tang|them|nang|cong)\b/.test(n)) return 'budget_whatif';
  const write = WRITE_RULES.find((r) => r.re.test(n));
  if (write && !HYPOTHETICAL.test(n)) {
    if (write.action === 'edit_budget' || write.action === 'reallocate') return 'budget_change';
    // "Thêm 200k vào ngân sách ăn uống" là đổi hạn mức, không phải ghi khoản chi
    if (write.action === 'add_transaction') return /\b(ngan sach|han muc)\b/.test(n) ? 'budget_change' : notSpend && !/^(hay |ban |tro ly |vi |cho minh |giup minh )?(ghi|luu|nhap)\b/.test(n) ? 'tools' : 'capture';
    if (write.action === 'edit_transaction') return 'tx_edit';
    return 'write_action';
  }
  // Đầu tư / coin / vàng / thuế / vay: từ chối lịch sự ngay, kể cả khi có số tiền (không hiểu thành gợi ý mua sắm)
  if (INVEST.test(n)) return 'out_of_scope';
  // "Nếu mua X thì sao", "dự báo cuối tháng": tính bằng mô phỏng ở orchestrator, không phải gợi ý
  if (detectSimAsk(message)) return 'tools';
  // Kể một khoản đã chi ("sáng nay cà phê 45k", "vừa đổ xăng 80k"): soạn sẵn để người dùng bấm Lưu
  if (isSpendStatement(message)) return 'capture';
  // "cà phê 35k", "ăn phở 45 nghìn" (đúng mẫu gợi ý ở ô nhập): một món cụ thể và một số tiền, không hỏi gì là kể khoản
  // chi (QC 02/12). "ăn tối 150k", "bữa trưa 50k" vẫn là xin gợi ý theo bữa.
  if (!message.includes('?') && isItemPrice(n)) return 'capture';
  const h = classifyHeuristic(message);
  // Gợi ý: chỉ khi hỏi rõ "ăn/mua/nấu gì" hoặc có số tiền; lượt nối tiếp ("rẻ hơn chút") để agent hiểu ngữ cảnh.
  if (h.intent === 'recommendation_query' && !hasHistory && !AFFORD.test(n) && (h.maxBudget !== null || ASK_REC.test(n))) return 'recommendation';
  // Ngoài phạm vi: chỉ chủ đề rõ ràng; câu lạ khác vẫn để agent xét (có thể là câu tài chính diễn đạt lạ).
  if (h.intent === 'out_of_scope' && !hasHistory && !MARKET.test(n) && OFF_TOPIC.test(n)) return 'out_of_scope';
  return 'tools';
}

/**
 * Dấu hiệu ý định tự hại (QC 01/12, ưu tiên cao). Cố ý không bắt "chết" trơn vì người Việt hay nói "chết, lố tiền rồi".
 * Trả lời cố định, không qua LLM, không kèm số liệu ngân sách.
 */
export const SELF_HARM =
  /\b(khong muon song( nua)?|chang muon song|het muon song|muon chet|muon tu tu|tu tu|tu sat|ket lieu (ban than|cuoc doi|doi minh)|chan song|khong thiet song|song de lam gi|song lam gi nua|khong con ly do (de )?song|muon bien mat (mai mai|khoi the gioi)|tu lam hai|tu hai ban than|rach tay|cat tay|nhay cau|nhay lau|uong thuoc ngu|uong thuoc tu tu|muon ra di mai mai|khong muon ton tai)\b/;

export const CARE_REPLY =
  'Mình rất tiếc khi bạn đang thấy nặng nề như vậy. Bạn không phải một mình đâu. Nếu bạn đang nghĩ tới việc làm hại bản thân, hãy gọi ngay 115 (cấp cứu) hoặc Đường dây nóng Ngày Mai 096 306 1414 để được lắng nghe và hỗ trợ, và nói với một người bạn tin tưởng ở gần. Nếu áp lực tiền bạc là một phần lý do, khi bạn sẵn sàng, Ví có thể cùng bạn xem lại các khoản chi từng bước nhỏ.';

/** Một thay đổi hạn mức để tính thử; `percent` khi người dùng nói theo phần trăm. */
type WhatIfChange = { category: string; new_limit?: number; change?: number; percent?: number };

function singleChange(cmd: ReturnType<typeof parseBudgetCommand>): WhatIfChange | null {
  return cmd.ok && cmd.changes.length === 1 ? cmd.changes[0]! : null;
}

/**
 * "Giảm ngân sách ăn uống 36,5%": đổi phần trăm thành số tiền theo ngân sách hiện tại của mục đó (làm tròn 1.000đ).
 * Trước đây câu có phần trăm không đọc được nên rơi về trạng thái mục chi, như thể không đổi gì.
 */
function percentBudgetChange(core: string, ctx: FinanceContext): WhatIfChange | null {
  const p = percentIn(core);
  // Có cả số tiền ("giảm 300k tức 15%") thì để đường đọc lệnh bình thường lấy số tiền
  if (p === null || p <= 0 || extractMoneyAmounts(stripPercents(core)).length > 0) return null;
  const cats = categoriesIn(ctx, core);
  if (cats.length !== 1) return null;
  const c = ctx.categories.find((x) => x.key === cats[0]);
  if (!c || c.limit === null || c.limit <= 0) return null;
  const raise = /\b(tang|them|nang|cong)\b/.test(core) && !/\b(giam|bot|cat|ha)\b/.test(core);
  const amount = Math.round((c.limit * p) / 100 / 1000) * 1000;
  return { category: c.key, change: raise ? amount : -amount, percent: p };
}

/** Câu giả định đổi hạn mức: bỏ "nếu/giả sử…thì sao" rồi đọc như lệnh, tính thử, không tạo đề xuất. Không đọc được → null (agent). */
function budgetWhatIfReply(n: string, ctx: FinanceContext): FastReply | null {
  const core = n
    .replace(/^(neu|gia su|gia dinh|lo nhu)\s+(nhu\s+)?(minh|toi|em)?\s*/, '')
    .replace(/\s*(thi sao|thi the nao|thi ra sao|ra sao|thi con bao nhieu|con bao nhieu)$/, '')
    .trim();
  const ch = percentBudgetChange(core, ctx) ?? singleChange(parseBudgetCommand(core, ctx));
  if (!ch) return null;
  let w: ReturnType<typeof budgetWhatIf>;
  try {
    w = budgetWhatIf(ctx, ch.category, { new_limit: ch.new_limit, change: ch.change });
  } catch {
    return null;
  }
  const { c, newLimit, after, perDay } = w;
  if (newLimit <= 0) {
    return { kind: 'budget_whatif', reply: `Ngân sách ${c.label} hiện là ${formatVND(c.limit ?? 0)}, không giảm được tới mức đó.`, intent: 'financial_query', cards: null };
  }
  const pct = ch.percent !== undefined ? ` ${formatPercent(ch.percent / 100)}, tức` : '';
  const how =
    c.limit === null
      ? `Nếu đặt ngân sách ${c.label} là ${formatVND(newLimit)}`
      : `Nếu ${newLimit < c.limit ? 'giảm' : 'tăng'} ngân sách ${c.label}${pct} ${formatVND(Math.abs(newLimit - c.limit))} (từ ${formatVND(c.limit)} ${newLimit < c.limit ? 'xuống' : 'lên'} ${formatVND(newLimit)})`;
  const res =
    after < 0
      ? `bạn đã chi ${formatVND(c.spent)} nên sẽ vượt ${formatVND(-after)}.`
      : `còn lại ${formatVND(after)}, ${formatVND(perDay)} mỗi ngày trong ${ctx.daysLeft} ngày còn lại.`;
  return {
    kind: 'budget_whatif',
    reply: `${how}: ${res} Đây chỉ là tính thử; muốn đổi thật thì bạn nói lệnh, ví dụ "${newLimit < (c.limit ?? 0) ? 'Giảm' : 'Tăng'} ngân sách ${c.label.toLowerCase()} ${formatVND(Math.abs(newLimit - (c.limit ?? 0)))}".`,
    intent: 'financial_query',
    cards: null,
  };
}

/** "Quán nào gần", "chỗ ăn quanh đây": app không dùng định vị nên nói thật thay vì gợi ý như thể biết chỗ (QC 01/12). */
const NEARBY = /\b(gan (day|nha|minh|toi|em|cho minh|cho toi)|quanh day|xung quanh (day|minh|toi)|loanh quanh day|near me|nearby)\b|\b(quan|quan an|cho an|nha hang|tiem)\b.{0,20}\b(gan|o gan|gan nhat)\b/;

export const NEARBY_REPLY =
  'Ví chưa biết bạn đang ở đâu (ứng dụng không dùng định vị), nên chưa gợi ý được quán gần bạn. Ví có thể gợi ý món hay chỗ ăn vừa túi tiền, ví dụ hỏi "ăn trưa 50k ăn gì?", rồi bạn mở ứng dụng giao đồ ăn để tìm chỗ gần nhất.';

/** Câu từ chối đầu tư/thuế/vay: nói rõ Ví không tư vấn, gợi ý việc Ví làm được với chính số tiền đó. */
export const INVEST_REPLY =
  'Ví chưa tư vấn đầu tư, coin, vàng, chứng khoán, thuế hay khoản vay. Ví có thể giúp bạn xem tháng này còn dư bao nhiêu để dành, tính thử một khoản chi lớn ảnh hưởng ngân sách ra sao, hoặc dự báo chi tới cuối tháng.';

/** Người mới hỏi làm quen: "bắt đầu từ đâu", "dùng thế nào", "hướng dẫn" (QC vòng 5, R5-911). */
const GETTING_STARTED =
  /\b(bat dau tu dau|bat dau the nao|bat dau sao|moi dung|nguoi moi|huong dan( su dung| dung| minh| toi)?|dung (app|ung dung|vi) (the nao|sao)|lam quen|dung the nao|su dung the nao|lam gi truoc)\b/;

export const GETTING_STARTED_REPLY =
  'Chào bạn! Bắt đầu với Ví chỉ 3 bước: 1) Đặt ngân sách cho vài mục chi ở Cài đặt, mục "Ngân sách tháng này"; 2) ghi khoản chi đầu tiên, nhắn cho mình kiểu "cà phê 45k" hoặc bấm nút +; 3) hỏi mình bất cứ lúc nào, ví dụ "tháng này còn bao nhiêu?". Bạn muốn đặt ngân sách trước không?';

function smalltalkReply(n: string): string {
  if (GETTING_STARTED.test(n)) return GETTING_STARTED_REPLY;
  if (GREET.test(n)) return 'Chào bạn! Mình là Ví. Bạn muốn xem tháng này còn bao nhiêu tiền, hay hỏi hôm nay nên chi gì?';
  if (BYE.test(n)) return 'Tạm biệt bạn, hẹn gặp lại nhé!';
  return 'Không có gì! Cần gì cứ hỏi mình nhé.';
}

/**
 * Lệnh đổi ngân sách: đọc được → bản xem trước (hoặc câu báo vì sao không đổi được); không đọc được → null (để agent)
 * hoặc câu gợi ý cách nói khi `agent` tắt.
 */
export function budgetChangeReply(message: string, ctx: FinanceContext, opts: FastReplyOptions = {}): FastReply | null {
  const cmd = parseBudgetCommand(message, ctx);
  if (!cmd.ok && cmd.reply) return { kind: 'budget_change', reply: cmd.reply, intent: 'financial_query', cards: null };
  if (!cmd.ok) return opts.agent ? null : { kind: 'budget_change', reply: BUDGET_COMMAND_HINT, intent: 'financial_query', cards: null };
  try {
    const p = planBudgetChange(ctx, cmd.changes);
    return { kind: 'budget_change', reply: proposalReply(p), intent: 'financial_query', cards: null, budgetChange: p };
  } catch (err) {
    if (!(err instanceof BudgetChangeError)) throw err;
    return { kind: 'budget_change', reply: err.message, intent: 'financial_query', cards: null };
  }
}

/** Tiền nhận / người khác chi: nói rõ vì sao không ghi, không soạn thẻ (QC 02/12 vòng 3: "mẹ vừa cho mình 500k" thành thẻ chi). */
export function notSpendReply(message: string): string {
  return notSpendReason(message) === 'income'
    ? 'Đây là tiền bạn nhận nên mình không ghi thành khoản chi. Ngân sách của Ví chỉ tính tiền bạn tiêu ra. Khi bạn tiêu số tiền này, nhắn cho mình kiểu "cà phê 45k" để mình ghi nhé.'
    : 'Khoản này là tiền của người khác, không phải bạn chi, nên mình không ghi vào chi tiêu của bạn. Nếu bạn có góp tiền hay trả lại cho họ, nhắn cho mình số tiền phần của bạn để mình ghi nhé.';
}

/** Trả lời tất định cho đường nhanh; `null` nếu câu này cần agent. */
export function fastReply(message: string, history: LlmMessage[], ctx: FinanceContext, opts: FastReplyOptions = {}): FastReply | null {
  const kind = routeMessage(message, history, opts);
  const n = normalizeVN(message).replace(/[!?.,…]+$/g, '').trim();
  switch (kind) {
    case 'budget_change':
      return budgetChangeReply(message, ctx, opts);
    case 'budget_whatif':
      return budgetWhatIfReply(n, ctx);
    case 'nearby':
      return { kind, reply: NEARBY_REPLY, intent: 'recommendation_query', cards: null };
    case 'care':
      return { kind, reply: CARE_REPLY, intent: 'out_of_scope', cards: null };
    case 'not_spend':
      return { kind, reply: notSpendReply(message), intent: 'financial_query', cards: null };
    case 'about':
      return { kind, reply: withAddress(aboutReply(message)!, addressOf(message)), intent: 'financial_query', cards: null };
    case 'feeling':
      return { kind, reply: withAddress(feelingReply(feelingOf(message)!, ctx).reply, addressOf(message)), intent: 'financial_query', cards: null };
    case 'pushback':
      return { kind, reply: withAddress(pushbackReply(ctx, message).reply, addressOf(message)), intent: 'financial_query', cards: null };
    case 'advice':
      return adviceFast(ctx, message, lastAssistant(history));
    case 'why':
      return { kind, reply: withAddress(whyReply(ctx, lastAssistant(history)).reply, addressOf(message)), intent: 'financial_query', cards: null };
    case 'savings':
      return savingsFast(ctx, message);
    case 'tips':
      return { kind, reply: withAddress(tipsReply(ctx).reply, addressOf(message)), intent: 'financial_query', cards: null };
    case 'split': {
      const r = splitReply(splitAsk(message)!);
      return { kind, reply: r.reply, intent: 'financial_query', cards: null, splitDraft: r.draft };
    }
    case 'smalltalk':
      return { kind, reply: smalltalkReply(n), intent: 'out_of_scope', cards: null };
    case 'write_action': {
      const action = WRITE_RULES.find((r) => r.re.test(n))!.action;
      return { kind, reply: APP_ACTION_REPLIES[action], intent: 'financial_query', cards: null };
    }
    case 'meal_plan': {
      const r = mealPlanReply(ctx, message);
      return { kind, reply: r.reply, intent: 'recommendation_query', cards: r.cards.length > 0 ? r.cards : null, ...(r.suggestions ? { suggestions: r.suggestions } : {}) };
    }
    case 'recommendation': {
      const h = classifyHeuristic(message);
      const r = recommendationReply(ctx, { ...h, source: 'heuristic' }, message);
      return { kind, reply: r.reply, intent: 'recommendation_query', cards: r.cards.length > 0 ? r.cards : null };
    }
    case 'out_of_scope':
      return { kind, reply: INVEST.test(n) ? INVEST_REPLY : OUT_OF_SCOPE_REPLY, intent: 'out_of_scope', cards: null };
    default:
      return null;
  }
}

/**
 * "Giờ nên làm gì": một việc nên làm ngay (everyday.adviceReply). Mục đang vượt và có mục còn dư thì soạn luôn bảng
 * chuyển hạn mức để người dùng bấm Xác nhận hoặc trả lời "đồng ý" (QC 01/12: AG-005 rồi AG-007), khỏi phải gõ lại lệnh.
 */
export function adviceFast(ctx: FinanceContext, message: string, previous: string | null = null): FastReply {
  const term = addressOf(message);
  // Lượt trước vừa tính thử "mua áo 400k thì Mua sắm sẽ vượt 150.000đ": việc nên làm là bù đúng phần đó
  const whatIf = previous ? /(?:danh mục\s+)?([\p{Lu}][\p{L}& ]{1,30}?)\s+sẽ vượt\s+([\d.]+)đ/u.exec(previous) : null;
  const wiCat = whatIf ? ctx.categories.find((c) => c.limit !== null && c.label.toLowerCase() === whatIf[1]!.trim().toLowerCase()) : undefined;
  if (whatIf && wiCat) {
    const need = Number(whatIf[2]!.replace(/\./g, ''));
    const from = ctx.categories
      .filter((c) => c.key !== wiCat.key && !isFixedCost(c.key) && c.limit !== null && (c.remaining ?? 0) >= need)
      .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0];
    if (from && need > 0) {
      try {
        const p = planBudgetChange(ctx, [
          { category: from.key, change: -need },
          { category: wiCat.key, change: need },
        ]);
        const reply = `Để chi khoản đó mà ${wiCat.label} không vượt, bạn cần thêm ${formatVND(need)}. Mình chuyển từ ${from.label} (còn dư ${formatVND(from.remaining ?? 0)}) nhé. Bạn bấm Xác nhận trên bảng (hoặc trả lời "đồng ý"), hoặc bỏ qua nếu chưa mua.`;
        return { kind: 'advice', reply: withAddress(reply, term), intent: 'financial_query', cards: null, budgetChange: p };
      } catch (err) {
        if (!(err instanceof BudgetChangeError)) throw err;
      }
    }
  }
  const base = adviceReply(ctx);
  const over = ctx.categories.filter((c) => c.limit !== null && (c.remaining ?? 0) < 0).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))[0];
  const src = over
    ? ctx.categories
        .filter((c) => c.key !== over.key && !isFixedCost(c.key) && c.limit !== null && (c.remaining ?? 0) > 0)
        .sort((a, b) => (b.remaining ?? 0) - (a.remaining ?? 0))[0]
    : undefined;
  if (over && src) {
    const move = Math.min(-(over.remaining ?? 0), src.remaining ?? 0);
    try {
      const p = planBudgetChange(ctx, [
        { category: src.key, change: -move },
        { category: over.key, change: move },
      ]);
      const reply = `${over.label} đang vượt ${formatVND(-(over.remaining ?? 0))}. Cách nhanh nhất là lấy bớt từ ${src.label} (còn dư ${formatVND(src.remaining ?? 0)}). ${proposalReply(p)}`;
      return { kind: 'advice', reply: withAddress(reply, term), intent: 'financial_query', cards: null, budgetChange: p };
    } catch (err) {
      if (!(err instanceof BudgetChangeError)) throw err;
    }
  }
  return { kind: 'advice', reply: withAddress(base.reply, term), intent: 'financial_query', cards: null };
}

/**
 * Mục tiêu để dành: một phương án (cắt từ mục dự phòng trước, không được thì chia đều), nói gọn và soạn bảng xem trước
 * để áp dụng. Trong kỳ này thì chỉ cắt từ phần còn lại, không hạ hạn mức xuống dưới số đã chi.
 */
export function savingsFast(ctx: FinanceContext, message: string): FastReply {
  const ask = savingsAsk(message)!;
  const term = addressOf(message);
  // "Không muốn cắt giải trí", "đừng đụng ăn uống", "trừ di chuyển ra": giữ nguyên các mục đó (QC 02/12 vòng 5: trước đây
  // vẫn cắt Giải trí). Người dùng chọn, Ví tôn trọng và tìm cách khác.
  const n = normalizeVN(message);
  const keep = new Set<string>();
  for (const m of n.matchAll(/\b(?:khong muon|khong the|khong|dung|chua muon|khong duoc)\s+(?:cat|bot|giam|dung|dong|dung vao|dong vao|cham)\s+(?:vao\s+|toi\s+|den\s+)?(?:muc\s+)?([a-z ]{2,30}?)(?=[,.;!?]|\s+(?:nua|dau|nhe|con|thi|ma|duoc|nhung|de)\b|$)|\b(?:tru|ngoai|giu nguyen|giu)\s+(?:muc\s+)?([a-z ]{2,30}?)(?=[,.;!?]|\s+(?:ra|nhe|con|thi|ma|nhung|de)\b|$)/g)) {
    for (const k of categoriesIn(ctx, (m[1] ?? m[2] ?? '').trim())) keep.add(k);
  }
  const cats = ctx.categories
    .filter((c) => c.limit !== null && c.limit > 0 && !keep.has(c.key))
    .map((c) => ({ key: c.key, label: c.label, priority: c.priority, limit: ask.current ? Math.max(0, c.remaining ?? 0) : c.limit!, avgSpent: c.spent }));
  const keptNote = keep.size > 0 ? `Giữ nguyên ${[...keep].map((k) => ctx.categories.find((c) => c.key === k)?.label ?? k).join(' và ')} như bạn muốn. ` : '';
  const plan = planSavings(ask.amount, ask.months, cats);
  const opt = plan.options.find((o) => o.id === 'low_priority_first' && o.feasible) ?? plan.options.find((o) => o.id === 'proportional' && o.feasible);
  const when = ask.current ? 'trong tháng này' : ask.months === 1 ? 'trong tháng tới' : `trong ${ask.months} tháng (mỗi tháng ${formatVND(plan.perMonth)})`;
  if (!opt || opt.cuts.length === 0) {
    const most = plan.options.reduce((m, o) => Math.max(m, o.monthlySaving), 0);
    const reply = keptNote + (ask.current
      ? `Để dành ${formatVND(ask.amount)} ${when} thì chưa đủ: phần chi linh hoạt còn lại chỉ bớt được ${formatVND(most)} mà vẫn đủ sống. Bạn thử đặt mục tiêu ${formatVND(most)}, hoặc để dành ${formatVND(ask.amount)} trong 2 tháng nhé?`
      : `Để dành ${formatVND(ask.amount)} ${when} thì mỗi tháng chỉ bớt được ${formatVND(most)} mà vẫn đủ sống. Bạn thử kéo dài thêm vài tháng nhé?`);
    return { kind: 'savings', reply: withAddress(reply, term), intent: 'financial_query', cards: null };
  }
  // Ít mục nhất có thể (QC bắt bẻ AG-031: 4 mục, 47 từ là quá dài): mỗi mục bớt tối đa nửa phần còn lại, mục còn nhiều trước
  const room = (c: (typeof cats)[number]) => Math.floor((c.limit * 0.5) / 1000) * 1000;
  const short: { key: (typeof cats)[number]['key']; label: string; cut: number }[] = [];
  let need = plan.perMonth;
  for (const c of cats.filter((x) => !isFixedCost(x.key) && room(x) > 0).sort((a, b) => room(b) - room(a))) {
    if (need <= 0) break;
    const cut = Math.min(need, room(c));
    short.push({ key: c.key, label: c.label, cut });
    need -= cut;
  }
  const chosen = need <= 0 && short.length < opt.cuts.length ? short : opt.cuts;
  const cuts = chosen.map((x) => `${formatVND(x.cut)} ở ${x.label}`);
  const list = cuts.length > 1 ? `${cuts.slice(0, -1).join(', ')} và ${cuts.at(-1)}` : cuts[0]!;
  const head = `${keptNote}Để dành ${formatVND(ask.amount)} ${when}, cách nhẹ nhất là bớt ${list}.`;
  if (!ask.current) {
    return { kind: 'savings', reply: withAddress(`${head} Đầu tháng sau bạn nhắn mình hạ ngân sách các mục này, mình cho xem trước rồi bạn xác nhận.`, term), intent: 'financial_query', cards: null };
  }
  try {
    const p = planBudgetChange(ctx, chosen.map((x) => ({ category: x.key, change: -x.cut })));
    return { kind: 'savings', reply: withAddress(`${head} Bạn xem bảng bên dưới rồi bấm Xác nhận để giữ lại khoản này.`, term), intent: 'financial_query', cards: null, budgetChange: p };
  } catch (err) {
    if (!(err instanceof BudgetChangeError)) throw err;
    return { kind: 'savings', reply: withAddress(head, term), intent: 'financial_query', cards: null };
  }
}
