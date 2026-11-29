/**
 * API CONTRACT — nguồn sự thật giữa web (Thắng) và api (Linh).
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
}
export interface LoginResponse {
  token: string;
  user: { id: string; name: string; email?: string };
  /** Có ở /auth/login và /auth/register (FLOW 1.3): false → chuyển /onboarding. */
  has_budget?: boolean;
}

/** GET /api/me — tài khoản đang đăng nhập. demo = bản sao tài khoản mẫu (không đổi được mật khẩu, không xoá). */
export interface MeResponse {
  id: string;
  name: string;
  email: string;
  demo: boolean;
}
/** PATCH /api/me { name } → MeResponse. POST /api/me/password { current_password, new_password } → 204. DELETE /api/me { password } → 204. */
export interface UpdateMeRequest {
  name: string;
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

export interface DashboardResponse {
  month: string;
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
}

/** GET /api/transactions?month=YYYY-MM — mới nhất trước. editable = false với tháng đã qua (FLOW 2.3). */
export interface TransactionsResponse {
  month: string;
  editable: boolean;
  total: number;
  items: TransactionView[];
}

/**
 * PATCH /api/transactions/:id — gửi trường cần đổi; merchant/description = '' để xoá. Trả về như POST (kèm cảnh báo nếu
 * danh mục mới chạm 90% hoặc vượt). Chỉ sửa / xoá (DELETE, 204) được khoản của tháng này, ngày mới cũng phải trong tháng này.
 */
export type UpdateTransactionRequest = Partial<CreateTransactionRequest>;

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
export interface StreakBadge {
  code: StreakBadgeCode;
  days: number;
  earned_at: string;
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
  next_milestone: number | null;
  /** Hồ sơ của tuần này (đổi tối đa 1 lần/tuần, tính lại mỗi thứ hai). */
  profile: StreakProfile;
  /** Thang mốc của người dùng; huy hiệu đã đạt ở thang cũ vẫn giữ trong `badges`. */
  milestones: number[];
  /** Câu giải thích vì sao có thang mốc và mục tiêu này; mọi con số do hệ thống tính. */
  reason: string;
}
export interface StreakHistoryResponse {
  /** Cũ → mới, ngày cuối là hôm nay. */
  days: StreakDay[];
}
/** PATCH /api/streak/goal. null = dùng lại mức tự tính. */
export interface StreakGoalRequest {
  daily_goal: number | null;
}

// ───────── Chat (US-06) ─────────
export type ChatIntent = 'financial_query' | 'recommendation_query' | 'out_of_scope' | 'limit_reached';

export interface ChatRequest {
  message: string;
  session_id: string;
}

export interface ChatResponse {
  reply: string;
  turn_count: number;
  max_turns: number;
  intent: ChatIntent;
  recommendation_cards: RecommendationCard[] | null;
}

export const CHAT_MAX_TURNS = 20;
export const QUICK_REPLIES = [
  'Gợi ý ăn gì hôm nay?',
  'Mua sắm 200k?',
  'Ngân sách tháng này?',
  'Chi nhiều nhất ở đâu?',
] as const;
