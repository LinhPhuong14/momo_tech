import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY_KEYS,
  isDefaultCategory,
  formatVND,
  isFixedCost,
  type BudgetProposalResponse,
  type CategorizeResponse,
  type CategoryKey,
  type InsightsResponse,
  type ParseTransactionsResponse,
  type SimulateSpendResponse,
  type SpendSimResponse,
  type SimModel,
  type ScenarioParseResponse,
  type ScenarioExplainResponse,
} from '@app/shared';
import type { Config } from '../config';
import type { Repo } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { rewriteInsight } from '../llm/insight';
import { addDays, addMonths, cycleOf, todayVN, type Cycle } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { buildCategoryViews } from '../services/budget';
import { MAX_RECEIPT_BYTES, parseCapture, parseReceipt, RECEIPT_IMAGE, type CaptureEnv } from '../services/capture';
import { categorize } from '../services/categorize';
import { forecastCategories, paceAlert, periodState, pickInsight } from '../services/insights';
import { buildBudgetProposal } from '../services/budgetProposal';
import { simulateSpend } from '../services/simulate';
import { buildSimModel, projectBudgets, HISTORY_DAYS as SIM_HISTORY_DAYS, simulatePeriod } from '../services/spendSim';
import { dailyCapIn, dateAfterPeriod, describeScenario, isEmptyScenario, isSimQuestion, moneyInText, saysCut, saysNextMonth, itemShareFrom, mentionsChange, parseScenarioRules, sanitizeScenario, scenarioClarify, type ScenarioContext } from '../services/scenarioParse';
import { explainScenario, parseScenarioLlm } from '../llm/scenario';
import { simInstallment, simLater } from '../services/simInstallment';
import { matchVouchers } from '../services/vouchers';
import { computeStreak, lookbackDays, lookbackMonths, streakHistory, type StreakInput } from '../services/streak';
import { periodInfo } from '../services/period';

/**
 * Các tính năng trợ lý ngoài khung chat: nhận định Tổng quan, dự báo, thử trước khi chi, gợi ý danh mục, ghi chi bằng
 * lời / ảnh hoá đơn, đề xuất ngân sách kỳ sau. Đều CHỈ ĐỌC hoặc chỉ đề xuất: ghi dữ liệu vẫn qua các endpoint cũ khi người
 * dùng bấm Lưu.
 */
export interface AssistantDeps {
  cfg: Config;
  repo: Repo;
  llm: LlmGateway;
}

const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
const Money = z.number().int().positive().max(1_000_000_000);

/** Cửa sổ lịch sử dùng cho gợi ý danh mục. */
const HISTORY_DAYS = 120;

export function buildAssistantRouter(d: AssistantDeps, auth: RequestHandler): Router {
  const r = Router();
  const cycleFor = async (userId: string): Promise<Cycle> => cycleOf(await d.repo.getPayday(userId));

  async function current(userId: string) {
    const cycle = await cycleFor(userId);
    const today = todayVN();
    const month = cycle.of(today);
    const start = cycle.start(month);
    const [budgets, txns, alerts] = await Promise.all([
      d.repo.listBudgets(userId, month),
      d.repo.listTransactions(userId, start, today),
      d.repo.listAlerts(userId, month),
    ]);
    return { cycle, today, month, start, budgets, txns, views: buildCategoryViews(budgets, txns, alerts) };
  }

  async function streakInput(userId: string, cycle: Cycle, today: string): Promise<StreakInput> {
    const months = lookbackMonths(today, cycle);
    const [txns, override, ...budgets] = await Promise.all([
      d.repo.listTransactions(userId, addDays(today, -lookbackDays()), today),
      d.repo.getDailyGoal(userId),
      ...months.map((m) => d.repo.listBudgets(userId, m)),
    ]);
    return { today, txns, override, cycle, budgets: Object.fromEntries(months.map((m, i) => [m, budgets[i] ?? []])) };
  }

  /** Danh mục người dùng đang có: 6 mặc định + tự tạo của kỳ này. */
  function categoriesOf(budgets: { key: CategoryKey; label: string }[]) {
    return [
      ...DEFAULT_CATEGORY_KEYS.map((key) => ({ key: key as CategoryKey, label: budgets.find((b) => b.key === key)?.label ?? CATEGORY_LABELS[key] })),
      ...budgets.filter((b) => !isDefaultCategory(b.key)).map((b) => ({ key: b.key, label: b.label })),
    ];
  }

  // ───── Tổng quan: nhịp chi, dự báo, nhận định mỗi ngày ─────
  r.get('/insights', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const { cycle, today, month, views, budgets } = await current(userId);
    const state = periodState(views, today, cycle);
    const pace = paceAlert(state);
    const sInput = await streakInput(userId, cycle, today);
    // Dự báo chạy cùng mô phỏng với màn Mô phỏng, cần lịch sử SIM_HISTORY_DAYS ngày. Streak đã tải lookbackDays() ngày nên
    // dùng lại, khỏi thêm một truy vấn mỗi lần mở Tổng quan.
    const histFrom = addDays(today, -SIM_HISTORY_DAYS);
    const histTxns = lookbackDays() >= SIM_HISTORY_DAYS ? sInput.txns.filter((t) => t.date >= histFrom) : await d.repo.listTransactions(userId, histFrom, today);
    const forecast = forecastCategories({ userId, today, cycle, budgets, txns: histTxns, views });
    const history = streakHistory(sInput, 29);
    const byDate = new Map(history.map((h) => [h.date, h]));
    const draft = pickInsight({
      state,
      pace,
      forecast,
      views,
      recentTxns: sInput.txns.filter((t) => t.date >= addDays(today, -14)),
      today,
      spentOn: (dd) => byDate.get(dd)?.spent ?? 0,
      goalOf: (dd) => byDate.get(dd)?.goal ?? null,
    });
    const { amounts, ...rest } = draft ?? { amounts: [] };
    const insight = draft ? await rewriteInsight(d.llm, `${userId}|${today}`, rest as Parameters<typeof rewriteInsight>[2], amounts) : null;
    const body: InsightsResponse = {
      period: periodInfo(cycle, month),
      perDayLeft: state.perDayLeft,
      flexibleRemaining: state.flexibleBudget > 0 ? state.flexibleRemaining : null,
      pace,
      forecast,
      insight,
    };
    res.json(body);
  });

  // ───── Thử trước khi chi ─────
  r.post('/simulate', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ amount: Money, category: CategoryKeyZ }).parse(req.body);
    const { cycle, today, views, budgets } = await current(userId);
    const s = computeStreak(await streakInput(userId, cycle, today));
    const key = b.category as CategoryKey;
    const label = views.find((v) => v.key === key)?.label ?? categoriesOf(budgets).find((c) => c.key === key)?.label ?? key;
    const body: SimulateSpendResponse = simulateSpend({
      views,
      amount: b.amount,
      category: key,
      label,
      daysLeft: cycle.daysLeft(today),
      streak: { count: s.count, dailyGoal: s.today.goal, todaySpent: s.today.spent, metToday: s.today.status === 'met' },
    });
    body.vouchers = matchVouchers({ category: key, today, amount: b.amount, limit: 2 });
    res.json(body);
  });

  // ───── Mô phỏng tới cuối kỳ theo nhịp chi ─────
  r.post('/simulate/period', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({
        planned: z
          .object({ amount: Money, category: CategoryKeyZ, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
          .nullish(),
        target: z.enum(['current', 'next']).default('current'),
      })
      .parse(req.body ?? {});
    const cycle = await cycleFor(userId);
    const today = todayVN();
    const cur = cycle.of(today);
    const key = b.target === 'next' ? cycle.of(addDays(cycle.end(cur), 1)) : cur;
    const first = b.target === 'next' ? cycle.start(key) : addDays(today, 1);
    if (b.planned && (b.planned.date < first || b.planned.date > cycle.end(key))) {
      throw new HttpError(400, 'invalid_date', 'Ngày dự định chi phải nằm trong tháng đang mô phỏng, từ ngày mai trở đi.');
    }
    const [own, txns] = await Promise.all([d.repo.listBudgets(userId, key), d.repo.listTransactions(userId, addDays(today, -SIM_HISTORY_DAYS), today)]);
    // Kỳ tới chưa đặt ngân sách thì tạm dùng ngân sách kỳ này.
    const budgets = own.length > 0 || key === cur ? own : await d.repo.listBudgets(userId, cur);
    const body: SpendSimResponse = simulatePeriod({
      userId,
      today,
      cycle,
      budgets,
      txns,
      target: b.target,
      planned: b.planned ? { amount: b.planned.amount, category: b.planned.category as CategoryKey, date: b.planned.date } : null,
    });
    res.json(body);
  });

  // Mô hình nhịp chi để web tự chạy mô phỏng theo kịch bản (đổi tức thì khi người dùng chỉnh, không gọi lại API).
  r.post('/simulate/model', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ target: z.enum(['current', 'next']).default('current') }).parse(req.body ?? {});
    const cycle = await cycleFor(userId);
    const today = todayVN();
    const cur = cycle.of(today);
    const key = b.target === 'next' ? cycle.of(addDays(cycle.end(cur), 1)) : cur;
    const [own, txns] = await Promise.all([d.repo.listBudgets(userId, key), d.repo.listTransactions(userId, addDays(today, -SIM_HISTORY_DAYS), today)]);
    // Hạn mức theo dòng thời gian: kỳ đã đặt thì dùng đúng kỳ đó; kỳ tới chưa đặt thì ước theo chi thực tế các kỳ trước.
    const projected = own.length > 0 || key === cur ? null : projectBudgets(await d.repo.listBudgets(userId, cur), txns, cycle, today, addDays(today, -SIM_HISTORY_DAYS));
    const budgets = projected ? projected.budgets : own;
    const body: SimModel = {
      ...buildSimModel({ userId, today, cycle, budgets, txns, target: b.target }),
      budgetSource: projected ? 'projected' : 'set',
      budgetNote: projected?.note ?? null,
    };
    res.json(body);
  });

  // Hỏi bằng lời: "bớt ăn uống 20%, mua tai nghe 2 triệu ngày 15" → kịch bản. Model trước, quy tắc dự phòng.
  r.post('/simulate/parse', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ text: z.string().trim().min(1, 'Nói hoặc gõ kịch bản muốn thử nhé.').max(300), target: z.enum(['current', 'next']).default('current') }).parse(req.body);
    const cycle = await cycleFor(userId);
    const today = todayVN();
    const cur = cycle.of(today);
    const key = b.target === 'next' ? cycle.of(addDays(cycle.end(cur), 1)) : cur;
    const own = await d.repo.listBudgets(userId, key);
    const budgets = own.length > 0 || key === cur ? own : await d.repo.listBudgets(userId, cur);
    const sc: ScenarioContext = {
      categories: budgets.map((x) => ({ key: x.key, label: x.label, fixed: isFixedCost(x.key), limit: x.limit })),
      today,
      first: b.target === 'next' ? cycle.start(key) : addDays(today, 1),
      end: cycle.end(key),
      itemShare: itemShareFrom(await d.repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)),
    };
    const question: ScenarioParseResponse = { scenario: {}, understood: [], source: 'rule', intent: 'question' };
    // Trả góp: kỳ đầu ở tháng sau, không phải một khoản trong tháng này (QC vòng 7, G6)
    const nextKey = cycle.of(addDays(cycle.end(cur), 1));
    const nextOwn = b.target === 'next' ? budgets : await d.repo.listBudgets(userId, nextKey);
    const inst = simInstallment(b.text, { today, cycle, target: b.target, nextBudgets: nextOwn.length > 0 ? nextOwn : budgets });
    if (inst && 'answer' in inst) return res.json({ scenario: {}, understood: [], source: 'rule', intent: 'answer', answer: inst.answer } satisfies ScenarioParseResponse);
    if (inst) return res.json({ scenario: sanitizeScenario(inst.scenario, sc), understood: inst.understood, source: 'rule', intent: 'scenario' } satisfies ScenarioParseResponse);
    // Ngày nêu rõ đã sang tháng sau, hay nói "tháng sau": hỏi lại / trả lời, không đổi ngày lặng lẽ (QC vòng 7, G5)
    const later =
      b.target === 'current'
        ? simLater(b.text, {
            late: dateAfterPeriod(b.text, sc, cycle.end(nextKey)),
            nextMonth: saysNextMonth(b.text),
            amount: moneyInText(b.text),
            cut: saysCut(b.text),
            end: sc.end,
            nextStart: cycle.start(nextKey),
            nextBudgets: nextOwn.length > 0 ? nextOwn : budgets,
          })
        : null;
    if (later && 'clarify' in later) return res.json({ scenario: {}, understood: [], source: 'rule', intent: 'clarify', ...later.clarify } satisfies ScenarioParseResponse);
    if (later) return res.json({ scenario: {}, understood: [], source: 'rule', intent: 'answer', answer: later.answer } satisfies ScenarioParseResponse);
    const daily = dailyCapIn(b.text);
    if (daily) return res.json({ scenario: {}, understood: [`Mỗi ngày chi ${formatVND(daily)}`], source: 'rule', intent: 'daily', daily } satisfies ScenarioParseResponse);
    if (isSimQuestion(b.text)) return res.json(question);
    // "Giảm ngân sách ăn uống 20%": chi ít hơn hay hạ hạn mức? Hỏi lại kèm hai lựa chọn (Linh 02/12)
    const clarify = scenarioClarify(b.text, sc);
    if (clarify) return res.json({ scenario: {}, understood: [], source: 'rule', intent: 'clarify', question: clarify.question, options: clarify.options } satisfies ScenarioParseResponse);
    // Quy tắc trước (chắc, có lịch sử món); model chỉ khi quy tắc không đọc ra gì (QC 02/12: model đọc "bỏ trà sữa" thành
    // "Không chi Khác", tự thêm hạn mức −600.000đ)
    const ruleScen = sanitizeScenario(parseScenarioRules(b.text, sc), sc);
    const fromLlm = isEmptyScenario(ruleScen) ? await parseScenarioLlm(d.llm, b.text, sc) : null;
    const llmScen = fromLlm ? sanitizeScenario(fromLlm, sc) : null;
    const useLlm = llmScen !== null && !isEmptyScenario(llmScen);
    const scenario = useLlm ? llmScen : ruleScen;
    // Không đọc ra thay đổi nào và câu cũng không nhắc thay đổi ("biểu đồ này", "tháng sau thì"): trả lời như câu hỏi
    if (isEmptyScenario(scenario) && !mentionsChange(b.text)) return res.json(question);
    const body: ScenarioParseResponse = { scenario, understood: describeScenario(scenario, sc), source: useLlm ? 'llm' : 'rule', intent: 'scenario' };
    res.json(body);
  });

  // Ví nhận xét kịch bản: số do web tính bằng runSim; model chỉ viết lại câu mẫu và bị kiểm số.
  r.post('/simulate/explain', auth, async (req, res) => {
    const Outcome = z.object({
      projected: z.number().int(),
      endBalance: z.number().int().nullable(),
      overProb: z.number().min(0).max(1).nullable(),
      goal: z.object({ target: z.number().int().min(0), reachProb: z.number().min(0).max(1), cutPerDay: z.number().int().min(0) }).nullish(),
    });
    const Detail = z.object({
      spent_so_far: z.number().int().min(0),
      days_left: z.number().int().min(0).max(62),
      end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      categories: z.array(z.object({ label: z.string().trim().min(1).max(40), limit: z.number().int().min(0).nullable(), projected: z.number().int().min(0), spent: z.number().int().min(0).optional() })).max(30),
    });
    const Cats = z.array(z.object({ label: z.string().trim().min(1).max(40), key: z.string().max(40).optional(), limit: z.number().int().min(0).nullable(), projected: z.number().int().min(0), priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() })).max(30);
    const b = z.object({ base: Outcome, scenario: Outcome, changes: z.array(z.string().max(80)).max(12), detail: Detail.optional(), categories: Cats.optional(), question: z.string().trim().max(300).optional(), days_left: z.number().int().min(0).max(62).optional() }).parse(req.body);
    const body: ScenarioExplainResponse = await explainScenario(d.llm, b);
    res.json(body);
  });

  // ───── Gợi ý danh mục ─────
  r.get('/categorize', auth, async (req, res) => {
    const userId = userIdOf(res);
    const q = z
      .object({ merchant: z.string().trim().max(100).optional(), description: z.string().trim().max(200).optional() })
      .parse(req.query);
    const key = (await cycleFor(userId)).current();
    const today = todayVN();
    const [budgets, history] = await Promise.all([d.repo.listBudgets(userId, key), d.repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
    const categories = categoriesOf(budgets);
    const out = await categorize({ merchant: q.merchant, description: q.description, categories, history, llm: d.llm });
    const body: CategorizeResponse = {
      category: out.category,
      label: out.category ? (categories.find((c) => c.key === out.category)?.label ?? null) : null,
      source: out.source,
    };
    res.json(body);
  });

  // ───── Ghi chi bằng lời / ảnh hoá đơn: chỉ đề xuất ─────
  async function captureEnv(userId: string): Promise<CaptureEnv> {
    const cycle = await cycleFor(userId);
    const today = todayVN();
    const month = cycle.of(today);
    const [budgets, history] = await Promise.all([d.repo.listBudgets(userId, month), d.repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
    return { today, periodStart: cycle.start(month), categories: categoriesOf(budgets), history, llm: d.llm };
  }

  r.post('/transactions/parse', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ text: z.string().trim().min(1, 'Nhập khoản chi').max(300, 'Tối đa 300 ký tự') }).parse(req.body);
    const out = await parseCapture(b.text, await captureEnv(userId));
    req.log?.info({ capture: { source: out.source, items: out.items.length } }, 'capture_parse');
    const body: ParseTransactionsResponse = {
      items: out.items,
      source: out.source,
      message: out.notes.length ? out.notes.join(' ') : out.items.length ? null : 'Chưa thấy số tiền nào. Thử như "cà phê 45k, grab 30k hôm qua".',
    };
    res.json(body);
  });

  r.post('/transactions/parse-receipt', auth, express.json({ limit: '6mb' }), async (req, res) => {
    if (!d.cfg.RECEIPT_VISION || d.llm.providerName === 'mock') {
      throw new HttpError(501, 'vision_disabled', 'Chưa bật đọc ảnh hoá đơn. Bạn gõ khoản chi bằng lời nhé.');
    }
    const userId = userIdOf(res);
    const b = z.object({ image: z.string().max(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 64) }).parse(req.body);
    if (!RECEIPT_IMAGE.test(b.image)) throw new HttpError(400, 'invalid_image', 'Ảnh phải là JPG, PNG hoặc WebP, tối đa 4MB');
    let items;
    try {
      items = await parseReceipt(b.image, { ...(await captureEnv(userId)), llm: d.llm });
    } catch {
      throw new HttpError(502, 'vision_failed', 'Chưa đọc được hoá đơn, thử chụp rõ hơn hoặc gõ bằng lời nhé.');
    }
    const body: ParseTransactionsResponse = {
      items,
      source: 'vision',
      message: items.length ? null : 'Không thấy tổng tiền trên ảnh. Thử chụp thẳng, đủ sáng.',
    };
    res.json(body);
  });

  // ───── Đề xuất ngân sách kỳ sau ─────
  r.get('/budget/proposal', auth, async (_req, res) => {
    const body: BudgetProposalResponse = await buildBudgetProposal(d.repo, userIdOf(res));
    res.json(body);
  });

  return r;
}
