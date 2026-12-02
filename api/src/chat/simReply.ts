import { CATEGORY_LABELS, formatPercent, formatVND, isFixedCost, simSummary, type CategoryKey, type SimScenario, type SimSummary } from '@app/shared';
import type { Repo } from '../data/types';
import { categoryFromText, SIM_FORECAST, SIM_WHATIF } from '../llm/intent';
import { parseMoney } from '../lib/money';
import { percentIn } from '../lib/percent';
import { normalizeVN } from '../lib/text';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { dailyCapIn, itemShareFrom, parseScenarioRules, sanitizeScenario, scenarioClarify, type ScenarioContext } from '../services/scenarioParse';
import { buildSimModel, HISTORY_DAYS } from '../services/spendSim';
import { answerSimQuestion, simQuestionKind } from '../llm/scenarioAnswer';

/**
 * Câu "nếu chi thêm X thì sao" và "dự báo cuối tháng" (QC 30/11: CHAT-whatif, CHAT-forecast): trả lời bằng chính bộ
 * mô phỏng của màn Mô phỏng (`simSummary`), không trả số dư tĩnh. Số liệu do code tính, chạy cả khi không có LLM.
 */
export type SimAsk = 'whatif' | 'forecast' | 'scenario' | 'daily';

/** Đổi nhịp chi theo phần trăm, kèm giọng giả định hoặc hỏi cuối tháng ("nếu bớt ăn uống 36,5% thì sao"). */
const PCT_CHANGE = /\b(giam|bot|cat|tang|them|it hon|nhieu hon|han che)\b/;
const PCT_LEAD = /\b(neu|gia su|gia nhu|lo nhu|trong truong hop)\b|\bthi (sao|the nao|ra sao|con bao nhieu)\b/;

export function detectSimAsk(message: string): SimAsk | null {
  const n = normalizeVN(message);
  // "Nếu mỗi ngày tiêu 100k thì cuối tháng còn bao nhiêu": mức chi mỗi ngày, không phải chi thêm 100k (QC vòng 7, C09)
  if (dailyCapIn(message) !== null && (SIM_FORECAST.test(n) || /\b(neu|gia su)\b|\bthi (sao|con bao nhieu)\b/.test(n))) return 'daily';
  // Trước "dự báo": câu "nếu giảm ăn uống 36,5% thì cuối tháng còn bao nhiêu" trước đây ra dự báo như không đổi gì.
  // Ngân sách/hạn mức theo phần trăm là tính thử hạn mức (router budget_whatif), không phải đổi nhịp chi.
  if (percentIn(n) !== null && PCT_CHANGE.test(n) && !/\b(ngan sach|han muc)\b/.test(n) && (PCT_LEAD.test(n) || SIM_FORECAST.test(n))) return 'scenario';
  // "Nếu bỏ trà sữa thì cuối tháng còn bao nhiêu": bớt một món là tính thử theo kịch bản, không phải dự báo như cũ
  if (!/\d/.test(n) && /^(neu|gia su|gia nhu)\b/.test(n) && /\b(bo|bot|cat|cai|nghi|khong (uong|an|mua|choi) .*nua)\b/.test(n) && (SIM_FORECAST.test(n) || /\bthi sao\b/.test(n))) return 'scenario';
  if (SIM_WHATIF.test(n) && parseMoney(message) !== null) return 'whatif';
  if (SIM_FORECAST.test(n) || FORECAST_ASK.test(n)) return 'forecast';
  return null;
}

/**
 * Câu hỏi về dự báo mà SIM_FORECAST không bắt (QC 02/12 vòng 7, C06 và câu ngày hết kỳ): "mục nào sẽ vượt",
 * "bao giờ hết kỳ ngân sách này", "còn mấy ngày nữa hết tháng".
 */
const FORECAST_ASK =
  /\b(muc nao|nhung muc nao|cai nao)\b.*\b(se vuot|vuot)\b.*\b(cuoi thang|cuoi ky|het thang)\b|\b(muc nao|nhung muc nao)\b.*\bse vuot\b|\b(bao gio|khi nao|ngay nao|hom nao)\b.*\bhet (ky|thang)\b|\bhet (ky|thang)( ngan sach)?( nay)?\b.*\b(bao gio|khi nao|ngay nao|ngay may)\b|\b(con )?(may|bao nhieu) ngay( nua)? (la )?het (ky|thang)\b/;

/** Câu trả lời trước của Ví là dự báo cuối tháng (hay câu trả lời nối tiếp của nó). */
const FORECAST_SAID = /toi het \d\d\/\d\d ban se chi|cuoi thang (ban )?(vuot|chi|con du)|theo nhip (chi )?hien tai|vua ngan sach|\(vuot [\d.]+d\)/;

/**
 * Câu hỏi nối tiếp sau một câu dự báo (QC 02/12 vòng 7, G8): "tại sao", "còn mục nào", "vậy bớt bao nhiêu thì đủ" trước đây
 * bị hỏi lại chung chung hoặc coi là ngoài phạm vi. Câu ngắn, loại câu hỏi về dự báo, và lượt trước của Ví là dự báo.
 */
export function detectSimFollowup(message: string, history: { role: string; content: unknown }[]): SimAsk | null {
  const lastVi = [...history].reverse().find((m) => m.role === 'assistant');
  if (!lastVi || typeof lastVi.content !== 'string' || !FORECAST_SAID.test(normalizeVN(lastVi.content))) return null;
  const n = normalizeVN(message);
  if (n.split(' ').length > 10 || /\d/.test(n)) return null;
  const kind = simQuestionKind(message);
  return kind === 'why' || kind === 'which' || kind === 'cut' || kind === 'left' || kind === 'over' || kind === 'days' ? 'forecast' : null;
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Kịch bản thành cụm động từ cho câu trả lời: "bớt Ăn uống 36,5%", "bớt chi cuối tuần 30%". */
function scenarioPhrases(s: SimScenario, label: (k: string) => string, flexKeys: string[]): string[] {
  const out: string[] = [];
  // Bớt một món ("bỏ trà sữa"): nói món và phần của nó trong mục, không nói "không chi Ăn uống"
  const itemKeys = new Set((s.itemCuts ?? []).map((x) => x.key));
  for (const it of s.itemCuts ?? []) out.push(`${it.cut >= 1 ? 'bỏ' : `bớt ${formatPercent(it.cut)}`} ${it.label.toLowerCase()} (${formatPercent(it.share)} tiền ${label(it.key)} của bạn)`);
  const scales = Object.entries(s.catScale ?? {}).filter(([k, v]) => v !== 1 && !itemKeys.has(k));
  const one = scales[0]?.[1];
  // Cùng một mức cho mọi mục chi ("giảm chi tiêu 20%"): một cụm thay vì kể từng mục
  if (one !== undefined && flexKeys.length > 1 && scales.length === flexKeys.length && scales.every(([, v]) => v === one)) {
    out.push(one === 0 ? 'không chi gì ngoài hóa đơn cố định' : `${one < 1 ? 'bớt' : 'tăng'} chi ${formatPercent(Math.abs(1 - one))} ở mọi mục chi (trừ hóa đơn cố định)`);
  } else {
    for (const [k, v] of scales) out.push(v === 0 ? `không chi ${label(k)}` : v < 1 ? `bớt ${label(k)} ${formatPercent(1 - v)}` : `chi ${label(k)} nhiều hơn ${formatPercent(v - 1)}`);
  }
  if (s.weekendScale !== undefined && s.weekendScale !== 1) {
    out.push(s.weekendScale < 1 ? `bớt chi cuối tuần ${formatPercent(1 - s.weekendScale)}` : `chi cuối tuần nhiều hơn ${formatPercent(s.weekendScale - 1)}`);
  }
  if (s.noSpendDays) out.push(`không chi ${s.noSpendDays} ngày mỗi tuần`);
  for (const p of s.planned ?? []) out.push(`chi thêm ${formatVND(p.amount)} cho ${label(p.category)} ngày ${ddmm(p.date)}`);
  return out;
}

export async function simReply(repo: Repo, userId: string, ask: SimAsk, message: string): Promise<{ reply: string; amounts: number[] }> {
  const today = todayVN();
  const cycle = cycleOf(await repo.getPayday(userId));
  const [budgets, txns] = await Promise.all([repo.listBudgets(userId, cycle.of(today)), repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
  const model = buildSimModel({ userId, today, cycle, budgets, txns, target: 'current' });
  const base = simSummary(model);
  // Mô phỏng so với ngân sách đã trừ hóa đơn cố định: nói rõ phép trừ để không lệch với số ngân sách ở Tổng quan (Linh 02/12)
  const totalBudget = budgets.reduce((t, b) => t + (b.limit ?? 0), 0);
  const fixedBudget = budgets.filter((b) => isFixedCost(b.key)).reduce((t, b) => t + (b.limit ?? 0), 0);
  const budgetNote =
    fixedBudget > 0
      ? `${formatVND(base.flexibleBudget ?? 0)} (tổng ${formatVND(totalBudget)} trừ ${formatVND(fixedBudget)} hóa đơn cố định)`
      : formatVND(base.flexibleBudget ?? 0);
  if (base.flexibleBudget === null) {
    return { reply: 'Bạn chưa đặt ngân sách tháng này nên Ví chưa dự báo được. Đặt ngân sách cho vài mục chi rồi hỏi lại nhé.', amounts: [] };
  }
  // Câu đầu trả lời thẳng "đủ / chưa đủ"; không dùng "ngân sách linh hoạt", "khả năng giữ trong ngân sách" (QC 01/12, AG-010, AG-040)
  const verdict = (s: SimSummary) => {
    const left = s.savingsAmount ?? 0;
    if (left < 0) return `vượt ${formatVND(-left)}`;
    return `còn dư ${formatVND(left)}`;
  };
  // Không nói xác suất (Linh 02/12): đã vượt là vượt, câu trả lời chỉ nêu số tiền

  if (ask === 'forecast') {
    const left = base.savingsAmount ?? 0;
    const flex = base.byCategory.filter((c) => !isFixedCost(c.key));
    const amounts = [base.projectedSpend, base.flexibleBudget, Math.abs(left), base.spentSoFar];
    // Câu hỏi cụ thể ("có vượt không", "mục nào sẽ vượt", "tại sao", "bớt bao nhiêu thì đủ", "bao giờ hết kỳ"): câu đầu là
    // câu trả lời, cùng cách trả lời với màn Mô phỏng (QC 02/12 vòng 7, C05, C06, G8)
    const outcome = { projected: base.projectedSpend, endBalance: base.savingsAmount, overProb: null };
    const answer = answerSimQuestion({
      base: outcome,
      scenario: outcome,
      changes: [],
      detail: { spent_so_far: base.spentSoFar, days_left: base.daysLeft, end: base.periodEnd, categories: flex },
      question: message,
    });
    if (answer && simQuestionKind(message, flex.map((c) => c.label)) !== 'overview') return { reply: answer, amounts };
    // "Dự báo cuối tháng": không mở đầu bằng "Chưa đủ."; câu kết là một việc cụ thể (G9)
    const top = flex.filter((c) => c.limit !== null && c.projected > c.limit).sort((a, b) => b.projected - b.limit! - (a.projected - a.limit!))[0];
    const next = left < 0 && top ? ` Nên bớt ở ${top.label} trước: mục này sẽ vượt ${formatVND(top.projected - top.limit!)}.` : '';
    if (top) amounts.push(top.projected - top.limit!);
    // Mốc "từ đầu tháng" là ngày đầu tháng ngân sách, không phải ngày của khoản cũ nhất trong lịch sử (QC: "từ 15/08" đọc như sai dữ liệu)
    return {
      reply: `Từ đầu tháng (${ddmm(base.periodStart)}) tới nay bạn đã chi ${formatVND(base.spentSoFar)}; theo nhịp chi của bạn, tới hết ${ddmm(base.periodEnd)} bạn sẽ chi ${formatVND(base.projectedSpend)}, ngân sách chi tiêu là ${budgetNote}, tức là ${verdict(base)}.${next}`,
      amounts,
    };
  }

  if (ask === 'daily') {
    const daily = dailyCapIn(message)!;
    const rest = daily * base.daysLeft;
    const total = base.spentSoFar + rest;
    const left = base.flexibleBudget - total;
    const calc = `${base.daysLeft} ngày × ${formatVND(daily)} = ${formatVND(rest)}, cộng ${formatVND(base.spentSoFar)} đã chi là ${formatVND(total)}`;
    return {
      reply: left >= 0 ? `Còn ${formatVND(left)}: ${calc}, trong ngân sách chi tiêu ${budgetNote}.` : `Vẫn vượt ${formatVND(-left)}: ${calc}, quá ngân sách chi tiêu ${budgetNote}.`,
      amounts: [daily, rest, total, Math.abs(left), base.spentSoFar, base.flexibleBudget, base.daysLeft, totalBudget, fixedBudget],
    };
  }

  if (ask === 'scenario') {
    const label = (k: string) => budgets.find((b) => b.key === k)?.label ?? CATEGORY_LABELS[k as keyof typeof CATEGORY_LABELS] ?? k;
    const first = model.future[0]?.date;
    if (!first) {
      return { reply: `Hôm nay là ngày cuối tháng ngân sách (hết ${ddmm(base.periodEnd)}) nên không còn ngày nào để tính thử. Từ mai là tháng mới, bạn hỏi lại để Ví tính cho tháng mới nhé.`, amounts: [] };
    }
    const sc: ScenarioContext = {
      categories: budgets.map((b) => ({ key: b.key, label: b.label, fixed: isFixedCost(b.key), limit: b.limit })),
      today,
      first,
      end: base.periodEnd,
      itemShare: itemShareFrom(txns),
    };
    // "Nếu giảm ngân sách ăn uống 20%": hỏi lại chi ít hơn hay hạ hạn mức (Linh 02/12)
    const clarify = scenarioClarify(message, sc);
    if (clarify) return { reply: `${clarify.question} Nhắn ${clarify.options.map((o) => `"${o.text}"`).join(' hoặc ')} để Ví tính.`, amounts: [] };
    const scen = sanitizeScenario(parseScenarioRules(message, sc), sc);
    const what = scenarioPhrases(scen, label, sc.categories.filter((c) => !c.fixed).map((c) => c.key));
    if (what.length === 0 || scen.savingsGoal || scen.limitDelta) {
      return { reply: 'Bạn muốn bớt mục chi nào, bao nhiêu phần trăm? Ví dụ "nếu bớt ăn uống 20% thì sao" hoặc "cuối tuần bớt 30% thì cuối tháng còn bao nhiêu".', amounts: [] };
    }
    const after = simSummary(model, scen);
    const amounts = [after.projectedSpend, base.projectedSpend, base.flexibleBudget, Math.abs(after.savingsAmount ?? 0), totalBudget, fixedBudget];
    // Mục được đổi (tối đa 2): dự kiến của riêng mục đó trước và sau
    const keys = Object.keys(scen.catScale ?? {});
    const perCat =
      keys.length > 0 && keys.length <= 2
        ? keys
            .map((k) => {
              const b = base.byCategory.find((c) => c.key === k);
              const a = after.byCategory.find((c) => c.key === k);
              if (!a || !b) return '';
              amounts.push(a.projected, b.projected, ...(a.limit !== null ? [a.limit] : []));
              return ` Riêng ${a.label}: dự kiến ${formatVND(a.projected)} thay vì ${formatVND(b.projected)}${a.limit !== null ? `, ngân sách ${formatVND(a.limit)}` : ''}.`;
            })
            .join('')
        : '';
    const from = first === addDays(today, 1) ? 'từ mai' : `từ ${ddmm(first)}`;
    return {
      reply:
        `Nếu ${from} bạn ${what.join(', ')}, tới hết ${ddmm(base.periodEnd)} bạn sẽ chi ${formatVND(after.projectedSpend)} (thay vì ${formatVND(base.projectedSpend)}), ngân sách chi tiêu là ${budgetNote}, tức là ${verdict(after)}.` +
        perCat,
      amounts,
    };
  }

  const amount = parseMoney(message)!;
  const cat: CategoryKey = categoryFromText(normalizeVN(message)) ?? 'shopping';
  // Mô phỏng chỉ nhận khoản dự định từ ngày mai (hôm nay đã tính theo số thật), nên khoản đặt vào "hôm nay" bị bỏ qua và
  // câu trả lời ra "cuối kỳ chi X (thay vì X)". Đặt vào ngày đầu tiên còn mô phỏng; ngày cuối kỳ thì cộng thẳng vào dự báo.
  const when = model.future[0]?.date;
  const withIt: SimSummary = when
    ? simSummary(model, { planned: [{ amount, category: cat, date: when, label: 'Khoản đang tính' }] })
    : { ...base, projectedSpend: base.projectedSpend + amount, savingsAmount: base.savingsAmount === null ? null : base.savingsAmount - amount, keepWithinProb: null };
  const label = CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS] ?? 'Mua sắm';
  return {
    reply:
      `Nếu chi thêm ${formatVND(amount)} cho ${label}, cuối tháng bạn sẽ chi ${formatVND(withIt.projectedSpend)} (thay vì ${formatVND(base.projectedSpend)}), ngân sách chi tiêu là ${budgetNote}, tức là ${verdict(withIt)}.`,
    amounts: [amount, withIt.projectedSpend, base.projectedSpend, Math.abs(withIt.savingsAmount ?? 0), base.flexibleBudget],
  };
}
