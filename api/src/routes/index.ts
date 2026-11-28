import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { formatVND, type CreateTransactionResponse, type ReallocationSuggestResponse, type SuggestionsResponse } from '@app/shared';
import type { Config } from '../config';
import { handleChat } from '../chat/orchestrator';
import type { SessionStore } from '../chat/session';
import { DEMO_LOGINS, DEMO_PASSWORD } from '../data/seed';
import { EmailTakenError, type Repo, type UserRow } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { firstDayOfMonth, currentMonthVN, monthOf, todayVN, addDays } from '../lib/time';
import { hashPassword, safeEqual, verifyPassword } from '../lib/password';
import { HttpError, requireAuth, signToken, userIdOf } from '../middleware/auth';
import { buildCategoryViews, buildDashboard } from '../services/budget';
import { platformLinks } from '../services/platformLinks';
import { evaluateAlert, suggestReallocation } from '../services/reallocation';
import { recommend } from '../services/recommendation';

export interface Deps {
  cfg: Config;
  repo: Repo;
  llm: LlmGateway;
  sessions: SessionStore;
}

const Month = z.string().regex(/^\d{4}-\d{2}$/);
const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
const Money = z.number().int().positive().max(1_000_000_000);
const Email = z
  .string({ error: 'Email không hợp lệ' })
  .trim()
  .toLowerCase()
  .max(254, 'Email không hợp lệ')
  .pipe(z.email('Email không hợp lệ'));

// Câu chữ theo FLOW 1.2–1.3 (bảng Error cases), web hiện nguyên văn.
const MSG = {
  taken: 'Email này đã được đăng ký. Thử đăng nhập?',
  wrongPassword: 'Email hoặc mật khẩu không đúng',
  noAccount: 'Chưa có tài khoản với email này',
};

export function buildRouter(d: Deps): Router {
  const r = Router();
  const auth = requireAuth(d.cfg.JWT_SECRET, d.cfg.DEMO_MODE);

  async function monthViews(userId: string, month: string) {
    const last = month === currentMonthVN() ? todayVN() : addDays(firstDayOfMonth(nextMonth(month)), -1);
    const [budgets, txns, alerts] = await Promise.all([
      d.repo.listBudgets(userId, month),
      d.repo.listTransactions(userId, firstDayOfMonth(month), last),
      d.repo.listAlerts(userId, month),
    ]);
    return { budgets, txns, alerts, views: buildCategoryViews(budgets, txns, alerts) };
  }

  // ───── Health ─────
  r.get('/health', (_req, res) => {
    res.json({ ok: true, provider: d.llm.providerName, dataSource: d.cfg.DATA_SOURCE, llmUsage: d.llm.usage });
  });

  // ───── Auth demo (T06 của Thắng sẽ thêm login email/password) ─────
  r.post('/auth/demo-login', async (req, res) => {
    if (!d.cfg.DEMO_MODE) throw new HttpError(404, 'not_found', 'Tắt ở chế độ này');
    const { account } = z.object({ account: z.enum(['demo1', 'demo2']) }).parse(req.body);
    const user = await d.repo.getUser(`u_${account}`);
    if (!user) throw new HttpError(404, 'not_found', 'Không có tài khoản demo');
    res.json({ token: signToken(user.id, d.cfg.JWT_SECRET), user: { id: user.id, name: user.name } });
  });

  // ───── Đăng ký / đăng nhập email + mật khẩu (FLOW 1.2–1.3, T06) ─────
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Bạn thử hơi nhiều lần, đợi vài phút rồi thử lại nhé.' } },
  });
  const session = (u: UserRow, hasBudget: boolean) => ({
    token: signToken(u.id, d.cfg.JWT_SECRET),
    user: { id: u.id, name: u.name, email: u.email },
    has_budget: hasBudget,
  });
  const hasBudget = async (userId: string) => (await d.repo.listBudgets(userId, currentMonthVN())).some((b) => (b.limit ?? 0) > 0);

  r.post('/auth/register', authLimiter, async (req, res) => {
    const b = z
      .object({
        name: z.string({ error: 'Vui lòng nhập tên' }).trim().min(1, 'Vui lòng nhập tên').max(80, 'Tên tối đa 80 ký tự'),
        email: Email,
        password: z.string({ error: 'Mật khẩu tối thiểu 6 ký tự' }).min(6, 'Mật khẩu tối thiểu 6 ký tự').max(128, 'Mật khẩu tối đa 128 ký tự'),
      })
      .parse(req.body);
    // Email demo dành cho tài khoản mẫu, không cho đăng ký đè.
    if (Object.hasOwn(DEMO_LOGINS, b.email) || (await d.repo.findUserByEmail(b.email))) throw new HttpError(409, 'email_taken', MSG.taken);
    try {
      const user = await d.repo.createUser({
        id: `u_${randomUUID()}`,
        name: b.name,
        email: b.email,
        passwordHash: await hashPassword(b.password),
        demoTemplate: null,
      });
      res.status(201).json(session(user, false));
    } catch (e) {
      if (e instanceof EmailTakenError) throw new HttpError(409, 'email_taken', MSG.taken);
      throw e;
    }
  });

  r.post('/auth/login', authLimiter, async (req, res) => {
    const b = z
      .object({ email: Email, password: z.string({ error: 'Vui lòng nhập mật khẩu' }).min(1, 'Vui lòng nhập mật khẩu').max(128) })
      .parse(req.body);
    const demo = Object.hasOwn(DEMO_LOGINS, b.email) ? DEMO_LOGINS[b.email] : undefined;
    if (demo && d.cfg.DEMO_MODE) {
      if (!safeEqual(b.password, DEMO_PASSWORD)) throw new HttpError(401, 'wrong_password', MSG.wrongPassword);
      return res.json(session(await d.repo.cloneDemo(demo), true));
    }
    const user = await d.repo.findUserByEmail(b.email);
    if (!user?.passwordHash) throw new HttpError(404, 'no_account', MSG.noAccount);
    if (!(await verifyPassword(b.password, user.passwordHash))) throw new HttpError(401, 'wrong_password', MSG.wrongPassword);
    res.json(session(user, await hasBudget(user.id)));
  });

  // ───── Demo tools (T07) ─────
  r.post('/demo/clone', async (req, res) => {
    if (!d.cfg.DEMO_MODE) throw new HttpError(404, 'not_found', 'Tắt ở chế độ này');
    const { account } = z.object({ account: z.enum(['demo1', 'demo2']) }).parse(req.body);
    const user = await d.repo.cloneDemo(account);
    res.status(201).json({ token: signToken(user.id, d.cfg.JWT_SECRET), user: { id: user.id, name: user.name } });
  });
  r.post('/demo/reset', auth, async (_req, res) => {
    if (!d.cfg.DEMO_MODE) throw new HttpError(404, 'not_found', 'Tắt ở chế độ này');
    await d.repo.resetDemo(userIdOf(res));
    res.json({ ok: true });
  });

  // ───── Dashboard (US-01) ─────
  r.get('/dashboard', auth, async (req, res) => {
    const month = Month.optional().parse(req.query.month) ?? currentMonthVN();
    const { budgets, txns, alerts } = await monthViews(userIdOf(res), month);
    res.json(buildDashboard(month, budgets, txns, alerts));
  });

  // ───── Giao dịch + cảnh báo (US-03 trigger) ─────
  r.post('/transactions', auth, async (req, res) => {
    const userId = userIdOf(res);
    const body = z
      .object({
        amount: Money,
        category: CategoryKeyZ,
        merchant: z.string().max(100).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        description: z.string().max(300).optional(),
      })
      .parse(req.body);
    const date = body.date ?? todayVN();
    const tx = await d.repo.addTransaction({
      userId,
      amount: body.amount,
      category: body.category as never,
      merchant: body.merchant ?? null,
      date,
      description: body.description ?? null,
      isIncome: false,
    });
    const month = monthOf(date);
    const { views, alerts } = await monthViews(userId, month);
    const view = views.find((v) => v.key === body.category);
    const hit = view ? evaluateAlert(view, month, alerts) : null;
    if (hit) await d.repo.addAlert({ ...hit.event, userId, createdAt: new Date().toISOString() });
    const out: CreateTransactionResponse = {
      transaction: { id: tx.id, amount: tx.amount, category: tx.category, date: tx.date },
      alert: hit?.alert ?? null,
    };
    res.status(201).json(out);
  });

  // ───── Tái phân bổ (US-03) ─────
  r.post('/reallocation/suggest', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { exceeded_category } = z.object({ exceeded_category: CategoryKeyZ }).parse(req.body);
    const month = currentMonthVN();
    const { views } = await monthViews(userId, month);
    const s = suggestReallocation(views, exceeded_category as never);
    const last = (await d.repo.listReallocations(userId, 1))[0];
    const out: ReallocationSuggestResponse = {
      exceededCategory: exceeded_category as never,
      excess: s.excess,
      suggestions: s.suggestions,
      noSource: s.noSource,
      lastAppliedAt: last?.appliedAt ?? null,
    };
    res.json(out);
  });

  r.post('/reallocation/apply', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({ from_category: CategoryKeyZ, to_category: CategoryKeyZ, transfer_amount: Money })
      .parse(req.body);
    const month = currentMonthVN();
    const { views } = await monthViews(userId, month);
    const from = views.find((v) => v.key === b.from_category);
    const to = views.find((v) => v.key === b.to_category);
    if (!from || !to || from.limit === null || to.limit === null) {
      throw new HttpError(400, 'invalid_category', 'Danh mục không hợp lệ');
    }
    const excess = Math.max(0, to.spent - to.limit);
    if (excess === 0) throw new HttpError(409, 'not_over', `${to.label} hiện không vượt ngân sách`);
    if ((from.remaining ?? 0) < b.transfer_amount) {
      throw new HttpError(409, 'insufficient', `${from.label} không còn đủ ${formatVND(b.transfer_amount)}`);
    }
    await d.repo.adjustLimit(userId, month, from.key, -b.transfer_amount);
    await d.repo.adjustLimit(userId, month, to.key, b.transfer_amount);
    const rec = await d.repo.addReallocation({
      userId,
      month,
      fromCategory: from.key,
      toCategory: to.key,
      amount: b.transfer_amount,
      appliedAt: new Date().toISOString(),
    });
    await d.repo.setAlertStatus(userId, month, to.key, 'resolved');
    res.json({ ok: true, reallocation: rec });
  });

  r.post('/reallocation/dismiss', auth, async (req, res) => {
    const { category } = z.object({ category: CategoryKeyZ }).parse(req.body);
    await d.repo.setAlertStatus(userIdOf(res), currentMonthVN(), category as never, 'dismissed');
    res.json({ ok: true });
  });

  r.get('/reallocation/history', auth, async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(50).optional().parse(req.query.limit) ?? 10;
    res.json(await d.repo.listReallocations(userIdOf(res), limit));
  });

  // ───── Gợi ý (US-04, màn /suggestions) ─────
  r.get('/suggestions', auth, async (req, res) => {
    const q = z.object({ category: CategoryKeyZ, budget: z.coerce.number().int().min(0) }).parse(req.query);
    const intentType = q.category === 'food' ? 'food' : q.category === 'shopping' ? 'product' : null;
    const rec = intentType ? recommend({ intentType, budget: q.budget }) : { cards: [], message: null };
    const out: SuggestionsResponse = {
      category: q.category as never,
      budget: q.budget,
      cards: rec.cards,
      platformLinks: rec.cards.length === 0 ? platformLinks(q.category, q.budget) : [],
      message: rec.message,
    };
    res.json(out);
  });

  // ───── Chat (US-04 + US-06) ─────
  const chatLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Bạn hỏi hơi nhiều, thử lại sau ít phút nhé.' } },
  });
  r.post('/chat', auth, chatLimiter, async (req, res) => {
    const b = z.object({ message: z.string().trim().min(1).max(500), session_id: z.string().min(1).max(100) }).parse(req.body);
    const out = await handleChat({ repo: d.repo, llm: d.llm, sessions: d.sessions }, userIdOf(res), b.session_id, b.message);
    const { debug, ...body } = out;
    res.json(req.query.debug === '1' && d.cfg.DEMO_MODE ? { ...body, debug } : body);
  });

  return r;
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

