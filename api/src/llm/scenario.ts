import { z } from 'zod';
import { formatVND, type ScenarioExplainRequest, type SimScenario } from '@app/shared';
import { outputViolation } from '../agent/policy';
import { percentsIn } from '../lib/percent';
import type { ScenarioContext } from '../services/scenarioParse';
import type { LlmGateway } from './gateway';
import { checkNumbers } from './numberGuard';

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

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Câu nhận xét mẫu, ghép từ số đã tính (luôn đúng, dùng khi model lỗi). */
/** Phần chi tiết: đã chi, còn mấy ngày, từng mục so với hạn mức, mục kéo vượt nhiều nhất. */
function detailLines(d: NonNullable<ScenarioExplainRequest['detail']>): string[] {
  const out = [`Từ đầu tháng tới nay bạn đã chi ${formatVND(d.spent_so_far)}, còn ${d.days_left} ngày nữa hết tháng.`];
  const rows = d.categories.filter((c) => c.limit !== null && c.limit > 0);
  const over = rows.filter((c) => c.projected > c.limit!).sort((a, b) => b.projected - b.limit! - (a.projected - a.limit!));
  const fine = rows.filter((c) => c.projected <= c.limit!);
  if (over.length > 0) out.push(`Mục dự kiến vượt: ${over.map((c) => `${c.label} chi ${formatVND(c.projected)} trên ${formatVND(c.limit!)} (vượt ${formatVND(c.projected - c.limit!)})`).join('; ')}.`);
  if (fine.length > 0) out.push(`Mục vẫn trong ngân sách: ${fine.map((c) => `${c.label} ${formatVND(c.projected)} trên ${formatVND(c.limit!)}`).join('; ')}.`);
  if (over[0]) out.push(`Muốn hết vượt, bạn bớt ở ${over[0].label} trước vì mục này lố nhiều nhất.`);
  return out;
}

export function explainDraft(r: ScenarioExplainRequest): string {
  const parts: string[] = [];
  const what = r.changes.length ? `Với kịch bản ${r.changes.slice(0, 3).join(', ')}` : 'Với nhịp chi hiện tại';
  const b = r.scenario.endBalance;
  const b0 = r.base.endBalance;
  if (b !== null) {
    const now = b >= 0 ? `cuối tháng bạn còn ${formatVND(b)}` : `cuối tháng bạn vượt ${formatVND(-b)}`;
    const diff = b0 !== null ? b - b0 : 0;
    // Nói theo số dư cuối kỳ: tốt hơn là "dư thêm", tệ hơn là "hụt thêm" (tránh "vượt X, ít hơn Y" dễ hiểu ngược).
    parts.push(`${what}, ${now}${diff > 0 ? `, dư thêm ${formatVND(diff)} so với giữ nhịp cũ` : diff < 0 ? `, hụt thêm ${formatVND(-diff)} so với giữ nhịp cũ` : ''}.`);
  } else parts.push(`${what}, bạn dự kiến chi ${formatVND(r.scenario.projected)} tới cuối tháng.`);
  const o0 = r.base.overProb;
  const o1 = r.scenario.overProb;
  if (o0 !== null && o1 !== null && pct(o0) !== pct(o1))
    parts.push(o1 < o0 ? `Khả năng vượt ngân sách giảm từ ${pct(o0)} xuống ${pct(o1)}.` : `Khả năng vượt ngân sách tăng từ ${pct(o0)} lên ${pct(o1)}.`);
  else if (o1 !== null) parts.push(`Khả năng vượt ngân sách là ${pct(o1)}.`);
  const g = r.scenario.goal;
  if (g) parts.push(g.cutPerDay > 0 ? `Để dành ${formatVND(g.target)} có khả năng đạt ${pct(g.reachProb)}, cần bớt ${formatVND(g.cutPerDay)} mỗi ngày.` : `Mục tiêu để dành ${formatVND(g.target)} có khả năng đạt ${pct(g.reachProb)}.`);
  if (r.detail) parts.push(...detailLines(r.detail));
  return parts.join(' ');
}

function amountsOf(r: ScenarioExplainRequest): number[] {
  const o = [r.base, r.scenario];
  const xs = o.flatMap((x) => [x.projected, x.endBalance ?? 0, Math.abs(x.endBalance ?? 0), x.goal?.target ?? 0, x.goal?.cutPerDay ?? 0]);
  if (r.base.endBalance !== null && r.scenario.endBalance !== null) xs.push(Math.abs(r.scenario.endBalance - r.base.endBalance));
  if (r.detail) {
    xs.push(r.detail.spent_so_far, r.detail.days_left);
    for (const c of r.detail.categories) xs.push(c.projected, c.limit ?? 0, Math.abs(c.projected - (c.limit ?? 0)));
  }
  // Số tiền nằm trong mô tả thay đổi (khoản sắp chi, hạn mức, để dành).
  for (const c of r.changes) for (const m of c.matchAll(/(\d{1,3}(?:\.\d{3})+)đ/g)) xs.push(Number(m[1]!.replace(/\./g, '')));
  return xs.filter((x) => x > 0);
}

function percentsOf(r: ScenarioExplainRequest): Set<number> {
  const s = new Set<number>();
  for (const x of [r.base, r.scenario]) {
    if (x.overProb !== null) s.add(Math.round(x.overProb * 100));
    if (x.goal) s.add(Math.round(x.goal.reachProb * 100));
  }
  // Phần trăm có thập phân ("Ăn uống −36,5%"): đọc đủ số, không chỉ phần sau dấu phẩy
  for (const c of r.changes) for (const v of percentsIn(c)) s.add(v);
  return s;
}

const cache = new Map<string, string>();

export async function explainScenario(llm: LlmGateway, r: ScenarioExplainRequest, timeoutMs = EXPLAIN_TIMEOUT_MS): Promise<{ text: string; source: 'llm' | 'template' }> {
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
        system: `Bạn là Ví, trợ lý ngân sách. Viết lại đoạn nhận xét kịch bản chi tiêu thành 2 câu ngắn, thân thiện, xưng "bạn":
- Giữ nguyên mọi số tiền và phần trăm trong đoạn gốc, không thêm số mới.
- Câu thứ hai là một gợi ý hành động cụ thể dựa trên các thay đổi (vd chọn ngày mua, nhịn món nào), không có số.
- Tiếng Việt, không emoji, không dấu ngoặc kép. Chỉ trả về đoạn đã viết.`,
        messages: [{ role: 'user', content: draft }],
        maxTokens: 160,
        temperature: 0.4,
        mock: () => draft,
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    const text = res.text.replace(/[*#`"“”]/g, '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 320) return { text: draft, source: 'template' };
    const okPct = percentsIn(text).every((v) => percentsOf(r).has(v));
    if (!okPct || !checkNumbers(text, amountsOf(r)).ok || outputViolation(text, []) !== null) return { text: draft, source: 'template' };
    if (cache.size > 300) cache.clear();
    cache.set(draft, text);
    return { text, source: 'llm' };
  } catch {
    return { text: draft, source: 'template' };
  }
}
