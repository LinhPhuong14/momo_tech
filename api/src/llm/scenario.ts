import { z } from 'zod';
import { compensationPlan, formatVND, totalCutPlan, type CompensationPlan, type ScenarioExplainRequest, type SimScenario, type TotalCutPlan } from '@app/shared';
import { outputViolation } from '../agent/policy';
import { percentsIn } from '../lib/percent';
import type { ScenarioContext } from '../services/scenarioParse';
import type { LlmGateway } from './gateway';
import { checkNumbers } from './numberGuard';
import { answerSimQuestion } from './scenarioAnswer';

/**
 * Hai việc model làm cho màn Mô phỏng, đều có đường dự phòng bằng quy tắc/mẫu câu:
 * 1. parseScenarioLlm: câu nói tự nhiên → kịch bản JSON (kiểm bằng zod, kẹp lại ở sanitizeScenario). Lỗi → null.
 * 2. explainScenario: viết lại lời nhận xét do code ghép từ số đã tính; câu trả về phải giữ đúng số tiền và phần trăm
 *    (number guard + kiểm phần trăm) và qua kiểm tra đầu ra; sai → dùng câu mẫu.
 * Không gửi tên, email hay tên nơi chi; chỉ gửi câu người dùng gõ (đã bỏ email, dãy số dài) và số liệu tổng.
 */

export const SCENARIO_TIMEOUT_MS = 3000;
export const EXPLAIN_TIMEOUT_MS = 2500;

const scrub = (s: string) => s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, ' ').replace(/\d{6,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

const Out = z.object({
  catScale: z.record(z.string(), z.number()).optional(),
  weekendScale: z.number().optional(),
  noSpendDays: z.number().optional(),
  limitDelta: z.record(z.string(), z.number()).optional(),
  planned: z.array(z.object({ amount: z.number(), category: z.string(), date: z.string() })).optional(),
  savingsGoal: z.number().optional(),
});

export async function parseScenarioLlm(llm: LlmGateway, text: string, c: ScenarioContext, timeoutMs = SCENARIO_TIMEOUT_MS): Promise<SimScenario | null> {
  if (llm.providerName === 'mock') return null;
  const cats = c.categories.filter((x) => !x.fixed || x.key === 'bills').map((x) => `${x.key} = ${x.label}`).join('; ');
  const system = `Bạn đổi một câu tiếng Việt mô tả "nếu tôi chi tiêu thế này thì sao" thành JSON kịch bản mô phỏng ngân sách.
Hôm nay ${c.today}. Kỳ mô phỏng từ ${c.first} đến ${c.end}. Danh mục: ${cats}.
Chỉ ghi các trường câu nói thật sự nhắc tới:
- catScale: {"<key>": hệ số} ; bớt 20% = 0.8, bớt 36,5% = 0.635 (giữ phần thập phân), tăng 10% = 1.1, bỏ hẳn = 0.
- weekendScale: hệ số chi cuối tuần (vd "cuối tuần nhẹ tay" = 0.7).
- noSpendDays: số ngày không chi mỗi tuần (0-3).
- planned: [{"amount": VND nguyên, "category": "<key>", "date": "YYYY-MM-DD" trong kỳ}] cho khoản định chi; không rõ ngày thì chọn ngày hợp lý trong kỳ.
- savingsGoal: số VND muốn để dành cuối kỳ.
- limitDelta: {"<key>": VND} khi đổi hạn mức (âm là giảm).
"45k" = 45000, "1tr2" = 1200000. Không bịa ý không có trong câu. Câu chỉ hỏi giải thích hay hỏi lại kết quả (không nói thay đổi chi tiêu nào) thì trả {}. Chỉ trả JSON.`;
  try {
    const { data } = await Promise.race([
      llm.completeJson({ tag: 'scenario', tier: 'fast', system, messages: [{ role: 'user', content: scrub(text) }], maxTokens: 300, temperature: 0, mock: () => '{}' }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const p = Out.safeParse(data);
    return p.success ? (p.data as SimScenario) : null;
  } catch {
    return null;
  }
}


/** Câu nhận xét mẫu, ghép từ số đã tính (luôn đúng, dùng khi model lỗi). */
/** Phần chi tiết: đã chi, còn mấy ngày, từng mục so với hạn mức, mục kéo vượt nhiều nhất. */
function detailLines(d: NonNullable<ScenarioExplainRequest['detail']>): string[] {
  const out = [`Từ đầu tháng tới nay bạn đã tiêu ${formatVND(d.spent_so_far)}, còn ${d.days_left} ngày nữa hết tháng.`];
  const rows = d.categories.filter((c) => c.limit !== null && c.limit > 0);
  const fine = rows.filter((c) => c.projected <= c.limit!);
  if (fine.length > 0) out.push(`Mục vẫn đủ tiền: ${fine.map((c) => `${c.label} tiêu ${formatVND(c.projected)} trong ${formatVND(c.limit!)}`).join('; ')}.`);
  return out;
}

const list = (xs: { label: string; amount: number }[]) =>
  xs.map((x) => `${formatVND(x.amount)} ở ${x.label}`).reduce((a, b, i, all) => (i === 0 ? b : i === all.length - 1 ? `${a} và ${b}` : `${a}, ${b}`), '');

/**
 * Câu bù phần vượt. Cả tháng vượt: phải chi ít hơn đúng phần vượt đó, theo ngày, chủ yếu ở mục vượt nhiều nhất (QC vòng 7
 * G3, G11: không lấy ngân sách chưa dùng của mục khác làm số "bớt"). Cả tháng còn trong ngân sách mà vài mục vượt: gợi ý chuyển
 * phần ngân sách chưa dùng (đó mới là chỗ dùng được phần dư). `added`: kịch bản có thêm khoản dự định (G4).
 */
function compensationLines(plan: CompensationPlan, total: TotalCutPlan | null, added: boolean, days: number | null): string[] {
  if (plan.over.length === 0 && !total) return [];
  const out = plan.over.length > 0 ? [`${plan.over.map((o) => `${o.label} sẽ vượt ${formatVND(o.amount)}`).join(', ')}.`] : [];
  if (total) {
    const perDay = days && days > 0 ? `, tức ${formatVND(Math.ceil(total.need / days / 1000) * 1000)} mỗi ngày trong ${days} ngày tới` : '';
    const where = added ? ', hoặc bớt chính khoản vừa thêm' : total.top ? `, chủ yếu ở ${total.top}` : '';
    out.push(`Để cả tháng không vượt, bạn cần chi ít hơn ${formatVND(total.need)}${perDay}${where}.`);
    return out;
  }
  if (plan.cuts.length > 0 && plan.shortfall === 0) out.push(`Cả tháng vẫn trong ngân sách; để từng mục không vượt, bạn có thể chuyển ngân sách chưa dùng: ${list(plan.cuts)}.`);
  return out;
}

/** Danh sách mục để tính cách bù: categories của kịch bản, không có thì lấy từ detail. */
const catsOf = (r: ScenarioExplainRequest) => r.categories ?? r.detail?.categories ?? [];
const planOf = (r: ScenarioExplainRequest): CompensationPlan | null => {
  const cats = catsOf(r);
  return cats.length > 0 ? compensationPlan(cats) : null;
};
const totalOf = (r: ScenarioExplainRequest): TotalCutPlan | null => {
  const cats = catsOf(r);
  return cats.length > 0 ? totalCutPlan(cats, r.scenario.endBalance) : null;
};
/** Mô tả khoản dự định ("Mua sắm 2.000.000đ ngày 09/12"): kịch bản có thêm khoản chi. */
const addsItem = (c: string) => /\d\.?\d*đ ngày \d\d\/\d\d/.test(c);
/** Chỉ đổi ngân sách ("Ngân sách Ăn uống +300.000đ"; bản web cũ ghi "Hạn mức"), chi tiêu không đổi. */
const budgetOnly = (cs: string[]) => cs.length > 0 && cs.every((c) => /^(Ngân sách|Hạn mức) /.test(c));

/**
 * Câu nhận xét kịch bản, viết cho người không rành tài chính (Linh 02/12: "học sinh 15 tuổi đọc cũng hiểu"): câu ngắn, có số,
 * không nói xác suất hay "khả năng". Nếu kịch bản làm một mục vượt, nói mục nào nên bớt và bớt bao nhiêu.
 */
export function explainDraft(r: ScenarioExplainRequest): string {
  const parts: string[] = [];
  const what = r.changes.length ? `Nếu làm theo thay đổi bạn chọn (${r.changes.slice(0, 6).join(', ')})` : 'Nếu bạn tiêu như hiện tại';
  parts.push(`${what}, tới cuối tháng bạn sẽ tiêu tổng cộng ${formatVND(r.scenario.projected)}.`);
  const b = r.scenario.endBalance;
  const b0 = r.base.endBalance;
  if (b !== null) {
    parts.push(b >= 0 ? `Như vậy bạn vẫn còn dư ${formatVND(b)} so với ngân sách.` : `Như vậy bạn tiêu quá ngân sách ${formatVND(-b)}.`);
    const diff = b0 !== null && r.changes.length ? b - b0 : 0;
    // Chỉ đổi ngân sách: chi tiêu không đổi, chỉ phần vượt/dư đổi theo (QC vòng 7 S14: từng nói "giữ lại được thêm 300.000đ")
    if (diff !== 0 && budgetOnly(r.changes)) parts.push(`Chi tiêu không đổi; ngân sách ${diff > 0 ? 'lớn hơn' : 'nhỏ hơn'} nên ${b < 0 ? `phần vượt ${diff > 0 ? 'ít hơn' : 'nhiều hơn'}` : `phần dư ${diff > 0 ? 'nhiều hơn' : 'ít hơn'}`} ${formatVND(Math.abs(diff))}.`);
    else if (diff !== 0) {
      // So chi tiêu với chi tiêu (không lẫn phần ngân sách đổi cùng lúc, QC vòng 7 G4)
      const spend = r.scenario.projected - r.base.projected;
      if (spend < 0) parts.push(`So với tiêu như bây giờ, bạn giữ lại được thêm ${formatVND(-spend)}.`);
      else if (spend > 0) parts.push(`So với tiêu như bây giờ, bạn tiêu nhiều hơn ${formatVND(spend)}.`);
    }
  }
  const g = r.scenario.goal;
  // "tiêu ít hơn 95.000đ" dễ hiểu thành tiêu dưới 95.000đ; nói rõ là chi ít đi so với nhịp hiện tại, và nói thẳng khi khó (QC vòng 7, S13)
  if (g)
    parts.push(
      g.cutPerDay > 0
        ? `${g.reachProb < 0.2 ? 'Khó' : 'Làm được nếu cố'}: muốn để dành ${formatVND(g.target)}, mỗi ngày bạn phải chi ít đi ${formatVND(g.cutPerDay)} so với nhịp hiện tại.`
        : `Giữ như vậy là đủ để dành ${formatVND(g.target)}.`,
    );
  if (r.detail) parts.push(...detailLines(r.detail));
  const plan = planOf(r);
  if (plan) parts.push(...compensationLines(plan, totalOf(r), r.changes.some(addsItem), r.detail?.days_left ?? r.days_left ?? null));
  return parts.join(' ');
}

function amountsOf(r: ScenarioExplainRequest): number[] {
  const o = [r.base, r.scenario];
  const xs = o.flatMap((x) => [x.projected, x.endBalance ?? 0, Math.abs(x.endBalance ?? 0), x.goal?.target ?? 0, x.goal?.cutPerDay ?? 0]);
  if (r.base.endBalance !== null && r.scenario.endBalance !== null) xs.push(Math.abs(r.scenario.endBalance - r.base.endBalance));
  xs.push(Math.abs(r.scenario.projected - r.base.projected));
  if (r.detail) {
    xs.push(r.detail.spent_so_far, r.detail.days_left);
    for (const c of r.detail.categories) xs.push(c.projected, c.limit ?? 0, Math.abs(c.projected - (c.limit ?? 0)));
  }
  const plan = planOf(r);
  if (plan) xs.push(...plan.over.map((o) => o.amount), ...plan.cuts.map((c) => c.amount), plan.shortfall);
  const total = totalOf(r);
  if (total) {
    xs.push(total.need);
    const days = r.detail?.days_left ?? r.days_left;
    if (days) xs.push(Math.ceil(total.need / days / 1000) * 1000, days);
  }
  // Số tiền nằm trong mô tả thay đổi (khoản sắp chi, hạn mức, để dành).
  for (const c of r.changes) for (const m of c.matchAll(/(\d{1,3}(?:\.\d{3})+)đ/g)) xs.push(Number(m[1]!.replace(/\./g, '')));
  return xs.filter((x) => x > 0);
}

function percentsOf(r: ScenarioExplainRequest): Set<number> {
  const s = new Set<number>();
  // Chỉ phần trăm người dùng đặt trong thay đổi; câu nhận xét không nói xác suất (Linh 02/12)
  // Phần trăm có thập phân ("Ăn uống −36,5%"): đọc đủ số, không chỉ phần sau dấu phẩy
  for (const c of r.changes) for (const v of percentsIn(c)) s.add(v);
  return s;
}

const cache = new Map<string, string>();

/** Kịch bản vẫn vượt (cuối kỳ âm) thì câu phải nói vượt/thiếu và không khen "khả quan", "ổn"; ngược lại không nói vượt. */
export function toneMatches(text: string, endBalance: number | null): boolean {
  if (endBalance === null) return true;
  const says = /vượt|thiếu|chưa đủ|không đủ|âm/i.test(text);
  if (endBalance < 0) return says && !/khả quan|ổn rồi|rất tốt|tuyệt|an toàn|thoải mái/i.test(text);
  return !/vượt quá ngân sách|sẽ vượt|chưa đủ|không đủ/i.test(text);
}

export async function explainScenario(llm: LlmGateway, r: ScenarioExplainRequest, timeoutMs = EXPLAIN_TIMEOUT_MS): Promise<{ text: string; source: 'llm' | 'template' }> {
  // Câu hỏi cụ thể ("có vượt không", "mục nào vượt"…): trả lời thẳng bằng câu ghép từ số, không qua model (QC vòng 7, G1)
  const answer = answerSimQuestion(r);
  if (answer) return { text: answer, source: 'template' };
  const draft = explainDraft(r);
  // Bản chi tiết là danh sách số theo từng mục: viết lại thành 2 câu sẽ làm mất số, nên trả nguyên câu soạn từ số
  if (llm.providerName === 'mock' || r.detail) return { text: draft, source: 'template' };
  const hit = cache.get(draft);
  if (hit) return { text: hit, source: 'llm' };
  try {
    const res = await Promise.race([
      llm.complete({
        tag: 'scenario-explain',
        tier: 'fast',
        system: `Bạn là Ví, trợ lý ngân sách, xưng "mình", gọi "bạn". Viết lại đoạn nhận xét kịch bản chi tiêu sao cho một học sinh 15 tuổi đọc là hiểu:
- Câu ngắn, từ thường ngày, không thuật ngữ tài chính. Không nói xác suất, "khả năng", "rủi ro" hay phần trăm rủi ro.
- Giữ nguyên mọi số tiền và phần trăm trong đoạn gốc, không thêm số mới, không bỏ câu bớt mục nào bao nhiêu.
- Tối đa 4 câu. Câu cuối là việc nên làm.
- Tiếng Việt, không emoji, không dấu ngoặc kép. Chỉ trả về đoạn đã viết.`,
        messages: [{ role: 'user', content: draft }],
        maxTokens: 160,
        temperature: 0.4,
        mock: () => draft,
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const text = res.text.replace(/[*#`"“”]/g, '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 480) return { text: draft, source: 'template' };
    const okPct = percentsIn(text).every((v) => percentsOf(r).has(v));
    // Không nói xác suất (Linh 02/12): model lỡ viết "khả năng vượt 8%" thì dùng câu mẫu
    if (/khả năng|xác suất|rủi ro/i.test(text)) return { text: draft, source: 'template' };
    // Câu của model phải có số và không được nói tốt khi kịch bản vẫn vượt (QC 02/12: "kết quả thật khả quan" khi vẫn vượt 250.000đ)
    if (!/\d/.test(text) || !toneMatches(text, r.scenario.endBalance)) return { text: draft, source: 'template' };
    if (!okPct || !checkNumbers(text, amountsOf(r)).ok || outputViolation(text, []) !== null) return { text: draft, source: 'template' };
    if (cache.size > 300) cache.clear();
    cache.set(draft, text);
    return { text, source: 'llm' };
  } catch {
    return { text: draft, source: 'template' };
  }
}
