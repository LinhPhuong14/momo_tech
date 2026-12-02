import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, jsonb, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

/** Spec 2.5 + bổ sung: alert_events (chống lặp cảnh báo), badges (streak), key danh mục cố định. Tiền = bigint VND. */

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  passwordHash: text('password_hash'),
  demoTemplate: varchar('demo_template', { length: 10 }),
  /** Mục tiêu ngày tự đặt (US-05), áp dụng từ daily_goal_from; null = tự tính. */
  dailyGoal: bigint('daily_goal', { mode: 'number' }),
  dailyGoalFrom: date('daily_goal_from', { mode: 'string' }),
  /** Ngày lương 1..28: kỳ ngân sách bắt đầu từ ngày này; 1 = tháng dương lịch. */
  payday: smallint('payday').notNull().default(1),
  /** Tài khoản demo: ngày cuối cùng đã tự sinh giao dịch theo nhịp chi (dòng thời gian chạy tiếp sau khi tạo). */
  timelineSynced: date('timeline_synced', { mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Bản sao demo dùng chung email mẫu (demo1@test.com) nên chỉ ràng buộc tài khoản thật.
  uniqueIndex('users_email_real').on(t.email).where(sql`${t.demoTemplate} is null`),
]);

export const budgetCategories = pgTable(
  'budget_categories',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(), // YYYY-MM
    key: varchar('key', { length: 64 }).notNull(),
    label: text('label').notNull(),
    icon: varchar('icon', { length: 40 }).notNull(),
    monthlyLimit: bigint('monthly_limit', { mode: 'number' }), // null = không đặt
    priority: smallint('priority').notNull().default(2), // 1..3
  },
  (t) => [uniqueIndex('budget_user_key_month').on(t.userId, t.key, t.month)],
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    category: varchar('category', { length: 64 }).notNull(),
    merchant: text('merchant'),
    transactionDate: date('transaction_date', { mode: 'string' }).notNull(),
    description: text('description'),
    isIncome: boolean('is_income').notNull().default(false),
    /** Lúc ghi: chat hiểu "khoản vừa rồi" là khoản ghi gần nhất, không phải khoản có ngày gần nhất. */
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [index('tx_user_date').on(t.userId, t.transactionDate)],
);

export const alertEvents = pgTable(
  'alert_events',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(),
    category: varchar('category', { length: 64 }).notNull(),
    level: varchar('level', { length: 8 }).notNull(), // near | over
    limitSnapshot: bigint('limit_snapshot', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [index('alert_user_month').on(t.userId, t.month)],
);

export const reallocationHistory = pgTable('reallocation_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  month: varchar('month', { length: 7 }).notNull(),
  fromCategory: varchar('from_category', { length: 64 }).notNull(),
  toCategory: varchar('to_category', { length: 64 }).notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

/** Cho streak (T50, Thắng): huy hiệu 7/14/30 ngày, lưu vĩnh viễn. */
export const badges = pgTable(
  'badges',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(), // streak_<số ngày>, theo thang mốc cá nhân hóa
    earnedAt: timestamp('earned_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('badge_user_code').on(t.userId, t.code)],
);

/** Thử thách tuần: một dòng mỗi user mỗi tuần (week_start = Thứ Hai, giờ VN). */
export const weeklyChallenges = pgTable(
  'weekly_challenges',
  {
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    weekStart: date('week_start', { mode: 'string' }).notNull(),
    category: varchar('category', { length: 64 }).notNull(),
    target: bigint('target', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 10 }).notNull(), // offered | active | skipped | won | lost
    swapped: boolean('swapped').notNull().default(false),
  },
  (t) => [uniqueIndex('challenge_user_week').on(t.userId, t.weekStart)],
);

/** Liên kết ngân hàng mô phỏng: chỉ 4 số cuối tài khoản. */
export const bankLinks = pgTable(
  'bank_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    bankCode: varchar('bank_code', { length: 16 }).notNull(),
    last4: varchar('last4', { length: 4 }).notNull(),
    linkedAt: timestamp('linked_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bank_link_user_account').on(t.userId, t.bankCode, t.last4)],
);

/** Chia tiền nhóm. payee_account là tài khoản nhận của chính người dùng (để tạo VietQR). */
export const splits = pgTable(
  'splits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 8 }).notNull(),
    title: varchar('title', { length: 80 }).notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    payeeBank: varchar('payee_bank', { length: 16 }).notNull(),
    payeeAccount: varchar('payee_account', { length: 19 }).notNull(),
    payeeName: varchar('payee_name', { length: 60 }).notNull(),
    transactionId: uuid('transaction_id'),
    /** Hạn trả (#14); null = không đặt. */
    dueDate: date('due_date', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [index('split_user').on(t.userId)],
);

export const splitMembers = pgTable(
  'split_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    splitId: uuid('split_id').notNull().references(() => splits.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 40 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    items: varchar('items', { length: 160 }),
    paid: bigint('paid', { mode: 'number' }).notNull().default(0),
    paidAt: timestamp('paid_at', { withTimezone: true, mode: 'string' }),
    note: varchar('note', { length: 300 }),
    /** Không dùng MoMo, nhãn "(ngoài MoMo)" (#14); null = chưa đặt. */
    external: boolean('external'),
  },
  (t) => [index('split_member_split').on(t.splitId)],
);

export * from './groupSchema';

/** Khoá chống ghi trùng cho API ghi tiền (Idempotency-Key), giữ 24 giờ; dọn lúc ghi, không có cron. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 100 }).notNull(),
    route: varchar('route', { length: 60 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    status: smallint('status'),
    response: jsonb('response'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('idempotency_user_key').on(t.userId, t.key), index('idempotency_created').on(t.createdAt)],
);

/**
 * Phiên chat: lịch sử ngắn và số lượt, để lượt nối tiếp vẫn có ngữ cảnh khi tin rơi vào instance serverless khác.
 * Hết hạn sau 6 giờ không dùng (CHAT_SESSION_TTL_MS), dọn khi ghi.
 */
export const chatSessions = pgTable(
  'chat_sessions',
  {
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sessionId: varchar('session_id', { length: 100 }).notNull(),
    turns: smallint('turns').notNull().default(0),
    history: jsonb('history').notNull().default(sql`'[]'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chat_session_user_session').on(t.userId, t.sessionId), index('chat_session_updated').on(t.updatedAt)],
);

/** Điều người dùng nhờ trợ lý nhớ qua các phiên (thêm khi người dùng bấm Lưu; xem và xoá ở Cài đặt). */
export const memoryNotes = pgTable(
  'memory_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    text: varchar('text', { length: 200 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('memory_note_user_text').on(t.userId, t.text)],
);

/** Khoản từ ngân hàng liên kết chưa phân loại (xem data/bankFeedTypes.ts). */
export const bankEvents = pgTable(
  'bank_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    bankLinkId: uuid('bank_link_id').notNull().references(() => bankLinks.id, { onDelete: 'cascade' }),
    bankCode: varchar('bank_code', { length: 16 }).notNull(),
    last4: varchar('last4', { length: 4 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    direction: varchar('direction', { length: 3 }).notNull(),
    windowFrom: timestamp('window_from', { withTimezone: true, mode: 'string' }).notNull(),
    windowTo: timestamp('window_to', { withTimezone: true, mode: 'string' }).notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    senderName: varchar('sender_name', { length: 60 }),
    memo: varchar('memo', { length: 120 }),
    status: varchar('status', { length: 12 }).notNull().default('pending'),
    txIds: jsonb('tx_ids').notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [index('bank_event_user_status').on(t.userId, t.status), index('bank_event_link_window').on(t.bankLinkId, t.windowTo)],
);

/** Trả góp mô phỏng (#14 mục 3): lịch trả tính từ total/months/purchase_date; paid_count = số kỳ đã ghi thành Hóa đơn. */
export const installments = pgTable(
  'installments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 80 }).notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    months: integer('months').notNull(),
    category: varchar('category', { length: 64 }).notNull(),
    purchaseDate: date('purchase_date', { mode: 'string' }).notNull(),
    merchant: varchar('merchant', { length: 120 }),
    fromTransaction: boolean('from_transaction').notNull().default(false),
    paidCount: integer('paid_count').notNull().default(0),
    paymentTxIds: jsonb('payment_tx_ids').notNull().default(sql`'[]'::jsonb`),
    budgetMoves: jsonb('budget_moves').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    canceledAt: timestamp('canceled_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [index('installment_user').on(t.userId, t.createdAt)],
);

/** Quỹ chung nhóm (#14): thành viên và các lần góp/chi lưu jsonb trong một dòng, đổi có điều kiện theo version. */
export const funds = pgTable(
  'funds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 8 }).notNull(),
    title: varchar('title', { length: 80 }).notNull(),
    category: varchar('category', { length: 64 }).notNull(),
    payeeBank: varchar('payee_bank', { length: 16 }),
    payeeAccount: varchar('payee_account', { length: 24 }),
    payeeName: varchar('payee_name', { length: 60 }),
    members: jsonb('members').notNull().default(sql`'[]'::jsonb`),
    entries: jsonb('entries').notNull().default(sql`'[]'::jsonb`),
    version: integer('version').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [index('fund_user').on(t.userId, t.createdAt)],
);
