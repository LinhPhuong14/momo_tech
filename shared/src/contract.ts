/**
 * API CONTRACT: nguồn sự thật giữa web (Thắng) và api (Linh).
 * Đổi file này = mở PR + báo cả nhóm trước khi merge.
 * Tiền: số nguyên VND. Ngày: 'YYYY-MM-DD'. Tháng: 'YYYY-MM'. Giờ: Asia/Ho_Chi_Minh.
 */

// ───────── Danh mục ─────────
export const DEFAULT_CATEGORY_KEYS = [
  'food',
  'transport',
  'shopping',
  'entertainment',
  'bills',
  'other',
] as const;
export type DefaultCategoryKey = (typeof DEFAULT_CATEGORY_KEYS)[number];
/** Danh mục tùy chỉnh dùng key `custom_<slug>`. */
export type CategoryKey = DefaultCategoryKey | `custom_${string}`;

export const CATEGORY_LABELS: Record<DefaultCategoryKey, string> = {
  food: 'Ăn uống',
  transport: 'Di chuyển',
  shopping: 'Mua sắm',
  entertainment: 'Giải trí',
  bills: 'Hóa đơn & Tiện ích',
  other: 'Khác',
};

/** Icon (tên trong web/src/components/Icon.tsx) của 6 danh mục mặc định. */
export const CATEGORY_ICONS: Record<DefaultCategoryKey, string> = {
  food: 'utensils',
  transport: 'car',
  shopping: 'shopping-bag',
  entertainment: 'film',
  bills: 'receipt',
  other: 'more-horizontal',
};

/** Icon cho danh mục tự tạo (US-02 rule 2: chọn từ preset). */
export const CUSTOM_CATEGORY_ICONS = ['tag', 'paw', 'gift', 'heart', 'book', 'coffee'] as const;
export type CustomCategoryIcon = (typeof CUSTOM_CATEGORY_ICONS)[number];

export function isDefaultCategory(key: string): key is DefaultCategoryKey {
  return (DEFAULT_CATEGORY_KEYS as readonly string[]).includes(key);
}

/** 1 = Thấp (bị cắt trước), 2 = Trung bình, 3 = Cao. */
export type Priority = 1 | 2 | 3;
export const PRIORITY_LABELS: Record<Priority, string> = { 1: 'Thấp', 2: 'Trung bình', 3: 'Cao' };

// ───────── Lỗi chung ─────────
export interface ApiError {
  /** fields: lỗi theo từng ô khi validate thất bại (400), ví dụ { email: 'Email không hợp lệ' }. */
  error: { code: string; message: string; fields?: Record<string, string> };
}

// ───────── Auth (mock SSO) ─────────
export interface DemoLoginRequest {
  account: 'demo1' | 'demo2';
  /**
   * POST /api/demo/clone: token của các bản thử đã mở trên máy này (tối đa 2, kể cả token đã quá hạn, trong 30 ngày).
   * Bản cùng mẫu còn tồn tại thì máy chủ dùng lại bản đó (200) thay vì tạo bản mới (201), nên thao tác cũ không mất.
   */
  resume?: string[];
}
export interface LoginResponse {
  token: string;
  user: { id: string; name: string; email?: string };
  /** Có ở /auth/login và /auth/register (FLOW 1.3): false → chuyển /onboarding. */
  has_budget?: boolean;
}

/** GET /api/me: tài khoản đang đăng nhập. demo = bản sao tài khoản mẫu (không đổi được mật khẩu, không xoá). */
export interface MeResponse {
  id: string;
  name: string;
  email: string;
  demo: boolean;
  /** Ngày lương 1..31: kỳ ngân sách bắt đầu từ ngày này (1 = tháng dương lịch). Tháng ngắn hơn thì bắt đầu ngày cuối tháng; 31 = "Cuối tháng" (ADR-024). */
  payday: number;
}
/** POST /api/me/paid-today → bắt đầu kỳ ngân sách mới từ hôm nay ("Tôi vừa nhận lương"). */
export interface PaidTodayResponse {
  /** Ngày lương mới (31 = cuối tháng). */
  payday: number;
  period_start: string;
  period_end: string;
  /** Kỳ mới chưa có ngân sách nên đã chép các mức của kỳ trước. */
  budget_copied: boolean;
  /** false: kỳ hiện tại vốn đã bắt đầu hôm nay, không đổi gì. */
  changed: boolean;
}
/** PATCH /api/me { name?, payday? } → MeResponse. POST /api/me/password { current_password, new_password } → 204. DELETE /api/me { password } → 204. */
export interface UpdateMeRequest {
  name?: string;
  /** 1..31 (31 = cuối tháng). Đổi ngày lương thì kỳ ngân sách hiện tại đổi theo; kỳ chưa có ngân sách sẽ điền sẵn từ kỳ trước. */
  payday?: number;
}
export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
}

/** FLOW 1.2. Lỗi: 400 (fields), 409 email đã đăng ký. */
export interface RegisterRequest {
  name: string;
  email: string;
  password: string; // ≥ 6 ký tự
}
/** FLOW 1.3. Lỗi: 401 sai mật khẩu, 404 chưa có tài khoản. demo1@test.com / demo123 mở bản sao demo riêng. */
export interface LoginRequest {
  email: string;
  password: string;
  /** Như DemoLoginRequest.resume: chỉ dùng khi email là tài khoản demo. */
  resume?: string[];
}

// ───────── Dashboard (US-01) ─────────
/** green < 70%, warning 70–90%, danger > 90% (spec US-01 rule 2). */
export type BudgetStatus = 'none' | 'green' | 'warning' | 'danger' | 'over';

export interface CategoryBudgetView {
  key: CategoryKey;
  label: string;
  icon: string;
  priority: Priority;
  /** null = chưa đặt ngân sách cho danh mục này. */
  limit: number | null;
  spent: number;
  /** limit - spent; âm khi vượt. null khi limit null. */
  remaining: number | null;
  /** 0..n, ví dụ 0.88. null khi limit null. */
  pct: number | null;
  status: BudgetStatus;
  /** true khi có cảnh báo chưa xử lý → hiện badge "Xem gợi ý". */
  hasAlert: boolean;
}

/**
 * Kỳ ngân sách theo ngày lương. `key` là 'YYYY-MM' của tháng chứa ngày đầu kỳ, dùng ở mọi chỗ trước đây là `month`.
 * payday 10: kỳ '2026-11' = 2026-11-10 → 2026-12-09.
 */
export interface PeriodInfo {
  key: string;
  payday: number;
  start: string;
  end: string;
  days: number;
  /** Tính cả hôm nay; 0 với kỳ đã qua. */
  daysLeft: number;
  /** Hôm nay là ngày thứ mấy của kỳ (1-based); 0 với kỳ chưa tới, = days với kỳ đã qua. */
  dayIndex: number;
}

export interface DashboardResponse {
  /** Khoá kỳ ('YYYY-MM'); với payday = 1 đúng là tháng dương lịch. */
  month: string;
  period?: PeriodInfo;
  totalLimit: number;
  totalSpent: number;
  categories: CategoryBudgetView[]; // đã sắp xếp: vượt/gần hết lên đầu
}

// ───────── Ngân sách (US-02) ─────────
export interface BudgetUpsertItem {
  key: CategoryKey;
  label?: string; // bắt buộc với custom_
  icon?: string;
  limit: number | null;
  priority: Priority;
}
/** POST /api/budget. Lỗi 400: không mục nào > 0, tháng đã qua, key trùng, danh mục tự tạo thiếu tên. */
export interface BudgetUpsertRequest {
  month: string;
  items: BudgetUpsertItem[];
}

export interface BudgetItemView {
  key: CategoryKey;
  label: string;
  icon: string;
  limit: number | null;
  priority: Priority;
}
/** GET /api/budget?month= và kết quả của POST /api/budget. */
export interface BudgetResponse {
  month: string;
  /** 6 danh mục mặc định theo thứ tự chuẩn, rồi tới danh mục tự tạo. */
  items: BudgetItemView[];
  /** false: tháng này chưa lưu, items chỉ là gợi ý điền sẵn. */
  saved: boolean;
  /** Tháng được chép sang khi tháng này chưa lưu (ví dụ '2026-11'); null nếu là 6 ô trống. */
  copiedFrom: string | null;
  /** Tháng có kỳ trả góp: câu giải thích ngân sách linh hoạt giảm bao nhiêu (#14 mục 3). */
  installment_note?: string | null;
}

/** POST /api/transactions/seed-demo (onboarding bước 3B). 409 nếu tháng này đã có giao dịch. */
export interface SeedDemoResponse {
  added: number;
}

/**
 * POST /api/transactions/import (onboarding bước 3A), body là nội dung file, `content-type: text/csv`.
 * Cột và quy tắc đọc ở `shared/src/csv.ts`. 400 `invalid_csv` nếu có dòng sai: không dòng nào được lưu.
 */
export interface ImportTransactionsResponse {
  added: number;
  /** Dòng trùng khoản đã ghi bị bỏ qua (?duplicates=skip). */
  skipped: number;
  /** Các tháng có giao dịch vừa nhập, tăng dần ('YYYY-MM'). */
  months: string[];
}

// ───────── Giao dịch ─────────
export interface CreateTransactionRequest {
  amount: number; // > 0
  category: CategoryKey;
  merchant?: string;
  date?: string; // mặc định hôm nay (VN)
  description?: string;
  /** Danh mục app đã gợi ý (GET /api/categorize); chỉ để đo tỉ lệ người dùng giữ nguyên gợi ý, không lưu. */
  suggested_category?: CategoryKey;
  /** Đã xác nhận khoản lớn bất thường (409 unusual_amount). */
  confirm_large?: boolean;
}

/** Cảnh báo trả kèm khi tạo giao dịch (US-03 rule 1–2). */
export interface BudgetAlert {
  category: CategoryKey;
  label: string;
  level: 'near' | 'over'; // near: ≥90%, over: ≥100%
  spent: number;
  limit: number;
  remaining: number; // âm khi vượt
  excess: number; // 0 khi near
  message: string; // ví dụ "Ngân sách Ăn uống còn lại 180.000đ"
}

export interface CreateTransactionResponse {
  transaction: { id: string; amount: number; category: CategoryKey; date: string };
  alert: BudgetAlert | null;
}

/** Một khoản chi trong lịch sử giao dịch. label/icon lấy theo ngân sách của tháng đó. */
export interface TransactionView {
  id: string;
  amount: number;
  category: CategoryKey;
  label: string;
  icon: string;
  merchant: string | null;
  date: string;
  description: string | null;
  /** Dấu phiên bản; gửi lại khi PATCH để phát hiện sửa trên bản cũ (409 edit_conflict). */
  version: string;
}

/**
 * Dòng thời gian của tài khoản demo (chỉ demo, tài khoản thật luôn enabled = false).
 * POST /api/timeline/sync: bù giao dịch cho các ngày đã trôi qua kể từ lần trước, theo nhịp chi của chính người dùng.
 */
export interface TimelineSyncResponse {
  enabled: boolean;
  /** Số giao dịch vừa sinh (0 khi đã đồng bộ hoặc request khác vừa làm). */
  added: number;
  /** Khoảng ngày vừa bù, null nếu không bù. */
  from: string | null;
  through: string | null;
}
/** POST /api/timeline/tick: một khoản chi "vừa xảy ra" lúc này (danh mục theo khung giờ), đã ghi vào sổ. */
export interface TimelineTickResponse {
  transaction: TransactionView | null;
  /** Câu ngắn cho người dùng, ví dụ "Vừa có khoản Ăn uống 45.000đ". */
  message: string | null;
}

/** GET /api/transactions?month=YYYY-MM: mới nhất trước. editable = false với tháng đã qua (FLOW 2.3). */
export interface TransactionsResponse {
  month: string;
  editable: boolean;
  total: number;
  items: TransactionView[];
}

/**
 * PATCH /api/transactions/:id: gửi trường cần đổi; merchant/description = '' để xoá. Trả về như POST (kèm cảnh báo nếu
 * danh mục mới chạm 90% hoặc vượt). Chỉ sửa / xoá (DELETE, 204) được khoản của tháng này, ngày mới cũng phải trong tháng này.
 */
export type UpdateTransactionRequest = Partial<Omit<CreateTransactionRequest, 'confirm_large'>> & {
  /** `version` của khoản lúc mở để sửa; khác bản hiện tại → 409 edit_conflict. */
  version?: string;
};

// ───────── Tái phân bổ (US-03) ─────────
export interface ReallocationSuggestion {
  fromCategory: CategoryKey;
  fromLabel: string;
  toCategory: CategoryKey;
  toLabel: string;
  transferAmount: number;
  fromRemainingAfter: number;
  fromPriority: Priority;
  /** Câu giải thích 1 dòng (template hoặc LLM). */
  explanation: string;
}
export interface ReallocationSuggestResponse {
  exceededCategory: CategoryKey;
  excess: number;
  suggestions: ReallocationSuggestion[];
  /** true khi không còn nguồn → UI hiện "Điều chỉnh tổng ngân sách". */
  noSource: boolean;
  lastAppliedAt: string | null;
}
export interface ReallocationApplyRequest {
  fromCategory: CategoryKey;
  toCategory: CategoryKey;
  transferAmount: number;
}

// ───────── Gợi ý (US-04) ─────────
export type PlatformKey = 'grabfood' | 'shopeefood' | 'shopee' | 'tiktok' | 'lazada' | 'baemin' | 'cgv' | 'grab' | 'be' | 'tiki';

export interface ComboItem {
  name: string;
  price: number;
  deeplink: string;
}

export interface RecommendationCard {
  id: string;
  type: 'food' | 'product' | 'combo';
  name: string;
  thumbnail_url: string;
  price_display: string;
  price_max: number;
  platform: string;
  platform_key: PlatformKey;
  deeplink: string;
  rating?: number | null;
  tag?: string | null;
  combo_items?: ComboItem[];
  /** Ưu đãi MoMo tốt nhất áp được cho món này (theo nền tảng/danh mục và giá tối đa); null nếu không có. */
  voucher?: MomoVoucher | null;
  /** Thẻ trong kế hoạch ăn uống một ngày: bữa của món này ("Bữa sáng", "Bữa trưa", "Bữa tối"). Thẻ gợi ý thường không có. */
  meal?: string | null;
}

/**
 * Ưu đãi thanh toán bằng MoMo. `sample = true`: dữ liệu minh hoạ (chưa nối nguồn ưu đãi thật), web phải ghi rõ
 * "Ví dụ minh hoạ". Số tiết kiệm do code tính theo số tiền giao dịch, không qua LLM.
 */
export interface MomoVoucher {
  id: string;
  title: string;
  description: string;
  category: CategoryKey | null;
  platform_key: PlatformKey | null;
  /** Đơn tối thiểu để áp dụng. */
  min_spend: number;
  /** Ước tính số tiền giảm cho giao dịch đang xét; null khi chưa biết số tiền. */
  saving: number | null;
  expires: string;
  deeplink: string;
  sample: boolean;
}

export interface SuggestionsResponse {
  category: CategoryKey;
  budget: number;
  cards: RecommendationCard[];
  /** Danh mục không có dữ liệu tuyển → link nền tảng chung. */
  platformLinks: { platform: string; icon: PlatformKey; url: string; label: string }[];
  message: string | null;
  /** budget_too_low: dưới mức tối thiểu (FLOW 4.4); no_match: có dữ liệu tuyển nhưng không món nào vừa ngân sách. */
  reason: 'budget_too_low' | 'no_match' | null;
  /** Ưu đãi MoMo cho danh mục này, tiết kiệm nhiều nhất trước (tối đa 3). */
  vouchers?: MomoVoucher[];
  /**
   * Chỉ Ăn uống: mức một bữa hợp lý, cùng số trợ lý dùng khi người dùng hỏi "ăn gì" mà không nêu số tiền. Bằng nửa phần chi
   * linh hoạt còn lại mỗi ngày (mọi mục trừ hóa đơn cố định), trong khoảng 30.000đ đến 80.000đ, không vượt phần Ăn uống còn
   * lại. null khi Ăn uống chưa đặt ngân sách hoặc còn dưới 30.000đ.
   */
  meal_cap?: number | null;
}

// ───────── Streak (US-05, FLOW 6) ─────────
/** met: chi ≤ mục tiêu; missed: vượt (streak về 0); no_data: không chi (không phạt); no_goal: tháng đó chưa có ngân sách. */
export type StreakDayStatus = 'met' | 'missed' | 'no_data' | 'no_goal';
export interface StreakDay {
  date: string;
  /** Đã chi trong ngày, không tính chi cố định (Hóa đơn & Tiện ích). */
  spent: number;
  goal: number | null;
  status: StreakDayStatus;
}
/**
 * Hồ sơ streak cá nhân hóa theo tỉ lệ ngày vượt mục tiêu trong 30 ngày trước tuần hiện tại:
 * steady (≤ 10%), building (≤ 35% hoặc chưa đủ 7 ngày có chi tiêu), recovering (> 35%).
 */
export type StreakProfile = 'steady' | 'building' | 'recovering';
/** Thang mốc huy hiệu theo hồ sơ: người hay vượt có mốc sớm hơn, người ít vượt có mốc xa hơn. */
export const STREAK_LADDERS: Record<StreakProfile, readonly number[]> = {
  steady: [7, 14, 30, 60],
  building: [3, 7, 14, 30],
  recovering: [2, 4, 7, 14, 30],
};
export type StreakBadgeCode = `streak_${number}`;
/** Voucher tặng theo huy hiệu: mốc càng xa giá trị càng cao (giảm tối đa, đơn tối thiểu), hạn 30 ngày từ ngày đạt. */
export const BADGE_VOUCHER_TIERS: readonly { upTo: number; value: number; minSpend: number }[] = [
  { upTo: 3, value: 10_000, minSpend: 50_000 },
  { upTo: 7, value: 20_000, minSpend: 80_000 },
  { upTo: 14, value: 30_000, minSpend: 120_000 },
  { upTo: 30, value: 50_000, minSpend: 200_000 },
  { upTo: Infinity, value: 80_000, minSpend: 300_000 },
];
export const BADGE_VOUCHER_DAYS = 30;
export function badgeVoucherReward(days: number): { value: number; minSpend: number } {
  const t = BADGE_VOUCHER_TIERS.find((x) => days <= x.upTo)!;
  return { value: t.value, minSpend: t.minSpend };
}
export interface StreakBadge {
  code: StreakBadgeCode;
  days: number;
  earned_at: string;
}
/**
 * Voucher tặng khi đạt huy hiệu chuỗi ngày: mỗi huy hiệu một voucher, mốc càng xa giá trị càng cao, hạn 30 ngày từ
 * ngày đạt. `sample = true`: ưu đãi minh hoạ, chưa nối kho voucher thật của MoMo; web phải ghi rõ.
 */
export interface BadgeVoucher {
  /** Mã hiển thị, ổn định theo người dùng và huy hiệu, vd "VN7-3FA9C1". */
  code: string;
  badge: StreakBadgeCode;
  days: number;
  /** Vd "Giảm 20.000đ khi trả bằng MoMo". */
  title: string;
  /** Số tiền giảm tối đa. */
  value: number;
  /** Đơn tối thiểu để dùng. */
  min_spend: number;
  /** Ngày đạt huy hiệu (YYYY-MM-DD, giờ VN). */
  earned_at: string;
  /** Hạn dùng (YYYY-MM-DD). */
  expires: string;
  expired: boolean;
  sample: true;
}
/** GET /api/streak, PATCH /api/streak/goal. */
export interface StreakResponse {
  /** Số ngày liên tiếp đạt mục tiêu; hôm nay được tính ngay khi đã chi mà vẫn trong mục tiêu. */
  streak_count: number;
  /** Mục tiêu hôm nay (tự tính, có thể được nới cho hồ sơ recovering, hoặc người dùng đặt); null khi tháng này chưa có ngân sách. */
  daily_goal: number | null;
  /** (Ngân sách tháng − chi cố định) / số ngày trong tháng, làm tròn 1.000đ. */
  auto_goal: number | null;
  goal_overridden: boolean;
  today_spent: number;
  /** on_track: đã chi, còn trong mục tiêu; over: vượt, streak về 0 sau 23:59; no_data: chưa chi gì. */
  today_status: 'on_track' | 'over' | 'no_data' | 'no_goal';
  goal_met_today: boolean;
  badges: StreakBadge[];
  /** Huy hiệu vừa đạt ở lần gọi này: web ăn mừng một lần. */
  just_earned: StreakBadgeCode[];
  /** Voucher của các huy hiệu đã đạt, mới nhất trước (một voucher mỗi huy hiệu). */
  vouchers: BadgeVoucher[];
  next_milestone: number | null;
  /** Hồ sơ của tuần này (đổi tối đa 1 lần/tuần, tính lại mỗi thứ hai). */
  profile: StreakProfile;
  /** Thang mốc của người dùng; huy hiệu đã đạt ở thang cũ vẫn giữ trong `badges`. */
  milestones: number[];
  /** Câu giải thích vì sao có thang mốc và mục tiêu này; mọi con số do hệ thống tính. */
  reason: string;
}
export interface StreakHistoryResponse {
  /** Cũ → mới. Kiểu ?days: ngày cuối là hôm nay. Kiểu ?month: từ ngày đầu tháng ngân sách tới hết tháng hoặc hôm nay. */
  days: StreakDay[];
  /** Chỉ khi gọi ?month=YYYY-MM (khoá tháng ngân sách theo ngày nhận lương). */
  period?: {
    month: string;
    /** Ngày đầu và ngày cuối của tháng ngân sách (YYYY-MM-DD); end có thể sau hôm nay. */
    start: string;
    end: string;
    /** Tháng trước / sau xem được; null khi hết (tối đa 12 tháng trước, không quá tháng hiện tại). */
    prev: string | null;
    next: string | null;
  };
}
/** PATCH /api/streak/goal. null = dùng lại mức tự tính. */
export interface StreakGoalRequest {
  daily_goal: number | null;
}

// ───────── Trợ lý tài chính trên Tổng quan (nhận định, dự báo, nhịp chi) ─────────
/**
 * Cảnh báo tiêu nhanh đầu kỳ: tỉ lệ ngân sách linh hoạt (không tính Hóa đơn) đã chi vượt xa tỉ lệ ngày đã qua.
 * Ví dụ "Đã tiêu 45% ngân sách sau 5/30 ngày". Chỉ bật trong nửa đầu kỳ.
 */
export interface PaceAlert {
  spentPct: number;
  dayIndex: number;
  days: number;
  spent: number;
  budget: number;
  message: string;
}

/**
 * Dự báo một danh mục tới cuối kỳ bằng mô phỏng nhịp chi (cùng mô hình với màn Mô phỏng, `SimModel` / `runSim`).
 * Không tính Hóa đơn & Tiện ích.
 */
export interface CategoryForecast {
  key: CategoryKey;
  label: string;
  icon: string;
  limit: number;
  spent: number;
  /** VND/ngày dự kiến cho các ngày còn lại sau hôm nay: (projected − spent) / số ngày còn lại; 0 ở ngày cuối kỳ. */
  dailyRate: number;
  /** Dự kiến chi tới cuối kỳ (trung vị các lần mô phỏng). */
  projected: number;
  /** projected − limit, 0 nếu không vượt. */
  overBy: number;
  /**
   * Ngày dự kiến chạm 90% / 100%: ngày đường trung vị cộng dồn cắt mốc (ít nhất một nửa số lần mô phỏng đã chạm);
   * null nếu không chạm trong kỳ. Đã chạm thì là hôm nay.
   */
  date90: string | null;
  date100: string | null;
}

export type InsightKind = 'forecast_over' | 'pace' | 'week_jump' | 'weekday_pattern' | 'per_day' | 'on_track';
export type InsightActionKind = 'simulate' | 'reallocate' | 'budget' | 'transactions';
export interface DailyInsight {
  kind: InsightKind;
  /** Một câu ngắn. Số liệu do code tính; LLM (nếu bật) chỉ viết lại và bị kiểm số. */
  text: string;
  /** Câu mẫu do code ghép, luôn có (dùng khi LLM lỗi). */
  fallback: string;
  category: CategoryKey | null;
  action: { kind: InsightActionKind; label: string; category: CategoryKey | null } | null;
  /** 'template' | 'llm'. */
  source: 'template' | 'llm';
}

/** GET /api/insights: một lần gọi khi mở Tổng quan, không cần cron. */
export interface InsightsResponse {
  period: PeriodInfo;
  /** Ngân sách linh hoạt còn lại chia đều cho số ngày còn lại của kỳ, làm tròn xuống 1.000đ; null nếu chưa có ngân sách. */
  perDayLeft: number | null;
  flexibleRemaining: number | null;
  pace: PaceAlert | null;
  forecast: CategoryForecast[];
  insight: DailyInsight | null;
}

// ───────── Thử trước khi chi ─────────
/** POST /api/simulate: chỉ tính, không ghi gì. */
export interface SimulateSpendRequest {
  amount: number;
  category: CategoryKey;
}
export interface SimulateSpendResponse {
  amount: number;
  category: CategoryKey;
  label: string;
  /** null nếu danh mục chưa đặt ngân sách. */
  limit: number | null;
  remainingBefore: number | null;
  remainingAfter: number | null;
  status: 'ok' | 'near' | 'over' | 'no_budget';
  /** Mỗi ngày còn chi được (ngân sách linh hoạt) trước / sau khoản này, tới hết kỳ. */
  perDayBefore: number | null;
  perDayAfter: number | null;
  /** Streak: chi cố định (Hóa đơn) không ảnh hưởng. */
  streak: { count: number; dailyGoal: number | null; todaySpent: number; breaks: boolean; affected: boolean };
  /** Nguồn lấy bù khi khoản này làm danh mục vượt (engine tái phân bổ). */
  suggestions: ReallocationSuggestion[];
  noSource: boolean;
  /** Câu tóm tắt do code ghép. */
  summary: string;
  /** Ưu đãi MoMo áp được cho khoản này (tối đa 2), tiết kiệm nhiều nhất trước. */
  vouchers?: MomoVoucher[];
}

// ───────── Gợi ý danh mục, ghi chi bằng lời / ảnh ─────────
export type CategorizeSource = 'rule' | 'history' | 'llm';
/** GET /api/categorize?merchant=&description=: luật từ khoá → lịch sử của chính người dùng → LLM (không gửi tên nơi chi). */
export interface CategorizeResponse {
  category: CategoryKey | null;
  label: string | null;
  source: CategorizeSource | null;
}

export interface ParsedTransaction {
  amount: number;
  category: CategoryKey;
  label: string;
  date: string;
  description: string;
  merchant: string | null;
  /** Đoạn chữ gốc đã tách ra khoản này. */
  text: string;
}
/** POST /api/transactions/parse { text } hoặc /parse-receipt { image }: chỉ đề xuất, người dùng bấm "Lưu" mới ghi. */
export interface ParseTransactionsResponse {
  items: ParsedTransaction[];
  source: 'parser' | 'llm' | 'vision';
  /** Câu báo khi không tách được gì, hoặc giải thích kèm theo kết quả (khoản thu hay nợ bị bỏ qua, ngày kỳ trước đổi về hôm nay). */
  message: string | null;
}
export interface ParseTransactionsRequest {
  text: string;
}
/** image: data URL base64 (jpeg/png/webp, ≤ 4MB). 501 `vision_disabled` khi chưa cấu hình mô hình đọc ảnh. */
export interface ParseReceiptRequest {
  image: string;
}

// ───────── Đề xuất ngân sách kỳ sau ─────────
export interface BudgetProposalItem {
  key: CategoryKey;
  label: string;
  icon: string;
  priority: Priority;
  current: number | null;
  proposed: number | null;
  /** Trung bình đã chi các kỳ gần nhất (tối đa 3). */
  avgSpent: number;
  /** Lần tái phân bổ nhận vào (+) / cho đi (−) trong các kỳ đó. */
  reallocIn: number;
  reallocOut: number;
  reason: string | null;
}
/** GET /api/budget/proposal: đề xuất cho kỳ kế tiếp; tổng không vượt tổng hiện tại (thấp hơn = phần có thể để dành). Lưu bằng POST /api/budget. */
export interface BudgetProposalResponse {
  month: string;
  basedOn: string[];
  totalCurrent: number;
  totalProposed: number;
  items: BudgetProposalItem[];
  /** false khi chưa đủ dữ liệu (chưa có kỳ nào trọn vẹn). */
  ready: boolean;
}

// ───────── Chat (US-06) ─────────
export type ChatIntent = 'financial_query' | 'recommendation_query' | 'out_of_scope' | 'limit_reached';

export interface ChatRequest {
  message: string;
  session_id: string;
  /** Mã đề xuất (đổi ngân sách hoặc khoản chi) còn mở ở tin trả lời ngay trước: câu "đồng ý"/"thôi" sẽ xác nhận/huỷ nó. */
  pending_proposal_id?: string;
  /** Câu đến từ micro (nhận dạng giọng nói): máy chủ phân loại ý định trước khi định tuyến. */
  voice?: boolean;
  /** Các bản nghe khác của trình duyệt (SpeechRecognition maxAlternatives), tối đa 5; máy chủ chọn bản hợp lý nhất. */
  voice_alternatives?: string[];
}

/** POST /api/voice/intent {text, alternatives?}: câu nói qua micro là ghi chi, tính thử, tìm món, hỏi số liệu hay đổi hạn mức; kèm món nhận ra. */
export interface VoiceIntentResponse {
  intent: 'capture' | 'whatif' | 'search' | 'question' | 'budget_change';
  amount: number | null;
  product: { text: string; match: { id: string; name: string; category: string; type: string } | null } | null;
  /** false: câu mơ hồ và model không trả lời kịp, intent là đoán theo luật. */
  confident: boolean;
  source: 'rule' | 'llm';
  /** Câu máy chủ dùng để hiểu: bản nghe tốt nhất, đã sửa chữ nghe nhầm. */
  text?: string;
  /** Chỗ đã sửa ("trà xữa" → "trà sữa"); rỗng khi không sửa gì. */
  fixes?: { from: string; to: string }[];
}

export interface ChatResponse {
  reply: string;
  turn_count: number;
  max_turns: number;
  intent: ChatIntent;
  recommendation_cards: RecommendationCard[] | null;
  /** Chỉ với câu nói: câu máy chủ đã hiểu, khi khác câu trình duyệt nghe (đã sửa chữ nghe nhầm hoặc chọn bản nghe khác). */
  voice_text?: string;
  /** Có khi trợ lý soạn đề xuất đổi hạn mức: web hiện bảng xem trước, chưa ghi gì cho tới khi người dùng xác nhận. */
  budget_change?: BudgetChangeProposal | null;
  /** Lượt này người dùng trả lời "đồng ý" / "thôi" cho đề xuất ngay trước đó. */
  budget_change_result?: { proposal_id: string; status: BudgetChangeStatus } | null;
  /** Có khi trợ lý soạn sẵn khoản chi để ghi, sửa hoặc xoá: web hiện thẻ xem trước, chưa ghi gì cho tới khi người dùng bấm. */
  tx_change?: TxChangeProposal | null;
  /** Lượt này người dùng trả lời "đồng ý" / "thôi" cho thẻ khoản chi ngay trước đó. */
  tx_change_result?: { proposal_id: string; status: TxChangeStatus; alerts?: BudgetAlert[]; undo_id?: string } | null;
  /** Có khi người dùng nhờ Ví nhớ (hoặc quên) một điều: web hiện thẻ xem trước, chưa lưu cho tới khi người dùng bấm. */
  memory_change?: MemoryChangeProposal | null;
  /** Lượt này người dùng trả lời "đồng ý" / "thôi" cho thẻ ghi nhớ ngay trước đó. */
  memory_change_result?: { proposal_id: string; status: MemoryChangeStatus } | null;
  /** Có khi người dùng hỏi hay muốn nhận / đổi / bỏ qua thử thách tuần: web hiện thẻ thử thách (bấm mới đổi, qua /api/challenge/*). */
  challenge?: WeeklyChallenge | null;
  /** Có khi người dùng nhờ chia tiền nhóm ("chia tiền lẩu 4 người 1tr2"): bản nháp để mở màn Chia tiền nhóm điền sẵn. */
  split_draft?: SplitDraft | null;
  /** "Vừa mua … trả góp 6 tháng": bản nháp lịch trả góp để bấm Lưu (POST /api/installments). */
  installment_draft?: InstallmentDraft | null;
  /** "Phân loại giúp mình mấy khoản ngân hàng": tối đa 5 khoản chưa phân loại kèm gợi ý; thẻ gọi POST /api/bank/events/:id/classify hoặc /skip. */
  bank_events?: BankEventView[];
  /**
   * Câu hỏi tiếp theo gợi ý (tối đa 3): web hiện thành nút dưới tin trả lời mới nhất, bấm là gửi đúng câu đó.
   * Thay cho câu "Hỏi Ví ... để ..." cuối câu trả lời (Linh 02/12).
   */
  suggestions?: string[];
}

/**
 * Bản nháp chia tiền soạn trong chat. Chưa tạo gì: người dùng mở màn Chia tiền nhóm (điền sẵn tên, tổng, từng người),
 * chọn tài khoản nhận rồi bấm Tạo (POST /api/splits).
 */
export interface SplitDraft {
  title: string;
  total: number;
  /** Những người trả lại cho người dùng (không gồm người dùng); chưa có tên thì "Người 2", "Người 3"… */
  members: { name: string; amount: number }[];
  own_share: number;
  /** Người hay chia cùng gần đây (mới nhất, nhiều lần nhất trước) để chọn thay cho "Người 2"… (#14). */
  suggested_people?: string[];
  /**
   * Chia một khoản chi đã ghi: gửi kèm POST /api/splits (transactionId). Khi tạo, khoản chi đó còn lại đúng phần của bạn;
   * xoá khoản chia thì trả về số cũ. 409 already_split, 400 own_share_zero.
   */
  transaction_id?: string;
}

// ───────── Trả góp / mua trước trả sau, mô phỏng (#14 mục 3) ─────────
/**
 * Lịch chia đều, chưa tính phí (phí thật tuỳ nơi cho trả góp, Ví không bịa). Kỳ đầu là ngày đầu kỳ ngân sách sau ngày mua.
 * Tới mỗi kỳ, Ví ghi một khoản Hóa đơn "Trả góp <tên> kỳ i/n" và chuyển số đó từ các mục chi linh hoạt sang Hóa đơn.
 */
export interface InstallmentPaymentView {
  index: number;
  /** YYYY-MM-DD */
  due: string;
  amount: number;
  /** canceled: kỳ sau khi đã huỷ khoản trả góp. */
  status: 'paid' | 'upcoming' | 'canceled';
}
export interface InstallmentView {
  id: string;
  title: string;
  total: number;
  months: number;
  /** Mục của món hàng; các kỳ trả ghi vào Hóa đơn. */
  category: CategoryKey;
  purchase_date: string;
  created_at: string;
  canceled: boolean;
  payments: InstallmentPaymentView[];
  /** Đã ghi (đã tới hạn). */
  paid: number;
  /** Còn phải trả ở các kỳ sau. */
  remaining: number;
  next: { index: number; due: string; amount: number; days_until: number } | null;
}
/** GET /api/installments */
export interface InstallmentsResponse {
  installments: InstallmentView[];
  /** Tổng kỳ trả góp trong kỳ ngân sách này và kỳ sau. */
  this_period: { month: string; amount: number };
  next_period: { month: string; amount: number };
  /** "Ngân sách các mục chi linh hoạt tháng này giảm X vì kỳ trả góp…"; null khi tháng này không có kỳ nào. */
  note: string | null;
}
/**
 * POST /api/installments (idempotent theo Idempotency-Key). Hoặc nêu món mới (title, total), hoặc chuyển một khoản chi
 * đã ghi trong kỳ này (transaction_id): khoản đó gỡ khỏi tháng này, thay bằng các kỳ trả góp.
 * 400 months_out_of_range | too_small | not_convertible; 404 not_found. Trả InstallmentView (201).
 */
export interface CreateInstallmentRequest {
  title?: string;
  total?: number;
  /** 2–24; thường 3, 6, 12. */
  months: number;
  category?: CategoryKey;
  transaction_id?: string;
  /** Ngày mua, mặc định hôm nay; tối đa 62 ngày trước. */
  purchase_date?: string;
}
/** DELETE /api/installments/:id: huỷ các kỳ chưa tới hạn, trả lại ngân sách các tháng đó. Chưa trả kỳ nào và chuyển từ khoản chi thì ghi lại khoản chi đó. */
export interface CancelInstallmentResponse {
  installment: InstallmentView;
  restored_transaction_id: string | null;
}
/** Thẻ trong chat "vừa mua … trả góp 6 tháng": bấm Lưu thì gửi POST /api/installments với các trường này. */
export interface InstallmentDraft {
  title: string;
  total: number;
  months: number;
  category: CategoryKey;
  /** Mỗi kỳ (kỳ đầu có thể lớn hơn vài nghìn vì phần lẻ). */
  per_month: number;
  first_due: string;
}

// ───────── Quỹ chung nhóm (#14) ─────────
/**
 * Nhóm góp trước vào một quỹ do bạn giữ (chuyến đi, tiền nhà), mỗi khoản chi trừ vào quỹ. Chỉ phần bạn tự góp tính vào
 * ngân sách cá nhân (ghi thành một khoản chi "Góp quỹ …"); khoản chi từ quỹ thì không.
 */
export interface FundMemberView {
  id: string;
  name: string;
  is_me: boolean;
  /** Mức cam kết góp; 0 = không đặt. */
  pledge: number;
  contributed: number;
  /** Còn thiếu so với mức cam kết. */
  owed: number;
  /** Nội dung chuyển khoản để Ví tự nhận ra lần góp ("QABCD NAM"); null với chính bạn. */
  memo: string | null;
  /** VietQR góp phần còn thiếu vào tài khoản quỹ; null khi không đặt tài khoản hoặc đã đủ. */
  qr: string | null;
}
export interface FundEntryView {
  id: string;
  kind: 'contribution' | 'expense';
  member_id: string | null;
  member_name: string | null;
  amount: number;
  description: string;
  date: string;
  /** bank = tự khớp từ tiền về ngân hàng liên kết. */
  source: 'manual' | 'bank';
}
export interface FundView {
  id: string;
  code: string;
  title: string;
  category: CategoryKey;
  created_at: string;
  closed: boolean;
  payee: { bankCode: string; bankShort: string; accountMask: string; name: string } | null;
  members: FundMemberView[];
  /** Mới nhất trước. */
  entries: FundEntryView[];
  pledged: number;
  contributed: number;
  spent: number;
  /** contributed − spent. */
  balance: number;
  /** Phần bạn đã góp (đã tính vào ngân sách cá nhân). */
  my_contribution: number;
  /** spent chia đều cho số thành viên: mỗi người đã "tiêu" bao nhiêu từ quỹ. */
  spent_per_member: number;
}
export interface FundsResponse {
  funds: FundView[];
}
/** POST /api/funds (idempotent). members không gồm bạn; my_pledge là phần bạn cam kết góp. 400 invalid_input | unknown_bank. */
export interface CreateFundRequest {
  title: string;
  category?: CategoryKey;
  my_pledge?: number;
  members: { name: string; pledge?: number }[];
  /** Tài khoản nhận tiền góp (để có VietQR và tự khớp tiền về); bỏ trống thì chỉ đánh dấu tay. */
  payee?: { bankCode: string; account: string; name: string };
}
/** POST /api/funds/:id/contributions (idempotent). Góp của chính bạn thì ghi thêm một khoản chi cá nhân. Trả FundView. */
export interface FundContributionRequest {
  member_id: string;
  amount: number;
  date?: string;
}
/** POST /api/funds/:id/expenses (idempotent). 400 over_balance khi quỹ không đủ. Trả FundView. */
export interface FundExpenseRequest {
  amount: number;
  description: string;
  date?: string;
}

/** GET /api/splits/people: những người bạn hay chia tiền cùng (#14). */
export interface SplitPerson {
  name: string;
  /** Số lần chia cùng. */
  count: number;
  /** Lần gần nhất (ISO). */
  last_at: string;
  /** Họ còn nợ bạn bao nhiêu, cộng mọi khoản chưa trả xong. */
  owed: number;
  /** Không dùng MoMo (đặt một lần, áp cho các lần chia sau). */
  external: boolean;
}
/** POST /api/splits/people/external: đặt một lần người này có dùng MoMo không; áp cho mọi khoản chia của người đó. */
export interface SplitPersonExternalRequest {
  name: string;
  external: boolean;
}
export interface SplitPeopleResponse {
  people: SplitPerson[];
  /** Tên có thể là cùng một người ("Tùng", "Xuân Tùng", "tung"): web hỏi người dùng có gộp không. */
  maybe_same: string[][];
}

// ───────── Ví ghi nhớ: điều người dùng nhờ trợ lý nhớ qua các phiên chat ─────────
/** Số ghi nhớ tối đa mỗi người dùng và độ dài tối đa một ghi nhớ. */
export const MEMORY_MAX_NOTES = 10;
export const MEMORY_NOTE_MAX_CHARS = 160;
export interface MemoryNote {
  id: string;
  text: string;
  created_at: string; // ISO
}
/** GET /api/memory: cũ nhất trước. DELETE /api/memory/:id xoá một ghi nhớ (404 nếu không có). */
export interface MemoryListResponse {
  notes: MemoryNote[];
  max: number;
}
/** add: nhớ một điều mới; delete: quên một điều đang nhớ. */
export type MemoryChangeKind = 'add' | 'delete';
export interface MemoryChangeProposal {
  /** Token ký (tự chứa thay đổi và hạn dùng, chỉ hợp lệ với user này), bắt đầu bằng "mem.". */
  id: string;
  kind: MemoryChangeKind;
  text: string;
  /** delete: mã ghi nhớ sẽ xoá. */
  note_id: string | null;
  expires_at: string;
}
export type MemoryChangeStatus = 'applied' | 'cancelled' | 'expired';
/** POST /api/chat/memory/{confirm,cancel}: body như BudgetChangeActionRequest. 410 `proposal_expired`; 409 `stale_proposal` (đã nhớ / đã quên rồi, hoặc đã đủ số ghi nhớ). */
export interface MemoryChangeActionResponse {
  proposal_id: string;
  status: Exclude<MemoryChangeStatus, 'expired'>;
  reply: string;
}

// ───────── Ghi / sửa / xoá khoản chi từ chat ─────────
/** add: ghi khoản mới (từ câu kể, ví dụ "cà phê 45k sáng nay"); edit: đổi số tiền hoặc danh mục; delete: xoá. */
export type TxChangeKind = 'add' | 'edit' | 'delete';
export interface TxChangeItem {
  amount: number;
  category: CategoryKey;
  label: string;
  date: string;
  description: string;
  merchant: string | null;
}
/** Danh mục kèm hạn mức và đã chi kỳ này (trước thay đổi), để thẻ tính "còn lại" và cho chọn lại danh mục. */
export interface TxChangeCategory {
  key: CategoryKey;
  label: string;
  icon: string;
  limit: number | null;
  spent: number;
}
/**
 * Bản xem trước khoản chi soạn trong chat. Chỉ ghi khi người dùng bấm (POST /api/chat/tx-change/confirm) hoặc trả lời
 * đồng ý ngay ở tin kế tiếp (gửi kèm `pending_proposal_id`). Hết hạn sau 15 phút; mỗi đề xuất chỉ ghi được một lần.
 */
export interface TxChangeProposal {
  /** Token ký (tự chứa thay đổi và hạn dùng, chỉ hợp lệ với user này), bắt đầu bằng "tx.". */
  id: string;
  kind: TxChangeKind;
  /** add: các khoản sẽ ghi (tối đa 10); edit/delete: đúng một khoản hiện có. */
  items: TxChangeItem[];
  /** edit/delete: mã khoản chi hiện có. */
  tx_id: string | null;
  /** edit: khoản sau khi sửa. */
  after: TxChangeItem | null;
  categories: TxChangeCategory[];
  days_left: number;
  /** Câu giải thích kèm theo: khoản thu hay nợ bị bỏ qua, ngày kỳ trước đổi về hôm nay. */
  notes: string[];
  expires_at: string;
}
export type TxChangeStatus = 'applied' | 'cancelled' | 'expired';
/** Người dùng sửa trên thẻ trước khi lưu (chỉ với add): đổi danh mục hoặc bỏ một dòng. Số tiền và ngày giữ nguyên. */
export interface TxChangeEdit {
  index: number;
  category?: CategoryKey;
  skip?: boolean;
}
export interface TxChangeActionRequest {
  session_id: string;
  proposal_id: string;
  edits?: TxChangeEdit[];
}
/** POST /api/chat/tx-change/{confirm,cancel}. 410 `proposal_expired`: mã sai / hết hạn; 409 `stale_proposal`: đã lưu rồi, khoản đã đổi, hoặc kỳ đã sang. */
export interface TxChangeActionResponse {
  proposal_id: string;
  status: Exclude<TxChangeStatus, 'expired'>;
  reply: string;
  /** add: mã các khoản vừa ghi. */
  transaction_ids?: string[];
  /** Danh mục chạm 90% hoặc vượt sau khi ghi (giống POST /api/transactions). */
  alerts?: BudgetAlert[];
  /** Mã hoàn tác cho nút "Hoàn tác" trên thẻ (token ký, bắt đầu bằng "txu.", dùng một lần trong 30 phút). */
  undo_id?: string;
}
export interface TxChangeUndoRequest {
  session_id: string;
  undo_id: string;
}
/**
 * POST /api/chat/tx-change/undo: đảo ngược đúng thay đổi vừa lưu từ thẻ (bỏ các khoản vừa ghi, ghi lại khoản vừa xoá,
 * trả khoản vừa sửa về số cũ). 410 `undo_expired`: mã sai / quá 30 phút; 409 `stale_undo`: đã hoàn tác rồi, khoản chi đã
 * đổi ở nơi khác, hoặc kỳ đã sang.
 */
export interface TxChangeUndoResponse {
  status: 'undone';
  reply: string;
  /** Ghi lại khoản vừa xoá hoặc trả về số cũ làm danh mục chạm 90% / vượt. */
  alerts?: BudgetAlert[];
}

/** Một danh mục trong đề xuất đổi ngân sách từ chat; mọi số do hệ thống tính. */
export interface BudgetChangeItem {
  key: CategoryKey;
  label: string;
  icon: string;
  /** Hạn mức hiện tại; null = danh mục chưa đặt hạn mức. */
  current: number | null;
  proposed: number;
  /** Đã chi kỳ này. */
  spent: number;
  /** proposed − spent; âm là vẫn vượt sau khi đổi. */
  remaining_after: number;
  /** Mỗi ngày còn tiêu được sau khi đổi (làm tròn xuống 1.000đ); 0 khi hết hoặc vượt. */
  per_day_after: number;
}
/**
 * Đề xuất đổi hạn mức kỳ này, soạn trong chat. Chỉ áp dụng khi người dùng bấm "Xác nhận"
 * (POST /api/chat/budget-change/confirm) hoặc trả lời đồng ý ngay ở tin kế tiếp (gửi kèm `pending_proposal_id`).
 * Hết hạn sau 15 phút; không áp dụng được nếu hạn mức đã bị đổi ở nơi khác (kể cả đã xác nhận rồi).
 */
export interface BudgetChangeProposal {
  /** Token ký (tự chứa thay đổi và hạn dùng, chỉ hợp lệ với user này); gửi lại khi xác nhận / huỷ. */
  id: string;
  month: string;
  /** "tháng 11/2026" hoặc "kỳ 05/11 → 04/12". */
  period_label: string;
  items: BudgetChangeItem[];
  /** Tổng hạn mức mọi danh mục, trước và sau khi đổi. */
  total_current: number;
  total_proposed: number;
  days_left: number;
  /** Chuyển hạn mức giữa 2 danh mục (tổng không đổi): được ghi vào lịch sử tái phân bổ. */
  transfer: boolean;
  expires_at: string;
}
export type BudgetChangeStatus = 'applied' | 'cancelled' | 'expired';
export interface BudgetChangeActionRequest {
  session_id: string;
  proposal_id: string;
}
/** POST /api/chat/budget-change/{confirm,cancel}. 410 `proposal_expired`: mã sai / hết hạn; 409 `stale_proposal`: hạn mức đã đổi từ lúc đề xuất. */
export interface BudgetChangeActionResponse {
  proposal_id: string;
  status: Exclude<BudgetChangeStatus, 'expired'>;
  /** Câu hiện trong chat. */
  reply: string;
}

export const CHAT_MAX_TURNS = 20;
/** Gợi ý đầu chat: chỉ các câu đã đạt QC trợ lý 02/12 (dẫn người thử vào luồng chạy tốt). */
export const QUICK_REPLIES = [
  'Giải thích vì sao tháng này mình sắp vượt',
  'Không muốn cắt giải trí, còn cách nào khác để dư ra 300k',
  'Mua iphone 30 triệu trả góp 3 tháng có ổn không',
  'Gợi ý ăn gì hôm nay?',
] as const;

// ───────── Thử thách tuần ─────────
/** offered: vừa đề xuất, chờ nhận; active: đã nhận; skipped: bỏ qua (hoặc không nhận trước khi tuần kết thúc). */
export type ChallengeStatus = 'offered' | 'active' | 'skipped' | 'won' | 'lost';
export type ChallengeBadgeCode = `challenge_${number}`;
/** Số tuần thắng để nhận huy hiệu thử thách (không cần liên tiếp). */
export const CHALLENGE_MILESTONES = [1, 3, 5, 10] as const;
export interface WeeklyChallenge {
  /** Thứ Hai, YYYY-MM-DD. */
  week_start: string;
  /** Chủ Nhật. */
  week_end: string;
  category: CategoryKey;
  label: string;
  icon: string;
  /** Trần chi của danh mục trong tuần, VND. */
  target: number;
  /** Đã chi danh mục này trong tuần, tính tới hôm nay. */
  spent: number;
  /** Chi theo từng ngày Thứ Hai → Chủ Nhật; ngày chưa tới là 0. */
  daily: number[];
  /** Số ngày còn lại tính cả hôm nay; 0 khi tuần đã kết thúc. */
  days_left: number;
  status: ChallengeStatus;
  /** Còn được đổi danh mục (1 lần/tuần, chỉ khi chưa nhận) và còn danh mục khác để đổi. */
  can_swap: boolean;
  /** Câu giải thích vì sao chọn danh mục và mức này; số liệu do hệ thống tính. */
  reason: string;
}
/** GET /api/challenge và các POST /api/challenge/{accept,swap,skip}. */
export interface ChallengeResponse {
  /** null khi chưa có danh mục nào đặt hạn mức. */
  challenge: WeeklyChallenge | null;
  /** Kết quả tuần trước (để báo thắng/thua một lần ở tuần mới); null nếu tuần trước không nhận thử thách. */
  last_result: WeeklyChallenge | null;
  won_total: number;
  badges: { code: ChallengeBadgeCode; weeks: number; earned_at: string }[];
  /** Huy hiệu vừa đạt ở lần gọi này. */
  just_earned: ChallengeBadgeCode[];
}

// ───────── Tổng kết tháng ─────────
export type WrappedCardKind = 'top_category' | 'biggest_day' | 'reallocations' | 'longest_streak' | 'vs_prev';
export interface WrappedCard {
  kind: WrappedCardKind;
  title: string;
  /** Con số chính của thẻ, đã định dạng ("42%", "×3,2", "9 ngày"). */
  value: string;
  /** Dòng phụ dưới con số (tên danh mục, ngày…). */
  detail: string;
  /** Một câu diễn đạt; mọi con số trong câu do hệ thống tính. */
  line: string;
  icon: string;
}
/** Chỉ phần trăm và số đếm: dùng để vẽ ảnh chia sẻ, không có số tiền tuyệt đối hay tên. */
export interface WrappedShare {
  month: string;
  top_category: { label: string; pct: number } | null;
  biggest_day_ratio: number | null;
  reallocations: number;
  longest_streak: number;
  /** % thay đổi tổng chi so với tháng trước; null khi tháng trước không có chi tiêu. */
  change_pct: number | null;
}
/** GET /api/wrapped?month=YYYY-MM (mặc định tháng trước). */
export interface WrappedResponse {
  month: string;
  /** false khi tháng chưa kết thúc hoặc có ít hơn WRAPPED_MIN_DAYS ngày có chi tiêu. */
  available: boolean;
  reason: 'not_ended' | 'too_few_days' | null;
  active_days: number;
  cards: WrappedCard[];
  share: WrappedShare | null;
}
export const WRAPPED_MIN_DAYS = 10;
/** Thẻ mời xem tổng kết hiện trên Tổng quan từ ngày 1 tới ngày này của tháng mới. */
export const WRAPPED_PROMO_DAYS = 7;

// ───────── Chuỗi chung (nhóm/cặp), thú nuôi, xu ─────────
export const GROUP_MAX_MEMBERS = 5;
export const GROUP_REASON_CODES = ['treat', 'urgent', 'health', 'other'] as const;
export type GroupReasonCode = (typeof GROUP_REASON_CODES)[number];
export const GROUP_REASON_LABELS: Record<GroupReasonCode, string> = { treat: 'Mời bạn bè', urgent: 'Việc gấp', health: 'Sức khoẻ', other: 'Khác' };
/** Số lần xin miễn tối đa mỗi người mỗi tuần. */
export const GROUP_EXCEPTIONS_PER_WEEK = 2;
export const COIN_MAX_EARN_PER_DAY = 20;
export const COIN_MAX_GIFT_PER_DAY = 50;

export type PetStage = 'egg' | 'baby' | 'young' | 'adult' | 'rare';
export const PET_STAGES: { stage: PetStage; label: string; xp: number }[] = [
  { stage: 'egg', label: 'Trứng', xp: 0 },
  { stage: 'baby', label: 'Non', xp: 30 },
  { stage: 'young', label: 'Lớn', xp: 100 },
  { stage: 'adult', label: 'Trưởng thành', xp: 250 },
  { stage: 'rare', label: 'Dạng hiếm', xp: 600 },
];
export type PetMood = 'happy' | 'calm' | 'sleepy';
export type PetItemKind = 'food' | 'accessory';
export interface PetItem {
  code: string;
  kind: PetItemKind;
  label: string;
  price: number;
}
/** Đồ ăn: thú vui trong ngày. Phụ kiện: giữ vĩnh viễn. Không món nào cộng XP (XP chỉ đến từ ngày giữ chuỗi). */
export const PET_SHOP: PetItem[] = [
  { code: 'seed', kind: 'food', label: 'Hạt dinh dưỡng', price: 5 },
  { code: 'berry', kind: 'food', label: 'Dâu rừng', price: 10 },
  { code: 'cake', kind: 'food', label: 'Bánh mừng chuỗi', price: 25 },
  { code: 'scarf', kind: 'accessory', label: 'Khăn quàng', price: 40 },
  { code: 'hat', kind: 'accessory', label: 'Mũ len', price: 60 },
  { code: 'crown', kind: 'accessory', label: 'Vương miện', price: 150 },
];

export type GroupDayStatus = 'kept' | 'broken';
export type GroupExceptionStatus = 'pending' | 'approved' | 'rejected';
export interface GroupMemberView {
  id: string;
  name: string;
  me: boolean;
  owner: boolean;
  /** Hạn mức ngày của thành viên (≤ hạn mức nhóm). */
  cap: number;
  /** % hạn mức đã dùng hôm nay (làm tròn). */
  pct_today: number;
  /** Số tiền đã chi hôm nay: chỉ có khi là chính mình hoặc người đó bật chia sẻ. */
  spent_today: number | null;
  share_amounts: boolean;
}
export interface GroupExceptionView {
  id: string;
  member_id: string;
  member_name: string;
  date: string;
  reason_code: GroupReasonCode;
  reason_text: string | null;
  status: GroupExceptionStatus;
  approvals: number;
  /** Số phiếu đồng ý cần có. */
  needed: number;
  /** Mình đã bỏ phiếu chưa (null: chưa, hoặc đây là yêu cầu của mình). */
  my_vote: boolean | null;
  can_vote: boolean;
  /** Hết hạn bỏ phiếu: cuối ngày hôm sau của `date`. */
  expires_on: string;
}
export interface GroupNudgeView {
  from_name: string;
  date: string;
  text: string;
}
export interface PetView {
  stage: PetStage;
  stage_label: string;
  xp: number;
  /** XP của giai đoạn kế; null khi đã ở dạng cuối. */
  next_xp: number | null;
  mood: PetMood;
  fed_today: boolean;
  accessories: string[];
}
/** GET /api/groups/me và các thao tác trong nhóm. */
export interface GroupResponse {
  group: {
    id: string;
    name: string;
    daily_cap: number;
    invite_code: string;
    invite_expires: string;
    streak: number;
    /** Có ngày đang chờ duyệt miễn trừ nên chuỗi chưa chốt. */
    pending: boolean;
    members: GroupMemberView[];
    exceptions: GroupExceptionView[];
    nudges: GroupNudgeView[];
    /** 14 ngày đã chốt gần nhất, cũ → mới. */
    days: { date: string; status: GroupDayStatus }[];
    pet: PetView;
    /** Đã nhắc ai hôm nay (id). */
    nudged_today: string[];
    exceptions_left_this_week: number;
  } | null;
  coins: number;
}
export interface CreateGroupRequest {
  name: string;
  daily_cap: number;
}

// ───────── Mô phỏng chi tiêu tới cuối kỳ theo nhịp tiêu dùng ─────────
/**
 * POST /api/simulate/period: mô phỏng Monte Carlo phần còn lại của kỳ lương. Mỗi ngày tương lai lấy mẫu từ những ngày
 * cùng thứ (và cùng giai đoạn sau lương) trong lịch sử của chính người dùng, nên cuối tuần, ngày sau lương hay các khoản
 * định kỳ hiện đúng chỗ, không chia đều. Chỉ tính, không ghi gì.
 */
export interface SpendSimRequest {
  /** Khoản dự định chi (tuỳ chọn) để xem tác động. `date` trong phần còn lại của kỳ. */
  planned?: { amount: number; category: CategoryKey; date: string } | null;
  /** current: phần còn lại của kỳ này (mặc định); next: trọn kỳ sau. */
  target?: 'current' | 'next';
}
export interface SpendSimDay {
  date: string;
  /** 0 = Chủ nhật … 6 = Thứ bảy. */
  weekday: number;
  /** Ngày đã qua: số thực chi (linh hoạt). Ngày tới: null. */
  actual: number | null;
  /** Ngày tới: trung vị / khoảng 10–90% chi linh hoạt của ngày đó. Ngày đã qua: bằng actual. */
  expected: number;
  low: number;
  high: number;
  /** Cộng dồn chi linh hoạt từ đầu kỳ (trung vị, 10%, 90%). */
  cumExpected: number;
  cumLow: number;
  cumHigh: number;
  /** Khoản định kỳ (hoá đơn) dự kiến rơi vào ngày này, không cộng vào chi linh hoạt. */
  bills: number;
  /** Khoản dự định chi của người dùng rơi vào ngày này. */
  planned: number;
  /** Mức nên chi hôm đó để vừa ngân sách, chia theo nhịp chi (ngày tới); null cho ngày đã qua. */
  allowance: number | null;
}
export interface SpendSimCategory {
  key: CategoryKey;
  label: string;
  icon: string;
  limit: number | null;
  spent: number;
  projected: number;
  low: number;
  high: number;
  /** Xác suất vượt hạn mức tới cuối kỳ (0..1); null nếu chưa đặt hạn mức. */
  overProb: number | null;
  /** Mức ưu tiên của mục (1 dự phòng đến 3 cao), cho thứ tự bù phần vượt (compensationPlan). */
  priority?: Priority;
}
export interface SpendPatternSummary {
  /** Trung bình một ngày cuối tuần / một ngày thường; null nếu chưa đủ dữ liệu. */
  weekendRatio: number | null;
  /** 3 ngày đầu kỳ (sau lương) so với các ngày còn lại; null nếu chưa đủ dữ liệu. */
  paydayLift: number | null;
  /** Thứ chi nhiều nhất (0 = Chủ nhật). */
  peakWeekday: number | null;
  /** Trung bình chi linh hoạt theo thứ, 0 = Chủ nhật. */
  weekdayAvg: number[];
  /** Khoản định kỳ còn lại trong kỳ. */
  recurring: { label: string; category: CategoryKey; amount: number; date: string }[];
}
export interface SpendSimResponse {
  period: { start: string; end: string; today: string; daysLeft: number };
  target: 'current' | 'next';
  /** history: học từ lịch sử của người dùng; default: lịch sử còn ít nên dùng nhịp chi phổ biến (cuối tuần, sau lương). */
  source: 'history' | 'default';
  historyDays: number;
  runs: number;
  /** Tổng hạn mức các danh mục linh hoạt; null nếu chưa đặt. */
  flexibleBudget: number | null;
  spentSoFar: number;
  projected: number;
  low: number;
  high: number;
  /** Xác suất tổng chi linh hoạt vượt tổng hạn mức; null nếu chưa đặt. */
  overProb: number | null;
  /** Ngày (trung vị) chạm tổng hạn mức trong các lần mô phỏng có vượt; null nếu đa số không vượt. */
  overDate: string | null;
  days: SpendSimDay[];
  categories: SpendSimCategory[];
  patterns: SpendPatternSummary;
  /** Mức nên chi hôm nay (null khi mô phỏng kỳ tới); trung bình một ngày thường / cuối tuần còn lại; chia theo nhịp chi. */
  allowance: { today: number | null; weekday: number | null; weekend: number | null };
  planned: { amount: number; category: CategoryKey; label: string; date: string } | null;
  /** Các câu nhận định do code ghép. */
  highlights: string[];
  summary: string;
}

// ───────── Liên kết ngân hàng (mô phỏng) ─────────
/**
 * Bản mô phỏng luồng liên kết tài khoản ngân hàng: không kết nối ngân hàng thật, không lưu số tài khoản đầy đủ
 * (chỉ 4 số cuối), OTP và số dư đều do máy chủ mô phỏng sinh ra.
 */
export interface BankInfo {
  code: string;
  name: string;
  shortName: string;
}
// ───────── Khoản từ ngân hàng liên kết chưa phân loại (Linh 02/12, #14) ─────────
/** Gợi ý mục chi cho một lần số dư giảm, đoán từ các khoản chi của chính người dùng. */
export interface BankEventGuess {
  category: CategoryKey;
  label: string;
  /** 0 đến 1: tỉ lệ khoản chi có số tiền gần giống thuộc mục này. */
  confidence: number;
}
/** Có thể là vài khoản gộp lại: các số tiền hay chi cộng lại bằng số tiền giảm. */
export interface BankEventSplitGuess {
  amount: number;
  category: CategoryKey;
  label: string;
}
export interface BankEventView {
  id: string;
  bankCode: string;
  bankShort: string;
  last4: string;
  amount: number;
  /** out: số dư giảm (khoản chi); in: số dư tăng (tiền về). */
  direction: 'out' | 'in';
  /** Khoảng giữa hai lần đồng bộ mà số dư đổi; ngân hàng không báo giờ của từng khoản. */
  window_from: string;
  window_to: string;
  date: string;
  sender_name: string | null;
  memo: string | null;
  status: 'pending' | 'classified' | 'skipped' | 'matched';
  guess: BankEventGuess | null;
  /** Có giá trị khi số tiền giống tổng của 2 đến 3 khoản hay chi hơn là một khoản. */
  maybe_parts: BankEventSplitGuess[] | null;
  /** Câu giải thích ngắn để hiện trên thẻ ("Giống các lần Ăn uống 45.000đ", "Có thể gồm 2 khoản"). */
  hint: string;
}
/** POST /api/bank/sync: chỉ tài khoản bản thử (tài khoản thật cần ngân hàng thật). */
export interface BankSyncResponse {
  enabled: boolean;
  /** Số ngân hàng đã liên kết; 0 thì web mời liên kết. */
  banks: number;
  added: BankEventView[];
  /** Tiền về đã tự khớp với phần nợ trong chia tiền. */
  matched: SplitMatchResult[];
  pending_count: number;
  /** Tiền về khớp một lần góp quỹ chung (nội dung có mã quỹ). */
  fund_matched?: { fund_id: string; fund_title: string; member_name: string; amount: number }[];
}
/** GET /api/bank/events?status=pending */
export interface BankEventsResponse {
  events: BankEventView[];
  pending_count: number;
}
/** POST /api/bank/events/:id/classify: một hoặc nhiều khoản; tổng phải bằng số tiền của dòng. */
export interface BankClassifyRequest {
  items: { amount: number; category: CategoryKey; description?: string }[];
}
export interface BankClassifyResponse {
  event: BankEventView;
  transaction_ids: string[];
  pending_count: number;
}
/** POST /api/bank/events/:id/skip */
export interface BankSkipRequest {
  reason: 'own_transfer' | 'not_spending' | 'duplicate';
}

export interface LinkedBank {
  id: string;
  bankCode: string;
  bankName: string;
  shortName: string;
  /** Ví dụ "•••• 6789". */
  accountMask: string;
  /** Số dư mô phỏng, VND. */
  balance: number;
  /** Thời điểm cập nhật số dư (ISO). */
  updatedAt: string;
  linkedAt: string;
  simulated: true;
}
/** GET /api/banks */
export interface BanksResponse {
  banks: BankInfo[];
  linked: LinkedBank[];
  total: number;
  maxLinks: number;
}
/** POST /api/banks/link/start */
export interface BankLinkStartRequest {
  bankCode: string;
  accountNumber: string;
  holderName: string;
}
export interface BankLinkStartResponse {
  /** Mã phiên ngắn hạn, gửi lại ở bước xác nhận. */
  pendingId: string;
  /** Mã OTP mô phỏng, hiển thị như tin nhắn ngân hàng gửi về. */
  demoOtp: string;
  expiresInSec: number;
}
/** POST /api/banks/link/confirm */
export interface BankLinkConfirmRequest {
  pendingId: string;
  otp: string;
}

// ───────── Chuyển khoản (demo) và gợi ý nhãn ─────────
/**
 * Luồng chuyển / nhận tiền MÔ PHỎNG để thấy khoản thu chi mới được ghi và xếp nhãn ra sao. Không chuyển tiền thật.
 * Khoản chi gắn danh mục ngân sách; khoản thu gắn nhãn thu (không tính vào ngân sách chi).
 */
export const INCOME_LABELS = {
  income_salary: 'Lương, thưởng',
  income_repay: 'Được trả lại / chia tiền',
  income_refund: 'Hoàn tiền',
  income_gift: 'Quà, lì xì',
  income_other: 'Thu khác',
} as const;
export type IncomeLabelKey = keyof typeof INCOME_LABELS;
export type TransferLabelKey = CategoryKey | IncomeLabelKey;
export const isIncomeLabel = (k: string): k is IncomeLabelKey => k in INCOME_LABELS;

export type TransferDirection = 'out' | 'in';
export interface TransferCounterparty {
  /** Tên chủ tài khoản (viết hoa, không dấu như trên ngân hàng). */
  name: string;
  bankCode: string;
  /** 8 đến 18 chữ số (ACCOUNT_RE), dấu cách / chấm / gạch ngang được bỏ; máy chủ chỉ giữ 4 số cuối. */
  account: string;
}
export interface TransferSuggestRequest {
  direction: TransferDirection;
  counterparty: TransferCounterparty;
  amount: number;
  note?: string;
  /** Giờ giao dịch 'HH:MM' để thử các khung giờ (demo); bỏ trống = giờ hiện tại (VN). */
  at?: string;
}
/** Một dấu hiệu dẫn tới gợi ý, kèm lý do đọc được. */
export type LabelSignalKind = 'counterparty' | 'note' | 'name' | 'time' | 'recurring' | 'payday' | 'split' | 'llm' | 'default';
export interface LabelSignal {
  kind: LabelSignalKind;
  label: TransferLabelKey;
  labelText: string;
  weight: number;
  reason: string;
}
export interface LabelSuggestion {
  label: TransferLabelKey;
  labelText: string;
  confidence: 'high' | 'medium' | 'low';
  /** Phần điểm của nhãn được chọn trên tổng điểm (0..1). */
  score: number;
  signals: LabelSignal[];
  alternatives: { label: TransferLabelKey; labelText: string; score: number }[];
  /** true khi đã từng gán nhãn cho người này (gợi ý học từ lựa chọn trước). */
  learned: boolean;
}
export interface TransferSuggestResponse {
  suggestion: LabelSuggestion;
  /** Nhãn chọn được cho chiều này (danh mục chi, hoặc nhãn thu). */
  options: { label: TransferLabelKey; labelText: string }[];
  /** Tên hiển thị của người nhận / người gửi, vd "TRAN THI MAI · Vietcombank •••• 1234". */
  counterpartyKey: string;
  history: { count: number; lastDate: string; lastLabel: string } | null;
  /** Mức lệch thói quen của khoản chuyển đi (code tính). Khoản nhận luôn 'none'. */
  risk: TransferRisk;
}
/** Lá chắn lừa đảo theo thói quen (ADR-026). */
export type TransferRiskKind = 'new_recipient' | 'size' | 'budget_share' | 'late' | 'note';
export interface TransferRiskReason {
  kind: TransferRiskKind;
  weight: number;
  text: string;
}
export interface TransferRisk {
  /** none: chuyển bình thường. ask: Ví hỏi nhanh trước khi xác nhận. hold: như ask, và POST /transfers cần `risk_checked`. */
  level: 'none' | 'ask' | 'hold';
  score: number;
  reasons: TransferRiskReason[];
}
export type ScamPurpose = 'family' | 'shopping' | 'invest' | 'job' | 'authority' | 'account' | 'other';
export type ScamScenario = 'police' | 'account' | 'investment' | 'job' | 'family' | 'shopping';
/** POST /api/transfers/check: câu trả lời cho các câu Ví hỏi. */
export interface TransferCheckRequest extends TransferSuggestRequest {
  answers: { purpose: ScamPurpose; guided: boolean; secret: boolean; text?: string };
}
export interface TransferCheckResponse {
  /** stop: có dấu hiệu lừa, khuyên dừng (vẫn chuyển được sau holdSeconds giây). ok: chưa thấy dấu hiệu. */
  verdict: 'stop' | 'ok';
  scenario: ScamScenario | null;
  title: string;
  why: string;
  action: string;
  holdSeconds: number;
  /** Kịch bản do luật từ khoá hay do model chọn nhãn. */
  source: 'rules' | 'model' | null;
}
export interface TransferCreateRequest extends TransferSuggestRequest {
  label: TransferLabelKey;
  /** Nhãn Ví đã gợi ý, để đo tỉ lệ giữ nguyên (không lưu). */
  suggested_label?: TransferLabelKey;
  /**
   * Người dùng xác nhận vẫn ghi dù vừa có lệnh giống hệt trong 60 giây (lần đầu server trả 409 `possible_duplicate`).
   * Lệnh chuyển đi còn bị 429 `too_many_transfers` (quá 10 lệnh/phút) và 400 `daily_limit` (quá 100.000.000đ/ngày).
   */
  confirm_duplicate?: boolean;
  /** Đã qua bước Ví hỏi nhanh. Khoản có risk.level = 'hold' thiếu cờ này bị 409 `risk_check`. */
  risk_checked?: boolean;
}
export interface TransferView {
  id: string;
  direction: TransferDirection;
  amount: number;
  counterpartyKey: string;
  label: TransferLabelKey;
  labelText: string;
  date: string;
  note: string | null;
}
export interface TransferCreateResponse {
  transfer: TransferView;
  /** Khoản chi chạm 90% / vượt ngân sách danh mục. */
  alert: BudgetAlert | null;
  /** Câu xác nhận "Ví sẽ nhớ…" khi người dùng đổi nhãn khác gợi ý. */
  remembered: string | null;
  /** Khoản nhận: kết quả đối chiếu với các khoản chia nhóm đang chờ trả. */
  splitMatch?: SplitMatchResult | null;
}
export interface RecentRecipient {
  counterpartyKey: string;
  name: string;
  bankCode: string;
  bankShort: string;
  last4: string;
  count: number;
  lastLabel: TransferLabelKey;
  lastLabelText: string;
}
/** GET /api/transfers/recent */
export interface TransfersRecentResponse {
  recipients: RecentRecipient[];
  recent: TransferView[];
}

// ───────── Catalog mẫu: tìm kiếm sản phẩm / món ─────────
/** Một mục catalog mẫu (sample = true, verified = false: web ghi "Ví dụ minh hoạ"). */
export interface CatalogItemView {
  id: string;
  type: 'food' | 'grocery' | 'product';
  name: string;
  description: string;
  category: { key: string; label: string };
  seller: { id: string; name: string };
  price: { min: number; max: number; currency: 'VND'; display: string };
  unit: string;
  platform: { key: string; name: string };
  deeplink: string;
  media: { thumbnail_url: string; alt: string };
  rating: { average: number | null; count: number };
  tags: string[];
  availability: { in_stock: boolean; delivery_minutes: number | null };
  sample: true;
  verified: false;
}
export interface CatalogFacet {
  key: string;
  label: string;
  count: number;
}
/** GET /api/catalog/search: danh sách phân trang kiểu API, kèm facet trên toàn bộ kết quả. */
export interface CatalogSearchResponse {
  object: 'list';
  api_version: string;
  query: { q: string; terms: string[]; expanded: Record<string, string[]> };
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
  took_ms: number;
  facets: { type: CatalogFacet[]; platform: CatalogFacet[]; category: CatalogFacet[]; price: CatalogFacet[] };
  data: (CatalogItemView & { score: number; matched: string[] })[];
}

// ───────── Thử thách tuần (gộp thử thách tuần + streak, UAT 30/11) ─────────
export interface WeekPlanDay {
  date: string;
  /** "T2" … "CN". */
  weekday: string;
  /** Mức chi linh hoạt của ngày theo mục tiêu streak (đã cá nhân hoá); null khi chưa có ngân sách. */
  goal: number | null;
  /** Khoản chi sắp tới đã ghi ở màn Mô phỏng rơi vào ngày này (cộng vào mức của ngày). */
  planned: number;
  planned_labels: string[];
  /** goal + planned. */
  budget: number | null;
  spent: number;
  status: 'kept' | 'over' | 'no_spend' | 'today' | 'future' | 'no_goal';
}
/** Báo cáo ngày (hiện sáng hôm sau): giữ chuỗi hay không, tiền có thể bớt nếu trả bằng MoMo (ước tính, ưu đãi mẫu). */
export interface DailyReport {
  date: string;
  budget: number;
  spent: number;
  kept: boolean;
  momo_savings: number;
  momo_txns: number;
  line: string;
}
/** GET /api/streak/today-tip: thẻ "Làm sao giữ chuỗi hôm nay" ở Thử thách tuần (gọi mỗi ngày, mỗi lần mở màn). */
export interface StreakTodayTip {
  date: string;
  /** Mức chi linh hoạt hôm nay; null = chưa có ngân sách. */
  goal: number | null;
  spent: number;
  /** goal − spent (âm = đã quá mức); null khi chưa có mức. */
  left: number | null;
  status: 'on_track' | 'at_limit' | 'over' | 'no_goal';
  /** Dòng chính của thẻ, vd "Còn 120.000đ để giữ chuỗi hôm nay". */
  headline: string;
  /** 1–2 việc làm ngay. */
  tips: string[];
  /** Câu hỏi tiếp theo gợi ý cho trợ lý (chat hiện thành nút), vd "Ăn tối 120k ăn gì?". */
  suggestions: string[];
  /** Số ngày liền đã giữ trước hôm nay. */
  streak_days: number;
  tomorrow_goal: number | null;
  /** Câu hỏi gửi sẵn cho trợ lý khi bấm "Hỏi thêm trợ lý". */
  ask: string;
}
/** Một ngày đã qua trong trang Báo cáo từng ngày (GET /api/reports/daily?days=30, mới nhất trước, không có hôm nay). */
export interface DailyReportDay {
  date: string;
  /** Mức chi linh hoạt của ngày (cùng bộ máy với Thử thách tuần); null = kỳ đó chưa có ngân sách. */
  goal: number | null;
  /** Đã chi linh hoạt (không tính hóa đơn cố định). */
  spent: number;
  status: 'kept' | 'over' | 'no_spend' | 'no_goal';
  line: string;
  /** Ví dụ minh hoạ từ ưu đãi mẫu: trả bằng MoMo có thể bớt bao nhiêu. */
  momo_savings: number;
  momo_txns: number;
}
export interface DailyReportsResponse {
  days: DailyReportDay[];
  /** Số ngày giữ được mức trong khoảng trả về. */
  kept_days: number;
  /** Số ngày liền giữ được mức tính từ hôm qua lùi lại. */
  streak: number;
}
/** POST /api/week (body: các khoản chi sắp tới từ màn Mô phỏng). */
export interface WeekPlanRequest {
  planned?: { date: string; amount: number; label: string }[];
}
export interface WeekPlanResponse {
  week_start: string;
  week_end: string;
  today: string;
  days: WeekPlanDay[];
  /** Tổng mức cả tuần. */
  target: number;
  /** Đã chi linh hoạt từ đầu tuần tới hôm nay. */
  spent: number;
  kept_days: number;
  over_days: number;
  streak: number;
  today_budget: number | null;
  today_left: number | null;
  report: DailyReport | null;
  planned: { date: string; amount: number; label: string }[];
  /** Trợ lý mua sắm trong ngữ cảnh thử thách: gợi ý vừa phần còn lại của hôm nay. */
  shopping: { budget: number; cards: RecommendationCard[]; message: string | null };
}

// ───────── Chia tiền nhóm ─────────
/**
 * Một khoản bạn đã trả cho cả nhóm (vd đơn trà sữa), chia cho từng người. Mỗi người có mã VietQR để trả lại đúng số
 * tiền với nội dung "<mã chia> <tên>". Tiền về được đối chiếu tên người gửi + số tiền + nội dung để tự đánh dấu đã trả.
 */
export interface SplitPayee {
  bankCode: string;
  /** Số tài khoản nhận của chính bạn (để tạo QR). */
  account: string;
  /** Tên chủ tài khoản (viết hoa không dấu). */
  name: string;
}
export interface SplitMemberInput {
  name: string;
  amount: number;
  items?: string;
}
/** POST /api/splits/parse { text } và /parse-image { image }: chỉ đọc ra, chưa lưu. */
export interface SplitParseResponse {
  members: SplitMemberInput[];
  /** Phí chung (ship…) và giảm giá chung đã chia đều vào từng người. */
  sharedFee: number;
  sharedDiscount: number;
  /** Tổng ghi trong tin nhắn (nếu có), để so. */
  statedTotal: number | null;
  warnings: string[];
  source: 'text' | 'image';
}
export interface SplitCreateRequest {
  title: string;
  total: number;
  payee: SplitPayee;
  members: SplitMemberInput[];
  /** Giao dịch chuyển đi đã trả cho nhóm (nếu tạo từ luồng chuyển tiền). */
  transactionId?: string;
}
export type SplitMemberStatus = 'unpaid' | 'partial' | 'paid';
export interface SplitMemberView {
  id: string;
  name: string;
  amount: number;
  items: string | null;
  paid: number;
  status: SplitMemberStatus;
  paidAt: string | null;
  /** Câu giải thích lần đối chiếu gần nhất. */
  note: string | null;
  /** Nội dung chuyển khoản nên dùng và chuỗi VietQR (null nếu ngân hàng chưa hỗ trợ QR). */
  memo: string;
  qr: string | null;
  /** Không dùng MoMo: nhắc bằng tin nhắn/chuyển khoản; web hiện nhãn "(ngoài MoMo)" sau tên. */
  external: boolean;
}
export interface SplitView {
  id: string;
  code: string;
  title: string;
  total: number;
  /** Phần của chính bạn = tổng − phần các thành viên. */
  ownShare: number;
  payee: { bankCode: string; bankShort: string; accountMask: string; name: string };
  createdAt: string;
  /** Hạn trả (YYYY-MM-DD), null = không đặt. Đặt khi tạo (dueDate) hoặc PATCH /api/splits/:id. */
  due_date: string | null;
  /** Số ngày tới hạn (âm = đã quá hạn); null khi không đặt hạn. */
  due_in_days: number | null;
  members: SplitMemberView[];
  collected: number;
  outstanding: number;
}
export interface SplitReminder {
  splitId: string;
  title: string;
  memberId: string;
  name: string;
  owed: number;
  /** Số ngày từ lúc tạo khoản chia. */
  days: number;
  /** Có hạn trả: quá hạn khi hôm nay sau hạn; không có hạn: sau 1 ngày kể từ lúc tạo. */
  overdue: boolean;
  due_date: string | null;
  /** Còn 1 ngày nữa tới hạn (hoặc hôm nay là hạn) và chưa trả xong. */
  due_soon: boolean;
  /** momo: người dùng MoMo (nhắc trong app, bản thử chỉ mô phỏng); message: người ngoài MoMo, sao chép câu nhắc gửi qua tin nhắn. */
  channel: 'momo' | 'message';
  /** Câu nhắc soạn sẵn để gửi cho người đó. */
  message: string;
}
/** GET /api/splits */
export interface SplitsResponse {
  splits: SplitView[];
  reminders: SplitReminder[];
}
/** Tiền về: tên người gửi như ngân hàng hiển thị, số tiền, nội dung. */
export interface SplitIncomingRequest {
  senderName: string;
  amount: number;
  memo?: string;
}
export interface SplitMatchResult {
  /** auto: đã tự đánh dấu; confirm: khá giống, cần bạn xác nhận; none: không khớp khoản nào. */
  decision: 'auto' | 'confirm' | 'none';
  splitId: string | null;
  memberId: string | null;
  memberName: string | null;
  splitTitle: string | null;
  owedBefore: number | null;
  status: SplitMemberStatus | null;
  reasons: string[];
}
export interface SplitIncomingResponse {
  match: SplitMatchResult;
  split: SplitView | null;
}

// ───────── Mô phỏng: hỏi bằng lời và lời nhận xét ─────────
/** POST /api/simulate/parse { text, target }: câu nói tự nhiên → kịch bản mô phỏng (chỉ đọc, chưa áp dụng). */
export interface ScenarioParseResponse {
  scenario: import('./sim').SimScenario;
  /** Các ý Ví hiểu được, do code ghép từ kịch bản (để người dùng kiểm tra). */
  understood: string[];
  source: 'llm' | 'rule';
  /**
   * 'question': câu hỏi giải thích ("giải thích chi tiết", "sao lại vượt"), không phải kịch bản: scenario rỗng, web giải thích
   * kết quả đang xem thay vì tạo kịch bản mới (Linh 02/12). Thiếu = 'scenario' (bản cũ).
   */
  intent?: 'scenario' | 'question' | 'clarify' | 'answer' | 'daily';
  /**
   * intent 'daily': người dùng đặt mức chi mỗi ngày ("nếu mỗi ngày chỉ tiêu 100k thì cuối tháng còn bao nhiêu"). Web tính:
   * đã chi + daily × số ngày còn lại, so với ngân sách linh hoạt (QC 02/12 vòng 7, G7).
   */
  daily?: number;
  /** intent 'answer': Ví trả lời bằng lời, không đổi kịch bản (vd trả góp khi đang xem tháng này: kỳ đầu rơi vào tháng sau). */
  answer?: string;
  /** intent 'clarify': câu hỏi lại ("chi ít hơn 20% hay hạ hạn mức 20%?") và các lựa chọn; bấm lựa chọn thì gửi lại `text`. */
  question?: string;
  options?: { label: string; text: string }[];
}
export interface ScenarioOutcome {
  projected: number;
  endBalance: number | null;
  overProb: number | null;
  goal?: { target: number; reachProb: number; cutPerDay: number } | null;
}
/** POST /api/simulate/explain: Ví nhận xét kịch bản. Số do code tính; model chỉ diễn đạt và bị kiểm số. */
export interface ScenarioExplainRequest {
  base: ScenarioOutcome;
  scenario: ScenarioOutcome;
  /** Mô tả các thay đổi, vd "Ăn uống −20%", "Mua sắm 2.000.000đ ngày 15/12". */
  changes: string[];
  /**
   * Người dùng hỏi giải thích chi tiết (simulate/parse trả intent 'question'): web gửi kèm số của kịch bản đang xem để Ví
   * nói rõ đã chi bao nhiêu, còn mấy ngày, mục nào kéo vượt (Linh 02/12). Thiếu = câu nhận xét ngắn như cũ.
   */
  detail?: {
    spent_so_far: number;
    days_left: number;
    /** Ngày cuối tháng ngân sách (YYYY-MM-DD), để trả lời "còn mấy ngày" kèm ngày hết. */
    end?: string;
    /** spent: đã chi của mục tới hôm nay, để nói nhịp chi mỗi ngày so với phần còn lại. */
    categories: { label: string; limit: number | null; projected: number; spent?: number }[];
  };
  /**
   * Câu người dùng hỏi trên màn Mô phỏng (QC 02/12 vòng 7, G1). Có thì Ví trả lời đúng câu đó, câu đầu là câu trả lời
   * ("Có, vượt X", "Còn X", "13 ngày, hết 14/12"); chỉ câu nhờ giải thích chi tiết mới nhận đoạn dài.
   */
  question?: string;
  /**
   * Dự báo từng mục theo kịch bản (Linh 02/12): có thì câu nhận xét nói mục nào vượt và nên bớt mục nào bao nhiêu, cùng phép
   * tính compensationPlan với dòng "cách bù" trên màn Mô phỏng. key 'bills' không bị lấy để bù.
   */
  categories?: { label: string; key?: string; limit: number | null; projected: number; priority?: Priority }[];
  /** Số ngày còn lại của tháng (khi không gửi detail): để nói phần cần chi ít hơn theo ngày. */
  days_left?: number;
}
export interface ScenarioExplainResponse {
  text: string;
  source: 'llm' | 'template';
}

// ───────── Chia tiền nhóm: lời nhắc theo giọng ─────────
export type ReminderTone = 'polite' | 'friendly' | 'funny';
/** POST /api/splits/:id/members/:mid/reminder { tone }: tin nhắn nhắc nợ. Model không thấy tên, số tài khoản hay số tiền. */
export interface SplitReminderResponse {
  message: string;
  tone: ReminderTone;
  source: 'llm' | 'template';
}
