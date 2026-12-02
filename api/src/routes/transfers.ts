import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  ACCOUNT_RE,
  ACCOUNT_RULE,
  CATEGORY_LABELS,
  cleanAccount,
  DEFAULT_CATEGORY_KEYS,
  INCOME_LABELS,
  isDefaultCategory,
  isIncomeLabel,
  type CategoryKey,
  type RecentRecipient,
  type TransferCheckResponse,
  type TransferCreateResponse,
  type TransferLabelKey,
  type TransfersRecentResponse,
  type TransferSuggestResponse,
  type TransferView,
} from '@app/shared';
import type { Repo, TransactionRow } from '../data/types';
import { addDays, cycleOf, todayVN } from '../lib/time';
import { HttpError, userIdOf } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { buildCategoryViews } from '../services/budget';
import { BANKS, bankOf } from '../services/bankLink';
import { labelText, suggestLabel } from '../services/labelSuggest';
import { evaluateAlert } from '../services/reallocation';
import { checkAnswers, riskOf } from '../services/scamGuard';
import { matchIncoming } from '../services/splitMatch';
import { llmCategory, stripMerchant } from '../services/categorize';
import type { LlmGateway } from '../llm/gateway';
import { applyIncoming, openDebts } from './splits';

/**
 * Chuyển / nhận tiền MÔ PHỎNG (không có tiền thật đi đâu): gợi ý nhãn trước khi xác nhận, ghi vào sổ khi xác nhận.
 * Người nhận lưu ở cột merchant dạng "TÊN · Ngân hàng •••• 1234" (chỉ 4 số cuối), nên lần sau gợi ý khớp được lịch sử.
 * Khoản thu ghi isIncome = true với nhãn thu (income_*), không tính vào ngân sách chi.
 */
const HISTORY_DAYS = 180;
const LLM_LABEL_TIMEOUT_MS = 1500;
const Money = z.number().int().positive().max(500_000_000);
/** Hạn mức chuyển đi (mô phỏng): tổng các lệnh chuyển trong một ngày. Khoản nhận không giới hạn. */
export const DAILY_OUT_LIMIT = 100_000_000;
/** Giới hạn tốc độ: số lệnh tạo trong một phút cho mỗi người dùng. */
export const MAX_PER_MINUTE = 10;
/** Lệnh giống hệt lệnh trước (cùng người nhận, số tiền, nội dung) trong khoảng này: hỏi lại trước khi ghi. */
export const DUPLICATE_WINDOW_MS = 60_000;
/** Bỏ ký tự điều khiển / vô hình (NUL làm Postgres lỗi 500). */
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '') : v);
/** Số tài khoản dán từ tin nhắn ngân hàng thường có dấu cách, chấm, gạch: tự bỏ. */
const cleanAccountZ = (v: unknown) => (typeof v === 'string' ? cleanAccount(v) : v);
const LabelZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+|income_(salary|repay|refund|gift|other))$/);
const Body = z.object({
  direction: z.enum(['out', 'in']),
  counterparty: z.object({
    name: z.preprocess(clean, z.string().trim().min(1, 'Nhập tên người nhận.').max(60)),
    bankCode: z.string().max(16),
    account: z.preprocess(cleanAccountZ, z.string().regex(ACCOUNT_RE, ACCOUNT_RULE)),
  }),
  amount: Money,
  note: z.preprocess(clean, z.string().trim().max(120)).optional().default(''),
  at: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
});
const KEY_RE = /^(.*) · (.+) •••• (\d{4})$/;

/** Lệnh tạo gần đây của một người dùng (bộ nhớ tiến trình, theo từng app): đủ cho giới hạn tốc độ và cảnh báo trùng của bản demo. */
type Recent = { at: number; sig: string; time: string; blocked?: boolean };
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

function nowHHMM(): string {
  return nowHHMMAt(Date.now());
}
function nowHHMMAt(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

export function transfersRouter(repo: Repo, auth: RequestHandler, llm?: LlmGateway): Router {
  const r = Router();
  const recentByUser = new Map<string, Recent[]>();
  // Sửa mảng tại chỗ (không thay mảng mới): các request đồng thời của cùng người dùng phải thấy chung một danh sách,
  // nếu không lệnh trùng gửi cùng lúc sẽ lọt qua bước chặn trùng.
  const recentOf = (userId: string, now: number): Recent[] => {
    let list = recentByUser.get(userId);
    if (!list) recentByUser.set(userId, (list = []));
    const keep = list.filter((x) => now - x.at < Math.max(60_000, DUPLICATE_WINDOW_MS));
    list.splice(0, list.length, ...keep);
    return list;
  };
  const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Thao tác hơi nhiều, đợi vài phút nhé.' } },
  });

  async function context(userId: string, b: z.infer<typeof Body>) {
    const bank = bankOf(b.counterparty.bankCode);
    if (!bank) throw new HttpError(400, 'unknown_bank', 'Ngân hàng chưa hỗ trợ.');
    const today = todayVN();
    const payday = await repo.getPayday(userId);
    const cycle = cycleOf(payday);
    const [budgets, history] = await Promise.all([repo.listBudgets(userId, cycle.of(today)), repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
    const categories = [
      ...DEFAULT_CATEGORY_KEYS.map((key) => ({ key: key as CategoryKey, label: budgets.find((x) => x.key === key)?.label ?? CATEGORY_LABELS[key] })),
      ...budgets.filter((x) => !isDefaultCategory(x.key)).map((x) => ({ key: x.key, label: x.label })),
    ];
    const name = b.counterparty.name.toUpperCase();
    const counterpartyKey = `${name} · ${bank.shortName} •••• ${b.counterparty.account.slice(-4)}`;
    const time = b.at ?? nowHHMM();
    const risk =
      b.direction === 'out'
        ? riskOf({ amount: b.amount, counterpartyKey, time, note: b.note, history, budgets })
        : ({ level: 'none', score: 0, reasons: [] } as const);
    return { today, payday, cycle, categories, history, name, counterpartyKey, time, risk };
  }

  const view = (t: TransactionRow, categories: { key: CategoryKey; label: string }[]): TransferView => ({
    id: t.id,
    direction: t.isIncome ? 'in' : 'out',
    amount: t.amount,
    counterpartyKey: t.merchant ?? '',
    label: t.category as TransferLabelKey,
    labelText: labelText(t.category as TransferLabelKey, categories),
    date: t.date,
    note: t.description,
  });

  r.post('/transfers/suggest', auth, limiter, async (req, res) => {
    const userId = userIdOf(res);
    const b = Body.parse(req.body);
    const c = await context(userId, b);
    // Khoản nhận: thử đối chiếu với người đang nợ trong khoản chia nhóm (chỉ để gợi ý, chưa đánh dấu).
    let debtMatch: { decision: 'auto' | 'confirm'; reason: string } | null = null;
    if (b.direction === 'in') {
      const m = matchIncoming(await openDebts(repo, userId), { senderName: c.name, amount: b.amount, memo: b.note });
      if (m.debt && m.decision !== 'none')
        debtMatch = { decision: m.decision, reason: `Khớp phần ${m.debt.name} còn nợ ${m.debt.owed.toLocaleString('vi-VN')}đ trong "${m.debt.splitTitle}".` };
    }
    const suggestion = suggestLabel({
      debtMatch,
      direction: b.direction,
      name: c.name,
      counterpartyKey: c.counterpartyKey,
      amount: b.amount,
      note: b.note,
      time: c.time,
      today: c.today,
      payday: c.payday,
      categories: c.categories,
      history: c.history,
    });
    // Không có dấu hiệu nào mà có nội dung: nhờ model đọc nội dung (đã bỏ tên người nhận và dãy số dài).
    if (llm && b.note && suggestion.signals.every((x) => x.kind === 'default')) {
      const options =
        b.direction === 'out' ? c.categories : (Object.entries(INCOME_LABELS) as [string, string][]).map(([key, label]) => ({ key: key as CategoryKey, label }));
      const guess = await llmCategory(llm, stripMerchant(b.note, c.name), options, LLM_LABEL_TIMEOUT_MS);
      if (guess) {
        const labelTextOf = labelText(guess as TransferLabelKey, c.categories);
        suggestion.signals = [{ kind: 'llm', label: guess as TransferLabelKey, labelText: labelTextOf, weight: 1.5, reason: `Ví đọc nội dung "${b.note}" và đoán là khoản ${labelTextOf}.` }];
        suggestion.label = guess as TransferLabelKey;
        suggestion.labelText = labelTextOf;
        suggestion.confidence = 'medium';
        suggestion.score = 1;
        suggestion.alternatives = [];
      }
    }
    const past = c.history.filter((t) => t.merchant === c.counterpartyKey && (b.direction === 'in') === t.isIncome).sort((a, z2) => z2.date.localeCompare(a.date));
    const body: TransferSuggestResponse = {
      suggestion,
      options:
        b.direction === 'out'
          ? c.categories.map((x) => ({ label: x.key, labelText: x.label }))
          : (Object.entries(INCOME_LABELS) as [TransferLabelKey, string][]).map(([label, labelText]) => ({ label, labelText })),
      counterpartyKey: c.counterpartyKey,
      history: past[0] ? { count: past.length, lastDate: past[0].date, lastLabel: labelText(past[0].category as TransferLabelKey, c.categories) } : null,
      risk: { ...c.risk, reasons: [...c.risk.reasons] },
    };
    res.json(body);
  });

  // Ví hỏi nhanh khi khoản chuyển lệch thói quen: xếp câu trả lời vào kịch bản lừa, trả lời cảnh báo soạn sẵn đúng kịch bản.
  const Answers = z.object({
    purpose: z.enum(['family', 'shopping', 'invest', 'job', 'authority', 'account', 'other']),
    guided: z.boolean(),
    secret: z.boolean(),
    text: z.preprocess(clean, z.string().trim().max(300)).optional(),
  });
  r.post('/transfers/check', auth, limiter, async (req, res) => {
    const userId = userIdOf(res);
    const b = Body.extend({ answers: Answers }).parse(req.body);
    const c = await context(userId, b);
    const body: TransferCheckResponse = await checkAnswers(b.answers, c.name, llm);
    req.log?.info({ scamCheck: { level: c.risk.level, verdict: body.verdict, scenario: body.scenario, source: body.source } }, 'scam_check');
    res.json(body);
  });

  r.post('/transfers', auth, limiter, idempotent(repo, 'transfers'), async (req, res) => {
    const userId = userIdOf(res);
    const b = Body.extend({ label: LabelZ, suggested_label: LabelZ.optional(), confirm_duplicate: z.boolean().optional(), risk_checked: z.boolean().optional() }).parse(
      req.body,
    );
    const c = await context(userId, b);
    if (c.risk.level === 'hold' && !b.risk_checked)
      throw new HttpError(409, 'risk_check', 'Khoản này khác hẳn cách bạn thường chuyển. Trả lời nhanh vài câu của Ví trước khi chuyển nhé.');
    if (b.risk_checked && c.risk.level !== 'none') req.log?.info({ scamCheck: { level: c.risk.level, proceeded: true } }, 'scam_check_proceeded');
    const income = b.direction === 'in';
    if (income !== isIncomeLabel(b.label as TransferLabelKey)) throw new HttpError(400, 'invalid_label', income ? 'Khoản nhận cần nhãn thu.' : 'Khoản chuyển cần mục chi.');
    if (!income && !c.categories.some((x) => x.key === b.label)) throw new HttpError(400, 'invalid_label', 'Mục chi không tồn tại.');
    const now = Date.now();
    const recent = recentOf(userId, now);
    // Đếm mọi lần thử (kể cả lệnh bị chặn trùng) để gửi dồn liên tục cũng chạm giới hạn tốc độ.
    if (recent.filter((x) => now - x.at < 60_000).length >= MAX_PER_MINUTE)
      throw new HttpError(429, 'too_many_transfers', `Bạn vừa tạo ${MAX_PER_MINUTE} lệnh trong một phút. Đợi một chút rồi thử lại nhé.`);
    const sig = `${b.direction}|${c.counterpartyKey}|${b.amount}|${b.note}`;
    // Bộ nhớ tiến trình chỉ thấy lệnh trên cùng một instance; trên serverless hai lệnh cách 1 giây có thể rơi vào hai instance
    // (QC bắt bẻ: cả hai đều 201). Đối chiếu thêm với khoản đã ghi trong DB theo thời điểm tạo.
    const stored = c.history.find(
      (t) =>
        t.date === c.today &&
        t.isIncome === income &&
        t.merchant === c.counterpartyKey &&
        t.amount === b.amount &&
        (t.description ?? '') === b.note &&
        t.createdAt !== undefined &&
        now - Date.parse(t.createdAt) < DUPLICATE_WINDOW_MS,
    );
    const dup =
      recent.find((x) => x.sig === sig && !x.blocked && now - x.at < DUPLICATE_WINDOW_MS) ??
      (stored ? { at: Date.parse(stored.createdAt!), sig, time: nowHHMMAt(Date.parse(stored.createdAt!)) } : undefined);
    if (dup && !b.confirm_duplicate) {
      recent.push({ at: now, sig, time: nowHHMM(), blocked: true });
      throw new HttpError(
        409,
        'possible_duplicate',
        `Bạn vừa ${income ? 'ghi khoản nhận' : 'chuyển'} ${vnd(b.amount)} ${income ? 'từ' : 'cho'} ${c.name} lúc ${dup.time}. Có chắc muốn ghi thêm lệnh nữa không?`,
      );
    }
    if (!income) {
      const sentToday = c.history
        .filter((t) => !t.isIncome && t.date === c.today && t.merchant && KEY_RE.test(t.merchant))
        .reduce((sum, t) => sum + t.amount, 0);
      if (sentToday + b.amount > DAILY_OUT_LIMIT) {
        const left = Math.max(0, DAILY_OUT_LIMIT - sentToday);
        throw new HttpError(
          400,
          'daily_limit',
          left > 0
            ? `Ngân sách chuyển mỗi ngày là ${vnd(DAILY_OUT_LIMIT)}. Hôm nay bạn còn chuyển được ${vnd(left)}.`
            : `Hôm nay bạn đã dùng hết hạn mức chuyển ${vnd(DAILY_OUT_LIMIT)}. Mai thử lại nhé.`,
        );
      }
    }
    recent.push({ at: now, sig, time: nowHHMM() });
    const tx = await repo.addTransaction({
      userId,
      amount: b.amount,
      category: b.label as CategoryKey,
      merchant: c.counterpartyKey,
      date: c.today,
      description: b.note || null,
      isIncome: income,
    });
    if (b.suggested_label) req.log?.info({ labelSuggestion: { accepted: b.suggested_label === b.label, direction: b.direction } }, 'label_suggestion');
    // Cảnh báo ngân sách như khi ghi chi thường.
    let alert: TransferCreateResponse['alert'] = null;
    if (!income) {
      const month = c.cycle.of(c.today);
      const [budgets, txns, alerts] = await Promise.all([repo.listBudgets(userId, month), repo.listTransactions(userId, c.cycle.start(month), c.today), repo.listAlerts(userId, month)]);
      const v = buildCategoryViews(budgets, txns, alerts).find((x) => x.key === tx.category);
      const hit = v ? evaluateAlert(v, month, alerts) : null;
      if (hit) {
        await repo.addAlert({ ...hit.event, userId, createdAt: new Date().toISOString() });
        alert = hit.alert;
      }
    }
    const t = labelText(b.label as TransferLabelKey, c.categories);
    const remembered =
      b.suggested_label && b.suggested_label !== b.label ? `Ví sẽ nhớ: lần sau ${income ? 'nhận từ' : 'chuyển cho'} ${c.name} sẽ gợi ý ${t}.` : null;
    // Tiền nhóm trả lại: đối chiếu và tự đánh dấu người đã trả.
    const splitMatch = income && b.label === 'income_repay' ? await applyIncoming(repo, userId, { senderName: c.name, amount: b.amount, memo: b.note }) : null;
    const body: TransferCreateResponse = { transfer: view(tx, c.categories), alert, remembered, splitMatch };
    res.status(201).json(body);
  });

  r.get('/transfers/recent', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const today = todayVN();
    const cycle = cycleOf(await repo.getPayday(userId));
    const [budgets, history] = await Promise.all([repo.listBudgets(userId, cycle.of(today)), repo.listTransactions(userId, addDays(today, -HISTORY_DAYS), today)]);
    const categories = [
      ...DEFAULT_CATEGORY_KEYS.map((key) => ({ key: key as CategoryKey, label: budgets.find((x) => x.key === key)?.label ?? CATEGORY_LABELS[key] })),
      ...budgets.filter((x) => !isDefaultCategory(x.key)).map((x) => ({ key: x.key, label: x.label })),
    ];
    const transfers = history.filter((t) => t.merchant && KEY_RE.test(t.merchant)).sort((a, z2) => z2.date.localeCompare(a.date));
    const byKey = new Map<string, RecentRecipient>();
    for (const t of transfers) {
      if (t.isIncome) continue;
      const m = KEY_RE.exec(t.merchant!)!;
      const cur = byKey.get(t.merchant!);
      if (cur) cur.count++;
      else {
        const bank = BANKS.find((x) => x.shortName === m[2]);
        byKey.set(t.merchant!, {
          counterpartyKey: t.merchant!,
          name: m[1]!,
          bankCode: bank?.code ?? 'VCB',
          bankShort: m[2]!,
          last4: m[3]!,
          count: 1,
          lastLabel: t.category as TransferLabelKey,
          lastLabelText: labelText(t.category as TransferLabelKey, categories),
        });
      }
    }
    const body: TransfersRecentResponse = {
      recipients: [...byKey.values()].slice(0, 8),
      recent: transfers.slice(0, 10).map((t) => view(t, categories)),
    };
    res.json(body);
  });

  return r;
}
