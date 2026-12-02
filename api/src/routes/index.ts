import { buildFinanceContext } from '../chat/context';
import { mealBudget } from '../chat/recommendReply';
import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  CUSTOM_CATEGORY_ICONS,
  DEFAULT_CATEGORY_KEYS,
  CSV_FORMAT_ERROR,
  CSV_MAX_BYTES,
  formatVND,
  isFixedCost,
  parseTransactionsCsv,
  isDefaultCategory,
  type BudgetChangeActionResponse,
  MEMORY_MAX_NOTES,
  type MemoryChangeActionResponse,
  type MemoryListResponse,
  type TxChangeActionResponse,
  type TxChangeEdit,
  type TxChangeUndoResponse,
  type BudgetResponse,
  type CreateTransactionResponse,
  type ImportTransactionsResponse,
  type MeResponse,
  type PaidTodayResponse,
  type DailyReportsResponse,
  type VoiceIntentResponse,
  type StreakTodayTip,
  type ReallocationSuggestResponse,
  type SeedDemoResponse,
  type StreakBadge,
  type StreakBadgeCode,
  type StreakHistoryResponse,
  type StreakResponse,
  type SuggestionsResponse,
  type TransactionsResponse,
  type TransactionView,
  type WeekPlanResponse,
} from '@app/shared';
import type { Config } from '../config';
import { challengeRouter } from './challenge';
import { wrappedRouter } from './wrapped';
import { groupRouter } from './group';
import { bankFeedRouter } from './bankFeed';
import { installmentsRouter, withInstallmentsDue } from './installments';
import { fundsRouter } from './funds';
import { installmentDueIn, installmentNote, prefillWithInstallments } from '../services/installment';
import { banksRouter } from './banks';
import { timelineRouter } from './timeline';
import { transfersRouter } from './transfers';
import { splitsRouter } from './splits';
import { ttsRouter } from './tts';
import type { TtsService } from '../external/tts';
import type pino from 'pino';
import type { ExternalSources } from '../external';
import { handleChat, resolveBudgetChange, resolveMemoryChange, resolveTxChange, undoTxChange } from '../chat/orchestrator';
import type { SessionStore } from '../chat/session';
import { DEMO_LOGINS, DEMO_PASSWORD, sampleTransactions } from '../data/seed';
import { EmailTakenError, type BudgetRow, type Repo, type TransactionPatch, type TransactionRow, type UserRow } from '../data/types';
import type { LlmGateway } from '../llm/gateway';
import { addDays, addMonths, cycleOf, END_OF_MONTH_PAYDAY, previousMonth, todayVN, type Cycle } from '../lib/time';
import { hashPassword, MAX_PASSWORD_BYTES, safeEqual, verifyPassword } from '../lib/password';
import { LoginBackoff } from '../lib/loginBackoff';

/** Hash bcrypt của một chuỗi ngẫu nhiên: so khi email chưa có, để thời gian trả lời giống hệt sai mật khẩu. */
const DUMMY_HASH = '$2b$10$YqApYYi4iVQAPELC1h2V1um02w43h8.XIv1K1hhI0ILIFxbLGp/vu';
import { forgetUser, HttpError, requireAuth, resumableSubject, signToken, userIdOf } from '../middleware/auth';
import { buildCategoryViews, buildDashboard } from '../services/budget';
import { platformLinks } from '../services/platformLinks';
import { matchVouchers } from '../services/vouchers';
import { badgeVouchers } from '../services/badgeVouchers';
import { suggestReallocation } from '../services/reallocation';
import { raiseAlerts } from '../services/alerts';
import { MIN_BUDGET, recommend } from '../services/recommendation';
import { seedDemoGroup } from '../services/demoGroup';
import { catalogRouter } from './catalog';
import { idempotent } from '../middleware/idempotency';
import { buildDailyReports, buildWeekPlan } from '../services/weekPlan';
import { classifyVoice } from '../services/voiceIntent';
import { todayStreakTip } from '../chat/streakReply';
import { LARGE_MIN, LARGE_WINDOW_DAYS, txVersion, unusualAmount } from '../services/txGuards';
import { loadStreakInput } from '../services/dayAllocation';
import { datesOf } from '../lib/timeRange';
import { periodInfo } from '../services/period';
import { buildAssistantRouter } from './assistant';
import { computeStreak, nextMilestone, planReason, streakHistory, streakRecords, type StreakInput } from '../services/streak';

export interface Deps {
  cfg: Config;
  repo: Repo;
  llm: LlmGateway;
  sessions: SessionStore;
  /** Nguồn bên ngoài cho agent (tỷ giá, tìm kiếm web); thiếu → agent không có các tool đó. */
  ext?: ExternalSources;
  /** Giọng đọc tiếng Việt ở máy chủ; null = tắt. */
  tts?: TtsService | null;
  log?: pino.Logger;
}

/** YYYY-MM với tháng 01 đến 12 ("2026-13", "2026-00" trả 400, không lọt xuống tầng tính ngày rồi 500). */
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng không hợp lệ (định dạng YYYY-MM, tháng 01 đến 12)');
const CategoryKeyZ = z.string().regex(/^(food|transport|shopping|entertainment|bills|other|custom_[a-z0-9_-]+)$/);
const Money = z.number().int().positive().max(1_000_000_000);
const Email = z
  .string({ error: 'Email không hợp lệ' })
  .trim()
  .toLowerCase()
  .max(254, 'Email không hợp lệ')
  .pipe(z.email('Email không hợp lệ'));

/** Câu cho danh mục không có danh sách gợi ý (chỉ Ăn uống và Mua sắm có dữ liệu tuyển). */
const NO_DATASET_MESSAGE: Record<string, string> = {
  transport: 'Ví chưa có danh sách gợi ý cho Di chuyển, ưu đãi MoMo (nếu có) nằm bên dưới.',
  entertainment: 'Ví chưa có danh sách gợi ý cho Giải trí, ưu đãi MoMo (nếu có) nằm bên dưới.',
  bills: 'Hóa đơn & Tiện ích là hóa đơn cố định nên Ví không gợi ý mua thêm. Thanh toán hóa đơn qua MoMo để không trễ hạn và nhận ưu đãi nếu có.',
  other: 'Ví chưa có danh sách gợi ý cho mục chi này. Gợi ý quán ăn và đồ dùng vừa túi tiền có ở Ăn uống và Mua sắm.',
};

const BUDGET_LIMIT_MIN = 10_000;
const BUDGET_LIMIT_MAX = 1_000_000_000;

/** Nhập CSV được giao dịch từ đầu tháng này lùi 12 tháng (bằng khoảng xem lại của Tổng quan) tới hôm nay. */
const IMPORT_MONTHS_BACK = 12;

// Câu chữ theo FLOW 1.2–1.3 (bảng Error cases), web hiện nguyên văn.
const MSG = {
  // Không xác nhận email đã có tài khoản (QC 01/12). Chặn dò hẳn cần xác minh qua email (docs/DECISIONS.md, Hướng production)
  taken: 'Không tạo được tài khoản với email này. Nếu bạn đã có tài khoản, hãy đăng nhập hoặc dùng email khác.',
  invalid: 'Email hoặc mật khẩu chưa đúng.',
};

/** Hoàn tác chuyển hạn mức được trong ngần này sau khi áp dụng. */
export const REALLOC_UNDO_MS = 30 * 60 * 1000;

/** Bỏ ký tự điều khiển (NUL, xuống dòng ẩn, ký tự định dạng): Postgres từ chối NUL nên trước đây trả 500 (QC 02/12 vòng 2, B). */
const noControl = (v: unknown) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '') : v);
const TxBody = z.object({
  amount: Money,
  category: CategoryKeyZ,
  merchant: z.preprocess(noControl, z.string().trim().max(100, 'Tên nơi tối đa 100 ký tự')).optional(),
  date: z.iso.date('Ngày không hợp lệ').optional(),
  description: z.preprocess(noControl, z.string().trim().max(200, 'Ghi chú tối đa 200 ký tự')).optional(),
  suggested_category: CategoryKeyZ.optional(),
  /** Người dùng đã xác nhận khoản lớn bất thường (409 unusual_amount). */
  confirm_large: z.boolean().optional(),
})
  // Trường lạ (vd "note") trước đây bị bỏ qua im lặng mà vẫn 201, người gọi tưởng đã lưu (QC bắt bẻ): báo lỗi rõ
  .strict();

/**
 * Ghi bù được vài ngày cuối kỳ trước (QC 01/12 S20: sáng 01/12 không ghi được khoản quên của 30/11). Khoản đó vẫn thuộc
 * kỳ trước theo ngày của nó; xa hơn thì kỳ đã qua chỉ để xem (FLOW 2.3).
 */
export const BACKFILL_DAYS = 3;

/** Ngày sớm nhất còn ghi / sửa được: BACKFILL_DAYS ngày trước đầu kỳ này. */
export function earliestEditable(cycle: Cycle, today = todayVN()): string {
  return addDays(cycle.start(cycle.of(today)), -BACKFILL_DAYS);
}

/** Ngày tương lai chưa chi, ngày trước `earliestEditable` → không ghi / sửa được. `{from}` trong câu = ngày sớm nhất. */
function assertEditableDate(date: string, message: string, cycle: Cycle) {
  const today = todayVN();
  const from = earliestEditable(cycle, today);
  const text = message.replace('{from}', `${from.slice(8, 10)}/${from.slice(5, 7)}`);
  if (date > today || date < from) throw new HttpError(400, 'invalid_date', text);
}

export function buildRouter(d: Deps): Router {
  const r = Router();
  // Sau khi đăng nhập: ghi các kỳ trả góp đã tới hạn (tính lúc đọc, không cron)
  const auth = withInstallmentsDue(requireAuth(d.cfg.JWT_SECRET, d.cfg.DEMO_MODE, async (id) => (await d.repo.getUser(id)) !== null), d.repo);

  /** Kỳ ngân sách của user theo ngày lương (payday 1 = tháng dương lịch). */
  const cycleFor = async (userId: string): Promise<Cycle> => cycleOf(await d.repo.getPayday(userId));

  async function monthViews(userId: string, month: string, cycle?: Cycle) {
    const c = cycle ?? (await cycleFor(userId));
    const last = month === c.current() ? todayVN() : c.end(month);
    const [budgets, txns, alerts] = await Promise.all([
      d.repo.listBudgets(userId, month),
      d.repo.listTransactions(userId, c.start(month), last),
      d.repo.listAlerts(userId, month),
    ]);
    return { budgets, txns, alerts, views: buildCategoryViews(budgets, txns, alerts) };
  }

  /** Nhóm mẫu là phần phụ của demo: lỗi thì vẫn cho vào app, chỉ thiếu nhóm. */
  async function withDemoGroup(user: UserRow) {
    try {
      await seedDemoGroup(d.repo, user, todayVN());
    } catch (e) {
      console.error('[demo] seed group failed', e);
    }
  }
  // Mỗi lần tạo bản demo ghi cả tài khoản và lịch sử vào DB: giới hạn theo IP để không bị tạo hàng loạt
  const cloneHits = new Map<string, number[]>();
  function limitDemoClone(ip: string) {
    const max = d.cfg.DEMO_CLONE_PER_10MIN;
    if (!max) return;
    const now = Date.now();
    const list = (cloneHits.get(ip) ?? []).filter((t) => now - t < 600_000);
    if (list.length >= max) {
      const wait = Math.ceil((list[0]! + 600_000 - now) / 60_000);
      throw new HttpError(429, 'demo_rate_limited', `Bạn đã mở bản thử ${max} lần trong 10 phút. Đợi ${wait} phút rồi thử lại, hoặc dùng tiếp bản thử đang mở.`);
    }
    list.push(now);
    cloneHits.set(ip, list);
    if (cloneHits.size > 10_000) cloneHits.clear();
  }
  async function demoClone(template: 'demo1' | 'demo2') {
    const user = await d.repo.cloneDemo(template);
    await withDemoGroup(user);
    return user;
  }

  /**
   * Bản thử người dùng đã mở trước đó trên máy này (web gửi lại token cũ): còn tồn tại và đúng mẫu thì dùng tiếp, để những gì
   * đã thao tác không mất khi đăng nhập lại hay sau mỗi lần cập nhật app (Linh 02/12). Không có thì null, gọi demoClone.
   * Tài khoản mẫu dùng chung (u_demo1) không được dùng lại theo đường này.
   */
  async function resumeDemo(template: 'demo1' | 'demo2', tokens: string[] | undefined): Promise<UserRow | null> {
    for (const t of tokens ?? []) {
      const id = resumableSubject(t, d.cfg.JWT_SECRET);
      if (!id || !id.startsWith(`u_${template}_`)) continue;
      const user = await d.repo.getUser(id);
      if (user?.demoTemplate === template) return user;
    }
    return null;
  }

  /** Mở bản thử: dùng lại bản cũ nếu có, không thì tạo bản mới (chỉ bản mới tính vào giới hạn theo IP). */
  async function openDemo(template: 'demo1' | 'demo2', ip: string, tokens: string[] | undefined): Promise<{ user: UserRow; resumed: boolean }> {
    const old = await resumeDemo(template, tokens);
    if (old) return { user: old, resumed: true };
    limitDemoClone(ip);
    return { user: await demoClone(template), resumed: false };
  }
  /** Token cũ web gửi kèm để dùng lại bản thử (tối đa một token cho mỗi mẫu). */
  const Resume = z.array(z.string().max(2048)).max(2).optional();

  // ───── Health ─────
  r.get('/health', (_req, res) => {
    res.json({ ok: true, provider: d.llm.providerName, dataSource: d.cfg.DATA_SOURCE, tts: d.tts?.provider ?? 'none', llmUsage: d.llm.usage });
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
  // Đăng ký: thêm giới hạn riêng theo IP (không có hệ thống gửi mail nên vẫn báo 409 khi trùng email, xem ADR)
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Bạn tạo tài khoản hơi nhiều lần, đợi một lúc rồi thử lại nhé.' } },
  });
  const backoff = new LoginBackoff();
  /** bcrypt chỉ đọc 72 byte đầu: mật khẩu dài hơn trả 400 rõ ràng thay vì lỗi máy chủ hay âm thầm cắt bớt. */
  const rejectLongPassword = (body: unknown, ...fields: string[]) => {
    for (const f of fields) {
      const v = (body as Record<string, unknown> | undefined)?.[f];
      if (typeof v === 'string' && Buffer.byteLength(v) > MAX_PASSWORD_BYTES) {
        throw new HttpError(400, 'password_too_long', 'Mật khẩu quá dài, tối đa 72 ký tự không dấu.', { [f]: 'Mật khẩu quá dài, tối đa 72 ký tự không dấu' });
      }
    }
  };
  const session = (u: UserRow, hasBudget: boolean) => ({
    token: signToken(u.id, d.cfg.JWT_SECRET),
    user: { id: u.id, name: u.name, email: u.email },
    has_budget: hasBudget,
  });
  const hasBudget = async (userId: string) => (await d.repo.listBudgets(userId, (await cycleFor(userId)).current())).some((b) => (b.limit ?? 0) > 0);

  r.post('/auth/register', authLimiter, registerLimiter, async (req, res) => {
    rejectLongPassword(req.body, 'password');
    const b = z
      .object({
        name: z.string({ error: 'Vui lòng nhập tên' }).trim().min(1, 'Vui lòng nhập tên').max(80, 'Tên tối đa 80 ký tự'),
        email: Email,
        password: z
          .string({ error: 'Mật khẩu tối thiểu 6 ký tự' })
          .min(6, 'Mật khẩu tối thiểu 6 ký tự')
          .refine((p) => Buffer.byteLength(p) <= MAX_PASSWORD_BYTES, 'Mật khẩu quá dài, tối đa 72 ký tự không dấu'),
      })
      .parse(req.body);
    // Email demo dành cho tài khoản mẫu, không cho đăng ký đè.
    if (Object.hasOwn(DEMO_LOGINS, b.email) || (await d.repo.findUserByEmail(b.email))) throw new HttpError(409, 'register_failed', MSG.taken);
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
      if (e instanceof EmailTakenError) throw new HttpError(409, 'register_failed', MSG.taken);
      throw e;
    }
  });

  /**
   * Đăng nhập (QC 30/11, AUTH-LOGIN-ENUM): email chưa có và sai mật khẩu trả cùng một lỗi 401, cùng thời gian xử lý
   * (vẫn chạy bcrypt với hash giả), để không dò được email nào đã đăng ký. Sai liên tiếp thì chờ theo (IP, email).
   */
  r.post('/auth/login', authLimiter, async (req, res) => {
    rejectLongPassword(req.body, 'password');
    const b = z
      .object({ email: Email, password: z.string({ error: 'Vui lòng nhập mật khẩu' }).min(1, 'Vui lòng nhập mật khẩu').max(128), resume: Resume })
      .parse(req.body);
    const ip = req.ip ?? 'unknown';
    const wait = backoff.retryAfter(ip, b.email);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      throw new HttpError(429, 'too_many_attempts', `Bạn nhập sai nhiều lần. Thử lại sau ${wait} giây nhé.`);
    }
    const invalid = () => {
      backoff.fail(ip, b.email);
      return new HttpError(401, 'invalid_credentials', MSG.invalid);
    };
    const demo = Object.hasOwn(DEMO_LOGINS, b.email) ? DEMO_LOGINS[b.email] : undefined;
    if (demo && d.cfg.DEMO_MODE) {
      if (!safeEqual(b.password, DEMO_PASSWORD)) throw invalid();
      backoff.success(ip, b.email);
      const { user } = await openDemo(demo, ip, b.resume);
      return res.json(session(user, true));
    }
    const user = await d.repo.findUserByEmail(b.email);
    const ok = await verifyPassword(b.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user?.passwordHash || !ok) throw invalid();
    backoff.success(ip, b.email);
    res.json(session(user, await hasBudget(user.id)));
  });

  // ───── Tài khoản (Cài đặt) ─────
  const NewPassword = z
    .string({ error: 'Mật khẩu tối thiểu 6 ký tự' })
    .min(6, 'Mật khẩu tối thiểu 6 ký tự')
    .refine((p) => Buffer.byteLength(p) <= MAX_PASSWORD_BYTES, 'Mật khẩu quá dài, tối đa 72 ký tự không dấu');
  const me = async (u: UserRow): Promise<MeResponse> => ({
    id: u.id,
    name: u.name,
    email: u.email,
    demo: u.demoTemplate !== null || u.passwordHash === null,
    payday: await d.repo.getPayday(u.id),
  });
  async function currentUser(res: express.Response): Promise<UserRow> {
    const u = await d.repo.getUser(userIdOf(res));
    if (!u) throw new HttpError(401, 'unauthorized', 'Phiên đăng nhập không còn hợp lệ');
    return u;
  }
  /** Tài khoản thật: kiểm mật khẩu hiện tại. Tài khoản demo không có mật khẩu riêng → 403. */
  async function checkPassword(u: UserRow, password: unknown) {
    if (!u.passwordHash) throw new HttpError(403, 'demo_account', 'Tài khoản demo không đổi mật khẩu hay xoá được');
    const p = z.string().max(128).safeParse(password);
    if (!p.success || !(await verifyPassword(p.data, u.passwordHash))) {
      throw new HttpError(400, 'wrong_password', 'Mật khẩu hiện tại không đúng');
    }
  }

  r.get('/me', auth, async (_req, res) => {
    res.json(await me(await currentUser(res)));
  });

  r.patch('/me', auth, async (req, res) => {
    const u = await currentUser(res);
    const b = z
      .object({
        name: z.string({ error: 'Vui lòng nhập tên' }).trim().min(1, 'Vui lòng nhập tên').max(80, 'Tên tối đa 80 ký tự').optional(),
        // 1 đến 31; 29 đến 31 rơi vào ngày cuối tháng với tháng ngắn hơn, 31 = "Cuối tháng" (QC vòng 5)
        payday: z.number('Ngày lương từ 1 tới 31').int('Ngày lương từ 1 tới 31').min(1, 'Ngày lương từ 1 tới 31').max(31, 'Ngày lương từ 1 tới 31').optional(),
      })
      .refine((x) => x.name !== undefined || x.payday !== undefined, 'Không có gì để cập nhật')
      .parse(req.body);
    let user = u;
    if (b.name !== undefined) user = (await d.repo.updateUser(u.id, { name: b.name })) ?? u;
    if (b.payday !== undefined) await d.repo.setPayday(u.id, b.payday);
    res.json(await me(user));
  });

  /**
   * "Tôi vừa nhận lương" (QC 01/12 S3: người nhận lương cuối tháng hoặc thu nhập không đều): bắt đầu kỳ ngân sách mới từ
   * hôm nay bằng cách đặt ngày lương là hôm nay (ngày cuối tháng → "Cuối tháng"). Khoản chi trước hôm nay thuộc kỳ trước.
   * Kỳ mới chưa có ngân sách thì chép các mức của kỳ đang dùng, để không phải đặt lại từ đầu.
   */
  r.post('/me/paid-today', auth, async (_req, res) => {
    const u = await currentUser(res);
    const today = todayVN();
    const before = await cycleFor(u.id);
    const oldKey = before.current();
    if (before.start(oldKey) === today) {
      const body: PaidTodayResponse = { payday: before.payday, period_start: today, period_end: before.end(oldKey), budget_copied: false, changed: false };
      return res.json(body);
    }
    const day = Number(today.slice(8, 10));
    const payday = addDays(today, 1).slice(8, 10) === '01' ? END_OF_MONTH_PAYDAY : day;
    await d.repo.setPayday(u.id, payday);
    const after = cycleOf(payday);
    const key = after.current();
    let copied = false;
    if ((await d.repo.listBudgets(u.id, key)).length === 0) {
      const rows = await d.repo.listBudgets(u.id, oldKey);
      if (rows.length > 0) {
        await d.repo.upsertBudgets(u.id, key, rows);
        copied = true;
      }
    }
    const body: PaidTodayResponse = { payday, period_start: after.start(key), period_end: after.end(key), budget_copied: copied, changed: true };
    res.json(body);
  });

  r.post('/me/password', auth, authLimiter, async (req, res) => {
    rejectLongPassword(req.body, 'new_password', 'current_password');
    const u = await currentUser(res);
    const b = z.object({ current_password: z.unknown(), new_password: NewPassword }).parse(req.body);
    await checkPassword(u, b.current_password);
    await d.repo.updateUser(u.id, { passwordHash: await hashPassword(b.new_password) });
    res.status(204).end();
  });

  r.delete('/me', auth, authLimiter, async (req, res) => {
    rejectLongPassword(req.body, 'password');
    const u = await currentUser(res);
    await checkPassword(u, (req.body as { password?: unknown } | undefined)?.password);
    await d.repo.deleteUser(u.id);
    forgetUser(u.id);
    res.status(204).end();
  });

  // ───── Ngân sách (US-02, FLOW 1.4) ─────
  /** 6 danh mục mặc định theo thứ tự chuẩn (ô trống nếu chưa có), rồi danh mục tự tạo. */
  const withDefaults = (rows: BudgetRow[]): BudgetRow[] => [
    ...DEFAULT_CATEGORY_KEYS.map(
      (key) => rows.find((r) => r.key === key) ?? { key, label: CATEGORY_LABELS[key], icon: CATEGORY_ICONS[key], limit: null, priority: 2 as const },
    ),
    ...rows.filter((r) => !isDefaultCategory(r.key)),
  ];
  async function budgetView(userId: string, month: string): Promise<BudgetResponse> {
    const [rows, plans, cycle] = await Promise.all([d.repo.listBudgets(userId, month), d.repo.installments.listInstallments(userId), cycleFor(userId)]);
    if (rows.length > 0) return { month, items: withDefaults(rows), saved: true, copiedFrom: null, installment_note: installmentNote(installmentDueIn(plans, cycle, month)) };
    // Sang tháng mới: điền sẵn theo tháng trước để chỉ cần bấm Lưu; kỳ trả góp chênh giữa hai tháng thì chuyển phần chênh
    const prev = previousMonth(month);
    const prevRows = await d.repo.listBudgets(userId, prev);
    if (prevRows.some((b) => (b.limit ?? 0) > 0)) {
      const pre = prefillWithInstallments(prevRows, plans, cycle, month);
      return { month, items: withDefaults(pre.rows), saved: false, copiedFrom: prev, installment_note: installmentNote(pre.due) };
    }
    return { month, items: withDefaults([]), saved: false, copiedFrom: null };
  }

  r.get('/budget', auth, async (req, res) => {
    const userId = userIdOf(res);
    const month = Month.optional().parse(req.query.month) ?? (await cycleFor(userId)).current();
    res.json(await budgetView(userId, month));
  });

  const BudgetItemZ = z.object({
    key: CategoryKeyZ.max(64),
    label: z.string().trim().min(1, 'Vui lòng nhập tên mục chi').max(40, 'Tên mục chi tối đa 40 ký tự').optional(),
    icon: z.enum(CUSTOM_CATEGORY_ICONS).optional(),
    // null = danh mục không theo dõi (màn Thiết lập cho để trống). Khoảng hợp lý kiểm trong route (QC vòng 4)
    limit: z.number('Vui lòng nhập số tiền hợp lệ.').int('Vui lòng nhập số tiền hợp lệ.').positive('Vui lòng nhập số tiền hợp lệ.').max(10_000_000_000, 'Vui lòng nhập số tiền hợp lệ.').nullable(),
    priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  });
  r.post('/budget', auth, async (req, res) => {
    const userId = userIdOf(res);
    const b = z.object({ month: Month, items: z.array(BudgetItemZ).min(1).max(30) }).parse(req.body);
    if (b.month < (await cycleFor(userId)).current()) throw new HttpError(400, 'past_month', 'Chỉ sửa được ngân sách từ tháng này trở đi');
    if (new Set(b.items.map((i) => i.key)).size !== b.items.length) throw new HttpError(400, 'duplicate_category', 'Mục chi bị trùng');
    if (!b.items.some((i) => (i.limit ?? 0) > 0)) throw new HttpError(400, 'empty_budget', 'Nhập ngân sách cho ít nhất 1 mục chi');
    const rows: BudgetRow[] = b.items.map((i) => {
      if (isDefaultCategory(i.key)) return { key: i.key, label: CATEGORY_LABELS[i.key], icon: CATEGORY_ICONS[i.key], limit: i.limit, priority: i.priority };
      if (!i.label) throw new HttpError(400, 'invalid_input', 'Mục chi tự tạo cần có tên');
      return { key: i.key as BudgetRow['key'], label: i.label, icon: i.icon ?? 'tag', limit: i.limit, priority: i.priority };
    });
    const labels = rows.map((r) => r.label.toLocaleLowerCase('vi'));
    if (new Set(labels).size !== labels.length) throw new HttpError(400, 'duplicate_category', 'Đã có mục chi cùng tên');
    // Hạn mức trong khoảng hợp lý (QC vòng 4, R4-859/866: 999đ và 10 tỷ từng được lưu)
    const bad = rows.find((r) => r.limit !== null && (r.limit < BUDGET_LIMIT_MIN || r.limit > BUDGET_LIMIT_MAX));
    if (bad) {
      throw new HttpError(400, 'limit_out_of_range', `Ngân sách ${bad.label} phải từ ${formatVND(BUDGET_LIMIT_MIN)} đến ${formatVND(BUDGET_LIMIT_MAX)}.`, {
        [`items.${rows.indexOf(bad)}.limit`]: `Từ ${formatVND(BUDGET_LIMIT_MIN)} đến ${formatVND(BUDGET_LIMIT_MAX)}`,
      });
    }
    await d.repo.upsertBudgets(userId, b.month, rows);
    res.json(await budgetView(userId, b.month));
  });

  /** Onboarding bước 3B: thêm giao dịch mẫu theo ngân sách vừa đặt. Chỉ chạy khi tháng này chưa có giao dịch. */
  r.post('/transactions/seed-demo', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const cycle = await cycleFor(userId);
    const month = cycle.current();
    const today = todayVN();
    const first = cycle.start(month);
    const [budgets, existing] = await Promise.all([d.repo.listBudgets(userId, month), d.repo.listTransactions(userId, addDays(first, -14), today)]);
    if (existing.length > 0) throw new HttpError(409, 'has_transactions', 'Bạn đã có giao dịch nên không thêm dữ liệu mẫu nữa.');
    const rows = sampleTransactions(budgets, first, today, cycle.days(month));
    // Không bao giờ báo thành công khi không thêm được gì (QC vòng 5, R5-1012)
    if (rows.length === 0) throw new HttpError(422, 'no_sample', 'Chưa tạo được dữ liệu mẫu. Bạn đặt ngân sách ít nhất một mục chi rồi thử lại nhé.');
    for (const t of rows) await d.repo.addTransaction({ ...t, userId });
    const body: SeedDemoResponse = { added: rows.length };
    res.status(201).json(body);
  });

  /** Onboarding bước 3A (FLOW 1.4): body là nội dung file CSV. Có dòng sai → 400, không lưu dòng nào. */
  r.post('/transactions/import', auth, express.text({ type: ['text/csv', 'text/plain'], limit: CSV_MAX_BYTES }), async (req, res) => {
    if (typeof req.body !== 'string') throw new HttpError(415, 'invalid_csv', `${CSV_FORMAT_ERROR} Gửi nội dung file với content-type text/csv.`);
    const userId = userIdOf(res);
    const cycle = await cycleFor(userId);
    const month = cycle.current();
    const budgets = await d.repo.listBudgets(userId, month);
    const categories = withDefaults(budgets).map((b) => ({ key: b.key, label: b.label }));
    const range = { from: cycle.start(addMonths(month, -IMPORT_MONTHS_BACK)), to: todayVN() };
    const { rows, errors } = parseTransactionsCsv(req.body, categories, range);
    if (errors.length > 0) {
      const more = errors.length > 1 ? ` (và ${errors.length - 1} lỗi khác)` : '';
      throw new HttpError(400, 'invalid_csv', `${CSV_FORMAT_ERROR} ${errors[0]!.message}${more}`);
    }
    // Nhập lại cùng file từng nhân đôi dữ liệu âm thầm (QC 01/12 S9): dòng trùng khoản đã ghi (ngày, số tiền, danh mục,
    // ghi chú; đếm theo số lần) thì hỏi lại bằng 409 trừ khi ?duplicates=skip|keep
    const mode = req.query.duplicates === 'skip' || req.query.duplicates === 'keep' ? req.query.duplicates : null;
    const dates = rows.map((t) => t.date).sort();
    const keyOf = (t: { date: string; amount: number; category: string; description: string | null }) => `${t.date}|${t.amount}|${t.category}|${(t.description ?? '').trim().toLowerCase()}`;
    const have = new Map<string, number>();
    if (rows.length > 0) for (const t of await d.repo.listTransactions(userId, dates[0]!, dates[dates.length - 1]!)) if (!t.isIncome) have.set(keyOf(t), (have.get(keyOf(t)) ?? 0) + 1);
    const fresh = rows.filter((t) => {
      const k = keyOf(t);
      const n = have.get(k) ?? 0;
      if (n > 0) have.set(k, n - 1);
      return n === 0;
    });
    const dup = rows.length - fresh.length;
    if (dup > 0 && !mode) {
      throw new HttpError(409, 'import_duplicates', `File có ${dup} dòng trùng với khoản đã ghi. Bạn muốn bỏ qua các dòng này hay vẫn nhập?`, { duplicates: String(dup), total: String(rows.length) });
    }
    const toAdd = mode === 'keep' ? rows : fresh;
    await d.repo.addTransactions(toAdd.map((t) => ({ userId, amount: t.amount, category: t.category, merchant: t.merchant, date: t.date, description: t.description, isIncome: false })));
    const body: ImportTransactionsResponse = { added: toAdd.length, skipped: rows.length - toAdd.length, months: [...new Set(toAdd.map((t) => cycle.of(t.date)))].sort() };
    res.status(201).json(body);
  });

  // ───── Phân loại câu nói qua micro (ý định + món), cho các màn có nút nói ngoài chat ─────
  r.post('/voice/intent', auth, async (req, res) => {
    const b = z.object({ text: z.string().trim().min(1).max(300), alternatives: z.array(z.string().trim().max(300)).max(5).optional() }).parse(req.body);
    const v = await classifyVoice(d.llm, b.text, undefined, b.alternatives);
    const body: VoiceIntentResponse = { intent: v.intent, amount: v.amount, product: v.product, confident: v.confident, source: v.source, text: v.text, fixes: v.fixes };
    res.json(body);
  });

  // ───── Thẻ "giữ chuỗi hôm nay" (Linh 02/12) ─────
  r.get('/streak/today-tip', auth, async (_req, res) => {
    const userId = userIdOf(res);
    const body: StreakTodayTip = await todayStreakTip(d.repo, userId, { today: todayVN(), cycle: await cycleFor(userId) });
    res.json(body);
  });

  // ───── Báo cáo từng ngày (Linh 02/12: trang riêng thay cho thẻ "Báo cáo hôm qua") ─────
  r.get('/reports/daily', auth, async (req, res) => {
    const days = z.coerce.number().int('Số ngày từ 1 tới 90').min(1, 'Số ngày từ 1 tới 90').max(90, 'Số ngày từ 1 tới 90').optional().parse(req.query.days) ?? 30;
    const userId = userIdOf(res);
    const today = todayVN();
    const input = await loadStreakInput(d.repo, userId, today, await cycleFor(userId), { from: addDays(today, -days), to: today });
    const body: DailyReportsResponse = buildDailyReports(input, days);
    res.json(body);
  });

  // ───── Streak (US-05, FLOW 6) ─────
  async function streakInput(userId: string): Promise<StreakInput> {
    return loadStreakInput(d.repo, userId, todayVN(), await cycleFor(userId));
  }

  /**
   * Tính streak và trao huy hiệu theo thang mốc cá nhân hóa của người dùng (không có cron nên trao lúc đọc; huy hiệu giữ
   * vĩnh viễn kể cả khi thang đổi). Chỉ mốc đúng bằng streak hiện tại mới vào `just_earned` để web ăn mừng; mốc thấp hơn
   * chưa có huy hiệu (ví dụ thang vừa đổi sang mốc sớm hơn) được trao lặng lẽ.
   */
  async function streakSummary(userId: string): Promise<StreakResponse> {
    const input = await streakInput(userId);
    const s = computeStreak(input);
    const have = await d.repo.listBadges(userId);
    const justEarned: StreakBadgeCode[] = [];
    let added = false;
    for (const m of s.plan.milestones) {
      const code: StreakBadgeCode = `streak_${m}`;
      if (s.count < m || have.some((b) => b.code === code) || !(await d.repo.addBadge(userId, code))) continue;
      added = true;
      if (m === s.count) justEarned.push(code);
    }
    const badges = added ? await d.repo.listBadges(userId) : have;
    const t = s.today;
    // Mức gốc của hôm nay theo thói quen chi (chưa nới); chưa đủ dữ liệu thì bằng ngân sách chia đều
    const base = s.base;
    const overridden = !!input.override && input.today >= input.override.from;
    const badgeViews: StreakBadge[] = badges
      .filter((b) => /^streak_\d+$/.test(b.code))
      .map((b) => ({ code: b.code as StreakBadgeCode, days: Number(b.code.slice(7)), earned_at: b.earnedAt }))
      .sort((a, b) => a.days - b.days);
    return {
      streak_count: s.count,
      daily_goal: t.goal,
      auto_goal: base,
      goal_overridden: overridden,
      today_spent: t.spent,
      today_status: t.status === 'met' ? 'on_track' : t.status === 'missed' ? 'over' : t.status,
      goal_met_today: t.goal !== null && t.spent <= t.goal,
      badges: badgeViews,
      just_earned: justEarned,
      // Mỗi huy hiệu kèm một voucher (Linh 02/12); suy ra từ huy hiệu đã lưu, không thêm bảng mới
      vouchers: badgeVouchers(userId, badgeViews, input.today),
      next_milestone: nextMilestone(s.count, s.plan.milestones),
      profile: s.plan.profile,
      milestones: [...s.plan.milestones],
      reason: planReason(s.plan, t.goal, base, overridden),
    };
  }

  r.get('/streak', auth, async (_req, res) => {
    res.json(await streakSummary(userIdOf(res)));
  });

  /** Lịch chuỗi ngày xem lùi tối đa 12 tháng ngân sách. */
  const STREAK_MONTHS_BACK = 12;
  r.get('/streak/history', auth, async (req, res) => {
    // ?month=YYYY-MM: một tháng ngân sách (theo ngày nhận lương) cho lịch chuỗi ngày chọn tháng (Linh 02/12); không có thì
    // giữ kiểu cũ ?days=1..90 tính lùi từ hôm nay.
    const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng có dạng YYYY-MM').optional().parse(req.query.month);
    if (month) {
      const userId = userIdOf(res);
      const today = todayVN();
      const cycle = await cycleFor(userId);
      const current = cycle.of(today);
      const oldest = cycle.of(addDays(cycle.start(current), -STREAK_MONTHS_BACK * 31));
      if (month > current || month < oldest) throw new HttpError(400, 'bad_month', `Chỉ xem được từ tháng ${oldest} tới tháng ${current}.`);
      const start = cycle.start(month);
      const end = cycle.end(month);
      const to = end < today ? end : today;
      const input = await loadStreakInput(d.repo, userId, today, cycle, { from: start, to });
      const prev = cycle.of(addDays(start, -1));
      const body: StreakHistoryResponse = {
        days: streakRecords(input, datesOf({ from: start, to })),
        period: { month, start, end, prev: prev >= oldest ? prev : null, next: month < current ? cycle.of(addDays(end, 1)) : null },
      };
      res.json(body);
      return;
    }
    const days = z.coerce.number().int().min(1).max(90).optional().parse(req.query.days) ?? 30;
    const body: StreakHistoryResponse = { days: streakHistory(await streakInput(userIdOf(res)), days) };
    res.json(body);
  });

  r.patch('/streak/goal', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { daily_goal } = z
      .object({
        daily_goal: z
          .number('Vui lòng nhập số tiền hợp lệ.')
          .int('Vui lòng nhập số tiền hợp lệ.')
          .min(1_000, 'Mức chi mỗi ngày tối thiểu 1.000đ')
          .max(100_000_000, 'Vui lòng nhập số tiền hợp lệ.')
          .nullable(),
      })
      .parse(req.body);
    await d.repo.setDailyGoal(userId, daily_goal === null ? null : { amount: daily_goal, from: todayVN() });
    res.json(await streakSummary(userId));
  });

  /** Thử thách tuần: mức từng ngày, báo cáo hôm qua và gợi ý vừa phần còn lại của hôm nay. */
  r.post('/week', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { planned } = z
      .object({
        planned: z
          .array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: z.number().int().positive().max(1_000_000_000), label: z.string().max(60) }))
          .max(30)
          .optional(),
      })
      .parse(req.body ?? {});
    const plan = buildWeekPlan({ streak: await streakInput(userId), planned: planned ?? [] });
    const left = plan.today_left ?? 0;
    // Một món là một bữa: lấy mức một bữa (cùng meal_cap của /suggestions và chat), không quá phần còn lại hôm nay.
    // Trước đây lấy cả phần còn lại của ngày làm giá trần cho một món (Linh 02/12).
    const ctx = left > 0 ? await buildFinanceContext(d.repo, userId) : null;
    const meal = ctx ? mealBudget(ctx, ctx.categories.find((c) => c.key === 'food')) : null;
    const cap = meal !== null ? Math.min(meal, left) : left;
    const rec = cap > 0 ? recommend({ intentType: 'food', budget: cap, minBudget: 15_000 }) : { cards: [], message: 'Hôm nay đã dùng hết mức, để dành cho ngày mai nhé.' };
    const body: WeekPlanResponse = { ...plan, shopping: { budget: cap, cards: rec.cards.slice(0, 4), message: rec.message } };
    res.json(body);
  });

  // ───── Demo tools (T07) ─────
  r.post('/demo/clone', async (req, res) => {
    if (!d.cfg.DEMO_MODE) throw new HttpError(404, 'not_found', 'Tắt ở chế độ này');
    const { account, resume } = z.object({ account: z.enum(['demo1', 'demo2']), resume: Resume }).parse(req.body);
    const { user, resumed } = await openDemo(account, req.ip ?? 'unknown', resume);
    res.status(resumed ? 200 : 201).json({ token: signToken(user.id, d.cfg.JWT_SECRET), user: { id: user.id, name: user.name } });
  });
  r.post('/demo/reset', auth, async (_req, res) => {
    if (!d.cfg.DEMO_MODE) throw new HttpError(404, 'not_found', 'Tắt ở chế độ này');
    const userId = userIdOf(res);
    await d.repo.resetDemo(userId);
    const user = await d.repo.getUser(userId);
    if (user) await withDemoGroup(user);
    res.json({ ok: true });
  });

  // ───── Dashboard (US-01) ─────
  r.get('/dashboard', auth, async (req, res) => {
    const userId = userIdOf(res);
    const cycle = await cycleFor(userId);
    const month = Month.optional().parse(req.query.month) ?? cycle.current();
    const { budgets, txns, alerts } = await monthViews(userId, month, cycle);
    res.json({ ...buildDashboard(month, budgets, txns, alerts), period: periodInfo(cycle, month) });
  });

  // ───── Giao dịch + cảnh báo (US-03 trigger) ─────
  r.post('/transactions', auth, idempotent(d.repo, 'transactions'), async (req, res) => {
    const userId = userIdOf(res);
    const body = TxBody.parse(req.body);
    const date = body.date ?? todayVN();
    const cycle = await cycleFor(userId);
    assertEditableDate(date, 'Chỉ thêm được khoản chi từ ngày {from} (vài ngày cuối tháng trước) tới hôm nay', cycle);
    if (!body.confirm_large && body.amount >= LARGE_MIN) {
      const today = todayVN();
      const odd = unusualAmount(body.amount, body.category, await d.repo.listTransactions(userId, addDays(today, -LARGE_WINDOW_DAYS), today));
      if (odd) throw new HttpError(409, 'unusual_amount', odd.message, odd.typical === null ? undefined : { typical: formatVND(odd.typical) });
    }
    const tx = await d.repo.addTransaction({
      userId,
      amount: body.amount,
      category: body.category as never,
      merchant: body.merchant || null,
      date,
      description: body.description || null,
      isIncome: false,
    });
    // Đo tỉ lệ người dùng giữ nguyên danh mục app gợi ý (không log nội dung giao dịch).
    if (body.suggested_category) req.log?.info({ categorySuggestion: { accepted: body.suggested_category === body.category } }, 'category_suggestion');
    res.status(201).json(await withAlert(userId, tx));
  });

  /** Tính lại danh mục của khoản vừa ghi; chạm 90% hoặc vượt lần đầu ở mức đó → lưu cảnh báo và trả kèm (US-03 rule 1–2). */
  async function withAlert(userId: string, tx: TransactionRow): Promise<CreateTransactionResponse> {
    const cycle = await cycleFor(userId);
    const [alert] = await raiseAlerts(d.repo, userId, cycle, cycle.of(tx.date), [tx.category]);
    return { transaction: { id: tx.id, amount: tx.amount, category: tx.category, date: tx.date }, alert: alert ?? null };
  }

  /** Khoản chi của chính user, thuộc tháng này (tháng đã qua chỉ để xem). */
  async function editableTx(userId: string, rawId: unknown): Promise<TransactionRow> {
    const id = z.uuid().safeParse(rawId);
    const tx = id.success ? await d.repo.getTransaction(userId, id.data) : null;
    if (!tx || tx.isIncome) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản chi này');
    assertEditableDate(tx.date, 'Khoản chi trước ngày {from} thuộc kỳ đã qua, chỉ để xem, không sửa hay xoá được', await cycleFor(userId));
    return tx;
  }

  // ───── Lịch sử giao dịch ─────
  r.get('/transactions', auth, async (req, res) => {
    const userId = userIdOf(res);
    const cycle = await cycleFor(userId);
    const current = cycle.current();
    const asked = Month.optional().parse(req.query.month) ?? current;
    // Người có ngày lương sau mùng 1: kỳ hiện tại mang khoá tháng trước (02/12 thuộc kỳ "2026-11" khi lương ngày 15), còn web
    // có lúc gửi tháng dương lịch của hôm nay (trang Giao dịch trước khi Tổng quan tải xong, link từ Streak). Tháng đó chính
    // là kỳ hiện tại, không phải tháng tương lai (prod 02/12: 400 invalid_month cho ?month=2026-12).
    const month = asked > current && asked <= todayVN().slice(0, 7) ? current : asked;
    if (month > current || month < addMonths(current, -IMPORT_MONTHS_BACK)) {
      throw new HttpError(400, 'invalid_month', 'Chỉ xem được 12 tháng gần nhất');
    }
    const last = month === current ? todayVN() : cycle.end(month);
    const [budgets, txns] = await Promise.all([d.repo.listBudgets(userId, month), d.repo.listTransactions(userId, cycle.start(month), last)]);
    const meta = new Map(budgets.map((b) => [b.key, b]));
    const items: TransactionView[] = txns
      .filter((t) => !t.isIncome)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((t) => {
        const b = meta.get(t.category);
        const key = t.category;
        const def = isDefaultCategory(key) ? key : null;
        return {
          id: t.id,
          amount: t.amount,
          category: t.category,
          label: b?.label ?? (def ? CATEGORY_LABELS[def] : 'Mục chi đã xoá'),
          icon: b?.icon ?? (def ? CATEGORY_ICONS[def] : 'tag'),
          merchant: t.merchant,
          date: t.date,
          description: t.description,
          version: txVersion(t),
        };
      });
    const out: TransactionsResponse = { month, editable: month === current, total: items.reduce((s, t) => s + t.amount, 0), items };
    res.json(out);
  });

  r.patch('/transactions/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    const tx = await editableTx(userId, req.params.id);
    const body = TxBody.partial().extend({ version: z.string().max(64).optional() }).parse(req.body);
    // Sửa trên bản cũ (nơi khác vừa sửa khoản này): báo thay vì ghi đè im lặng (QC 01/12 S13)
    if (body.version !== undefined && body.version !== txVersion(tx)) {
      throw new HttpError(409, 'edit_conflict', 'Khoản này vừa được sửa ở nơi khác. Mình đã tải lại số mới, bạn xem rồi sửa lại nhé.');
    }
    if (body.date !== undefined) assertEditableDate(body.date, 'Chỉ chọn được ngày từ {from} tới hôm nay', await cycleFor(userId));
    const patch: TransactionPatch = {};
    if (body.amount !== undefined) patch.amount = body.amount;
    if (body.category !== undefined) patch.category = body.category as never;
    if (body.date !== undefined) patch.date = body.date;
    if (body.merchant !== undefined) patch.merchant = body.merchant || null;
    if (body.description !== undefined) patch.description = body.description || null;
    const updated = await d.repo.updateTransaction(userId, tx.id, patch);
    if (!updated) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản chi này');
    res.json(await withAlert(userId, updated));
  });

  r.delete('/transactions/:id', auth, async (req, res) => {
    const userId = userIdOf(res);
    const tx = await editableTx(userId, req.params.id);
    if (!(await d.repo.deleteTransaction(userId, tx.id))) throw new HttpError(404, 'not_found', 'Không tìm thấy khoản chi này');
    res.status(204).end();
  });

  // ───── Tái phân bổ (US-03) ─────
  r.post('/reallocation/suggest', auth, async (req, res) => {
    const userId = userIdOf(res);
    const { exceeded_category } = z.object({ exceeded_category: CategoryKeyZ }).parse(req.body);
    const month = (await cycleFor(userId)).current();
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

  r.post('/reallocation/apply', auth, idempotent(d.repo, 'reallocation_apply'), async (req, res) => {
    const userId = userIdOf(res);
    const b = z
      .object({ from_category: CategoryKeyZ, to_category: CategoryKeyZ, transfer_amount: Money })
      .parse(req.body);
    // Cùng quy tắc nguồn như màn gợi ý (QC 30/11, RE-APPLY): không tự chuyển cho chính mình, không lấy từ chi cố định
    if (b.from_category === b.to_category) throw new HttpError(400, 'same_category', 'Mục chi nguồn và mục chi nhận phải khác nhau.');
    if (isFixedCost(b.from_category)) {
      throw new HttpError(400, 'invalid_source', 'Không lấy tiền từ Hóa đơn & Tiện ích: đây là hóa đơn cố định, ngân sách cần giữ nguyên. Chọn mục chi khác còn dư.');
    }
    const month = (await cycleFor(userId)).current();
    const { views } = await monthViews(userId, month);
    const from = views.find((v) => v.key === b.from_category);
    const to = views.find((v) => v.key === b.to_category);
    if (!from || !to || from.limit === null || to.limit === null) {
      throw new HttpError(400, 'invalid_category', 'Mục chi không hợp lệ');
    }
    const excess = Math.max(0, to.spent - to.limit);
    if (excess === 0) throw new HttpError(409, 'not_over', `${to.label} hiện không vượt ngân sách`);
    if ((from.remaining ?? 0) <= 0) throw new HttpError(400, 'invalid_source', `${from.label} không còn dư để chuyển. Chọn mục chi khác còn dư.`);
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

  /**
   * Hoàn tác lần chuyển hạn mức gần nhất (QC 01/12): trả hạn mức hai bên về như trước. Chỉ lần mới nhất, trong kỳ hiện tại và
   * trong REALLOC_UNDO_MS, để không đảo ngược một lần chuyển cũ mà các lần sau đã dựa vào.
   */
  r.post('/reallocation/undo', auth, idempotent(d.repo, 'reallocation_undo'), async (req, res) => {
    const userId = userIdOf(res);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.body);
    const [last] = await d.repo.listReallocations(userId, 1);
    if (!last || last.id !== id) throw new HttpError(409, 'not_latest', 'Chỉ hoàn tác được lần chuyển gần nhất.');
    const month = (await cycleFor(userId)).current();
    if (last.month !== month || Date.now() - Date.parse(last.appliedAt) > REALLOC_UNDO_MS) {
      throw new HttpError(409, 'too_late', 'Lần chuyển này đã quá lâu để hoàn tác. Bạn đổi lại số tiền ở Cài đặt, mục Ngân sách tháng này nhé.');
    }
    if (!(await d.repo.deleteReallocation(userId, id))) throw new HttpError(409, 'already_undone', 'Lần chuyển này đã được hoàn tác rồi.');
    await d.repo.adjustLimit(userId, month, last.toCategory, -last.amount);
    await d.repo.adjustLimit(userId, month, last.fromCategory, last.amount);
    res.json({ ok: true });
  });

  r.post('/reallocation/dismiss', auth, async (req, res) => {
    const { category } = z.object({ category: CategoryKeyZ }).parse(req.body);
    const userId = userIdOf(res);
    await d.repo.setAlertStatus(userId, (await cycleFor(userId)).current(), category as never, 'dismissed');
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
      // Danh mục chưa có dữ liệu tuyển (spec 5.6): nói rõ thay vì để trống (QC 01/12); không bịa quán/sản phẩm thật
      message: rec.message ?? (intentType ? null : NO_DATASET_MESSAGE[q.category] ?? NO_DATASET_MESSAGE.other!),
      reason: q.budget < MIN_BUDGET ? 'budget_too_low' : intentType && rec.cards.length === 0 ? 'no_match' : null,
      vouchers: matchVouchers({ category: q.category as never, today: todayVN(), ...(q.budget > 0 ? { amount: q.budget } : {}) }),
    };
    if (q.category === 'food') {
      const ctx = await buildFinanceContext(d.repo, userIdOf(res));
      out.meal_cap = mealBudget(ctx, ctx.categories.find((c) => c.key === 'food'));
    }
    res.json(out);
  });

  // ───── Trợ lý ngoài khung chat: nhận định, dự báo, thử trước khi chi, ghi chi bằng lời, đề xuất ngân sách ─────
  r.use(buildAssistantRouter({ cfg: d.cfg, repo: d.repo, llm: d.llm }, auth));

  // ───── Chat (US-04 + US-06) ─────
  const chatLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: d.cfg.CHAT_RATE_PER_HOUR,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test' || process.env.VITEST === 'true',
    message: { error: { code: 'rate_limited', message: 'Bạn hỏi hơi nhiều, thử lại sau ít phút nhé.' } },
  });
  /** Mã đề xuất: token ký (base64url.chữ ký); thẻ khoản chi có thêm tiền tố "tx." và dài hơn (chứa tối đa 10 khoản), thẻ ghi nhớ có "mem.". */
  const ProposalId = z.string().min(1).max(8000).regex(/^(?:tx\.|mem\.)?[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const ChatBody = z.object({
    message: z.preprocess(noControl, z.string().trim().min(1).max(500)),
    session_id: z.string().min(1).max(100),
    pending_proposal_id: ProposalId.optional(),
    /** Câu đến từ micro: phân loại ý định trước khi định tuyến. */
    voice: z.boolean().optional(),
    /** Các bản nghe khác của trình duyệt cho câu nói (n-best), tối đa 5. */
    voice_alternatives: z.array(z.string().trim().max(500)).max(5).optional(),
  });
  const chatDeps = (req: express.Request) => ({
    repo: d.repo,
    llm: d.llm,
    sessions: d.sessions,
    agent: d.cfg.CHAT_AGENT ? { deadlineMs: d.cfg.AGENT_DEADLINE_MS, maxSteps: d.cfg.AGENT_MAX_STEPS, toolSubset: d.cfg.AGENT_TOOL_SUBSET } : undefined,
    log: req.log,
    ext: d.ext,
    secret: d.cfg.JWT_SECRET,
  });
  /**
   * Bản stream của /chat (Server-Sent Events): `status` (caption tiến trình khi gọi tool), `delta` (câu trả lời theo
   * từng câu đã qua number guard), `reset` (xoá phần đã hiện vì câu bị chặn, sẽ có câu khác), `done` (ChatResponse cuối,
   * luôn là bản chuẩn), `error`. Đường nhanh và pipeline chỉ gửi `done`.
   */
  r.post('/chat/stream', auth, chatLimiter, async (req, res) => {
    const b = ChatBody.parse(req.body);
    res.status(200).set({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      const out = await handleChat(chatDeps(req), userIdOf(res), b.session_id, b.message, (e) => send(e.type, e), {
        pendingProposalId: b.pending_proposal_id,
        voice: b.voice,
        voiceAlternatives: b.voice_alternatives,
      });
      const { debug, ...body } = out;
      send('done', req.query.debug === '1' && d.cfg.CHAT_DEBUG ? { ...body, debug } : body);
    } catch (err) {
      req.log?.error({ err }, 'chat_stream_failed');
      send('error', { message: 'Lỗi hệ thống, thử lại sau.' });
    }
    res.end();
  });

  r.post('/chat', auth, chatLimiter, async (req, res) => {
    const b = ChatBody.parse(req.body);
    const out = await handleChat(chatDeps(req), userIdOf(res), b.session_id, b.message, undefined, { pendingProposalId: b.pending_proposal_id, voice: b.voice, voiceAlternatives: b.voice_alternatives });
    const { debug, ...body } = out;
    res.json(req.query.debug === '1' && d.cfg.CHAT_DEBUG ? { ...body, debug } : body);
  });

  /**
   * Bảng xem trước đổi ngân sách trong chat: nút "Xác nhận" / "Huỷ". Chỉ áp dụng đúng đề xuất đang chờ của phiên này
   * (của chính user trong JWT). 410 khi hết hạn hoặc đã được thay; 409 khi hạn mức đã đổi ở nơi khác từ lúc đề xuất.
   */
  const BudgetChangeBody = z.object({ session_id: z.string().min(1).max(100), proposal_id: ProposalId });
  for (const action of ['confirm', 'cancel'] as const) {
    r.post(`/chat/budget-change/${action}`, auth, async (req, res) => {
      const b = BudgetChangeBody.parse(req.body);
      const userId = userIdOf(res);
      const out = await resolveBudgetChange({ repo: d.repo, secret: d.cfg.JWT_SECRET }, userId, b.proposal_id, action);
      req.log?.info({ budgetChange: { action, status: out.status, reason: out.reason } }, 'budget_change');
      if (out.reason === 'expired') throw new HttpError(410, 'proposal_expired', out.reply);
      if (out.reason === 'stale') throw new HttpError(409, 'stale_proposal', out.reply);
      // Ghi vào lịch sử phiên để lượt sau trợ lý biết đã áp dụng.
      await d.sessions.note(await d.sessions.get(userId, b.session_id), action === 'confirm' ? 'Xác nhận thay đổi ngân sách' : 'Huỷ thay đổi ngân sách', out.reply);
      const body: BudgetChangeActionResponse = { proposal_id: b.proposal_id, status: out.status as BudgetChangeActionResponse['status'], reply: out.reply };
      res.json(body);
    });
  }

  /**
   * Thẻ khoản chi trong chat (ghi / sửa / xoá): nút "Lưu" / "Xác nhận" / "Xoá" và "Huỷ". Với thẻ ghi mới, `edits` cho đổi
   * danh mục hoặc bỏ dòng ngay trên thẻ (số tiền, ngày giữ như đề xuất). 410 khi hết hạn; 409 khi đã lưu rồi, khoản chi đã
   * đổi ở nơi khác hoặc đã sang kỳ mới; 400 khi bỏ hết các dòng.
   */
  const TxChangeBody = z.object({
    session_id: z.string().min(1).max(100),
    proposal_id: ProposalId,
    edits: z
      .array(z.object({ index: z.number().int().min(0).max(9), category: CategoryKeyZ.optional(), skip: z.boolean().optional() }).strict())
      .max(10)
      .optional(),
  });
  for (const action of ['confirm', 'cancel'] as const) {
    r.post(`/chat/tx-change/${action}`, auth, async (req, res) => {
      const b = TxChangeBody.parse(req.body);
      const userId = userIdOf(res);
      const out = await resolveTxChange({ repo: d.repo, secret: d.cfg.JWT_SECRET }, userId, b.proposal_id, action, b.edits as TxChangeEdit[] | undefined);
      req.log?.info({ txChange: { action, status: out.status, reason: out.reason, staleReason: out.staleReason ?? null, items: out.transactionIds?.length ?? 0 } }, 'tx_change');
      if (out.reason === 'expired') throw new HttpError(410, 'proposal_expired', out.reply);
      if (out.reason === 'stale') throw new HttpError(409, 'stale_proposal', out.reply);
      if (out.reason === 'invalid') throw new HttpError(400, 'invalid_edits', out.reply);
      await d.sessions.note(await d.sessions.get(userId, b.session_id), action === 'confirm' ? 'Lưu khoản chi' : 'Huỷ khoản chi', out.reply);
      const body: TxChangeActionResponse = {
        proposal_id: b.proposal_id,
        status: out.status as TxChangeActionResponse['status'],
        reply: out.reply,
        ...(out.transactionIds?.length ? { transaction_ids: out.transactionIds } : {}),
        ...(out.alerts?.length ? { alerts: out.alerts } : {}),
        ...(out.undoId ? { undo_id: out.undoId } : {}),
      };
      res.json(body);
    });
  }

  /**
   * Nút "Hoàn tác" trên thẻ khoản chi vừa lưu: bỏ các khoản vừa ghi, ghi lại khoản vừa xoá, hoặc trả khoản vừa sửa về số
   * cũ. 410 khi mã sai hoặc quá 30 phút; 409 khi đã hoàn tác rồi, khoản chi đã đổi ở nơi khác, hoặc kỳ đã sang.
   */
  const TxUndoBody = z.object({ session_id: z.string().min(1).max(100), undo_id: z.string().min(1).max(8000).regex(/^txu\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/) });
  r.post('/chat/tx-change/undo', auth, async (req, res) => {
    const b = TxUndoBody.parse(req.body);
    const userId = userIdOf(res);
    const out = await undoTxChange({ repo: d.repo, secret: d.cfg.JWT_SECRET }, userId, b.undo_id);
    req.log?.info({ txUndo: { status: out.status, reason: out.reason } }, 'tx_undo');
    if (out.reason === 'expired') throw new HttpError(410, 'undo_expired', out.reply);
    if (out.reason === 'stale') throw new HttpError(409, 'stale_undo', out.reply);
    await d.sessions.note(await d.sessions.get(userId, b.session_id), 'Hoàn tác khoản chi', out.reply);
    const body: TxChangeUndoResponse = { status: 'undone', reply: out.reply, ...(out.alerts?.length ? { alerts: out.alerts } : {}) };
    res.json(body);
  });

  /**
   * Thẻ ghi nhớ trong chat: nút "Lưu" / "Xoá" và "Huỷ". 410 khi hết hạn; 409 khi đã nhớ (hoặc đã quên) rồi, hoặc đã đủ
   * MEMORY_MAX_NOTES điều.
   */
  for (const action of ['confirm', 'cancel'] as const) {
    r.post(`/chat/memory/${action}`, auth, async (req, res) => {
      const b = BudgetChangeBody.parse(req.body);
      const userId = userIdOf(res);
      const out = await resolveMemoryChange({ repo: d.repo, secret: d.cfg.JWT_SECRET }, userId, b.proposal_id, action);
      req.log?.info({ memoryChange: { action, status: out.status, reason: out.reason } }, 'memory_change');
      if (out.reason === 'expired') throw new HttpError(410, 'proposal_expired', out.reply);
      if (out.reason === 'stale') throw new HttpError(409, 'stale_proposal', out.reply);
      await d.sessions.note(await d.sessions.get(userId, b.session_id), action === 'confirm' ? 'Lưu ghi nhớ' : 'Huỷ ghi nhớ', out.reply);
      const body: MemoryChangeActionResponse = { proposal_id: b.proposal_id, status: out.status as MemoryChangeActionResponse['status'], reply: out.reply };
      res.json(body);
    });
  }

  /** Ví ghi nhớ ở Cài đặt: xem và xoá từng điều (thêm chỉ qua thẻ trong chat). */
  r.get('/memory', auth, async (_req, res) => {
    const notes = await d.repo.listMemoryNotes(userIdOf(res));
    const body: MemoryListResponse = { notes: notes.map((n) => ({ id: n.id, text: n.text, created_at: n.createdAt })), max: MEMORY_MAX_NOTES };
    res.json(body);
  });
  r.delete('/memory/:id', auth, async (req, res) => {
    const id = z.string().min(1).max(64).parse(req.params.id);
    if (!(await d.repo.deleteMemoryNote(userIdOf(res), id))) throw new HttpError(404, 'not_found', 'Ghi nhớ này không còn nữa.');
    res.status(204).end();
  });

  r.use(challengeRouter(d.repo, auth));
  r.use(wrappedRouter(d.repo, auth, d.llm));
  r.use(groupRouter(d.repo, auth));
  r.use(catalogRouter(auth));
  r.use(banksRouter(d.repo, auth, d.cfg.JWT_SECRET));
  r.use(bankFeedRouter(d.repo, auth));
  r.use(installmentsRouter(d.repo, auth));
  r.use(fundsRouter(d.repo, auth));
  r.use(transfersRouter(d.repo, auth, d.llm));
  r.use(timelineRouter(d.repo, auth));
  r.use(splitsRouter({ repo: d.repo, llm: d.llm, cfg: d.cfg }, auth));
  r.use(ttsRouter(d.tts ?? null, auth, d.log));

  return r;
}
