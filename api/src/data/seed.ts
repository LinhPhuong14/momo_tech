import { CATEGORY_ICONS, CATEGORY_LABELS, type CategoryKey, type DefaultCategoryKey, type Priority } from '@app/shared';
import { addDays, addMonths, cycleOf, previousMonth } from '../lib/time';
import type { BudgetRow, TransactionRow, UserRow } from './types';

/**
 * STORYBOARD SỐ LIỆU DEMO (T05: Tùng là chủ, Linh cập nhật seed theo).
 * Ngày luôn tính tương đối theo "hôm nay" nên demo chạy được vào bất kỳ ngày nào.
 *
 * demo1: Cảnh A (vượt ngân sách + tái phân bổ):
 *   Ăn uống 1.760.000 / 2.000.000 (88%, vàng). BGK thêm 390.000 → 2.150.000 (vượt 150.000).
 *   Nguồn hợp lệ (bỏ ưu tiên Cao): Giải trí P1 dư 400.000 → Mua sắm P1 dư 250.000 → Khác P2 dư 180.000.
 *   Khớp AC US-03 scenario 2 (Giải trí trước Mua sắm, Di chuyển P3 không xuất hiện).
 *   Hồ sơ streak: hay vượt (recovering, thang 2 · 4 · 7…). Hôm qua luôn có bữa lẩu 260.000 vượt mục tiêu (kể cả mức đã
 *   nới) nên streak ≤ 1 và Ví không ăn mừng trước cảnh A.
 * demo2: Cảnh streak: 6 ngày đạt mục tiêu liên tiếp (hôm qua → 6 ngày trước), ngày thứ 7 trước vượt.
 *   Mục tiêu ngày = (tổng ngân sách − Hóa đơn) / số ngày trong tháng ≈ 170.000.
 *   Trước đó là lịch sử chi đều mỗi ngày, cứ 5 ngày vượt 1 (≈ 20%) → hồ sơ "đang tập" (building, thang 3 · 7 · 14 · 30):
 *   6 ngày đã qua mốc 3 nên Ví ăn mừng, chi thêm trong mục tiêu hôm nay là chạm mốc 7.
 */

export const ICONS = CATEGORY_ICONS;

const DEFAULT_BUDGETS: { key: DefaultCategoryKey; limit: number; priority: Priority }[] = [
  { key: 'food', limit: 2_000_000, priority: 2 },
  { key: 'transport', limit: 800_000, priority: 3 },
  { key: 'shopping', limit: 1_500_000, priority: 1 },
  { key: 'entertainment', limit: 500_000, priority: 1 },
  { key: 'bills', limit: 1_200_000, priority: 3 },
  { key: 'other', limit: 300_000, priority: 2 },
];

export function defaultBudgets(): BudgetRow[] {
  return DEFAULT_BUDGETS.map((b) => ({
    key: b.key,
    label: CATEGORY_LABELS[b.key],
    icon: ICONS[b.key],
    limit: b.limit,
    priority: b.priority,
  }));
}

const MERCHANTS: Record<DefaultCategoryKey, string[]> = {
  food: ['Highlands Coffee', 'Cơm tấm', 'Phở', 'GrabFood', 'Bún bò', 'ShopeeFood'],
  transport: ['Grab', 'Be', 'Xăng dầu', 'Gửi xe'],
  shopping: ['Shopee', 'TikTok Shop', 'Lazada', 'Uniqlo'],
  entertainment: ['CGV', 'Spotify', 'Netflix'],
  bills: ['EVN điện', 'Nước', 'Internet FPT', 'Điện thoại'],
  other: ['Quà tặng', 'Khác'],
};

export interface SeedData {
  user: UserRow;
  /** Ngày lương của tài khoản (1 = tháng dương lịch). */
  payday: number;
  budgets: Record<string, BudgetRow[]>; // theo tháng
  transactions: Omit<TransactionRow, 'id' | 'userId'>[];
}

/** Chia total thành n khoản (làm tròn 1.000đ), rải đều trong các ngày [first..today]. */
function spread(
  category: CategoryKey,
  total: number,
  n: number,
  firstDay: string,
  lastDay: string,
): Omit<TransactionRow, 'id' | 'userId'>[] {
  const days: string[] = [];
  for (let d = firstDay; d <= lastDay; d = addDays(d, 1)) days.push(d);
  const out: Omit<TransactionRow, 'id' | 'userId'>[] = [];
  let left = total;
  for (let i = 0; i < n; i++) {
    const amount = i === n - 1 ? left : Math.round(total / n / 1000) * 1000;
    left -= amount;
    const merchants: string[] = MERCHANTS[category as DefaultCategoryKey] ?? [];
    out.push({
      amount,
      category,
      merchant: merchants[i % merchants.length] ?? null,
      date: days[Math.floor((i * days.length) / n)] ?? lastDay,
      description: null,
      isIncome: false,
    });
  }
  return out;
}

/**
 * Hoá đơn cố định rơi vào ngày cố định trong kỳ (điện, nước, mạng, điện thoại), không chia đều như chi tiêu hằng ngày
 * (Linh 02/12: kịch bản demo phải giống người thật). Ngày nào chưa tới (sau lastDay) thì dồn về lastDay để tổng vẫn đúng.
 */
function fixedBills(total: number, firstDay: string, lastDay: string): Omit<TransactionRow, 'id' | 'userId'>[] {
  const parts: [string, number, number][] = [
    ['EVN điện', 0.6, 4],
    ['Nước', 0.06, 6],
    ['Internet FPT', 0.21, 9],
    ['Điện thoại', 0, 12],
  ];
  let left = total;
  return parts.map(([merchant, share, offset], i) => {
    const amount = i === parts.length - 1 ? left : Math.round((total * share) / 1000) * 1000;
    left -= amount;
    const d = addDays(firstDay, offset);
    return { amount, category: 'bills' as const, merchant, date: d <= lastDay ? d : lastDay, description: null, isIncome: false };
  });
}

/** Lương về đúng ngày đầu kỳ (ngày lương), là khoản thu nên không tính vào chi tiêu. */
function salary(date: string): Omit<TransactionRow, 'id' | 'userId'> {
  return { amount: 15_000_000, category: 'income_salary' as CategoryKey, merchant: 'CONG TY TNHH SAO VIET · ACB •••• 2468', date, description: `Luong thang ${Number(date.slice(5, 7))}`, isIncome: true };
}

/** Phần ngân sách đã chi trong dữ liệu mẫu, khi tháng đã trôi hết (onboarding 3B). Dưới 70% nên mọi thanh còn xanh. */
const SAMPLE_SHARE: Partial<Record<DefaultCategoryKey, number>> = { food: 0.55, transport: 0.5, shopping: 0.4, entertainment: 0.3, bills: 0.6, other: 0.25 };
const SAMPLE_COUNT: Partial<Record<DefaultCategoryKey, number>> = { food: 8, transport: 5, shopping: 3, entertainment: 2, bills: 3, other: 1 };

/** Hạn mức tham chiếu khi người dùng chưa đặt ngân sách mà vẫn chọn "Dùng dữ liệu mẫu" (QC vòng 5, R5-1015). */
const SAMPLE_LIMITS: Record<DefaultCategoryKey, number> = { food: 2_000_000, transport: 800_000, shopping: 1_500_000, entertainment: 500_000, bills: 1_200_000, other: 300_000 };

/**
 * Giao dịch mẫu cho người dùng mới, theo ngân sách họ vừa đặt (chưa đặt thì theo SAMPLE_LIMITS):
 * - kỳ này: SAMPLE_SHARE × phần kỳ đã qua (tối thiểu 10%), rải từ đầu kỳ tới hôm nay;
 * - đang ở 7 ngày đầu kỳ: thêm 14 ngày trước đầu kỳ, để Tổng quan, nhận định và streak có lịch sử ngay (QC vòng 5:
 *   ngày đầu kỳ trước đây ra 0 giao dịch).
 * Mọi dòng ghi chú "Dữ liệu mẫu" để người dùng phân biệt và xoá.
 */
export function sampleTransactions(budgets: BudgetRow[], first: string, today: string, monthDays: number): Omit<TransactionRow, 'id' | 'userId'>[] {
  let elapsed = 1;
  for (let d = first; d < today; d = addDays(d, 1)) elapsed++;
  const progress = Math.min(1, Math.max(0.1, elapsed / monthDays));
  const rows: { key: CategoryKey; limit: number }[] = budgets.some((b) => (b.limit ?? 0) > 0)
    ? budgets.filter((b) => (b.limit ?? 0) > 0).map((b) => ({ key: b.key, limit: b.limit! }))
    : (Object.entries(SAMPLE_LIMITS) as [DefaultCategoryKey, number][]).map(([key, limit]) => ({ key, limit }));
  const make = (share: number, from: string, to: string, countScale: number) =>
    rows.flatMap((b) => {
      const k = b.key as DefaultCategoryKey;
      const total = Math.round((b.limit * (SAMPLE_SHARE[k] ?? 0.4) * share) / 1000) * 1000;
      if (total < 1000) return [];
      const n = Math.max(1, Math.min(Math.ceil((SAMPLE_COUNT[k] ?? 2) * countScale), Math.floor(total / 20_000)));
      return spread(b.key, total, n, from, to).map((t) => ({ ...t, description: 'Dữ liệu mẫu' }));
    });
  const out = make(progress, first, today, Math.max(0.2, progress));
  if (elapsed <= 7) out.push(...make(14 / monthDays, addDays(first, -14), addDays(first, -1), 0.5));
  return out;
}

/**
 * Đăng nhập demo bằng email + mật khẩu (spec 5.4, user guide cho BGK).
 * Mỗi lần đăng nhập mở một bản sao riêng của seed, như nút một chạm (Change Boundaries #7).
 */
export const DEMO_LOGINS: Record<string, 'demo1' | 'demo2'> = { 'demo1@test.com': 'demo1', 'demo2@test.com': 'demo2' };
export const DEMO_PASSWORD = 'demo123';

/** Ngày thứ mấy của kỳ mà bản sao demo luôn rơi vào: đủ dữ liệu để dự báo hợp lý, vẫn còn nửa kỳ để "cứu". */
export const DEMO_STORY_DAY = 18;

/**
 * Ngày lương cho bản sao demo sao cho hôm nay là ngày DEMO_STORY_DAY của kỳ (QC 01/12: đầu tháng mà số liệu demo như
 * cuối tháng làm dự báo phi lý). Ngày đầu kỳ rơi vào 29 đến 31 thì lùi về 28 để kỳ không bị kẹp ở tháng ngắn.
 */
export function demoPayday(today: string): number {
  return Math.min(28, Number(addDays(today, -(DEMO_STORY_DAY - 1)).slice(8, 10)));
}

/**
 * `midCycle`: bản sao demo (người dùng mở /demo hay đăng nhập email demo) dùng ngày lương demoPayday để luôn ở giữa kỳ;
 * tài khoản mẫu tĩnh (u_demo1, u_demo2, dùng trong test và header dev) giữ lịch tháng.
 */
export function buildSeed(template: 'demo1' | 'demo2', userId: string, today: string, opts: { midCycle?: boolean } = {}): SeedData {
  const payday = opts.midCycle ? demoPayday(today) : 1;
  const cycle = cycleOf(payday);
  const month = cycle.of(today);
  const prev = previousMonth(month);
  const first = cycle.start(month);
  const prevFirst = cycle.start(prev);
  const prevLast = addDays(first, -1);

  const user: UserRow =
    template === 'demo1'
      ? { id: userId, name: 'Minh Anh', email: 'demo1@test.com', passwordHash: null, demoTemplate: 'demo1' }
      : { id: userId, name: 'Quang Huy', email: 'demo2@test.com', passwordHash: null, demoTemplate: 'demo2' };

  // Tháng trước: chi gần đủ ngân sách, để month selector "←" có dữ liệu.
  const prevTx = [
    // Hoá đơn theo ngày cố định (điện, nước, mạng, điện thoại) thay cho 4 khoản chia đều
    ...spread('food', 1_850_000, 8, prevFirst, prevLast),
    ...spread('transport', 640_000, 5, prevFirst, prevLast),
    ...spread('shopping', 1_320_000, 4, prevFirst, prevLast),
    ...spread('entertainment', 380_000, 3, prevFirst, prevLast),
    ...fixedBills(1_150_000, prevFirst, prevLast),
    ...spread('other', 200_000, 2, prevFirst, prevLast),
  ];

  let curTx: Omit<TransactionRow, 'id' | 'userId'>[];
  if (template === 'demo1') {
    const yesterday = addDays(today, -1);
    const lateFood = { amount: 260_000, category: 'food' as const, merchant: 'Lẩu Phan', date: yesterday, description: null, isIncome: false };
    // Bữa lẩu hôm qua nằm trong tháng này thì trừ vào tổng Ăn uống để vẫn đúng 1.760.000; ngày 1 thì nó thuộc tháng trước.
    // Ly cà phê sáng nay: Tổng quan và câu "hôm nay chi bao nhiêu" luôn có số của hôm nay
    const coffee = { amount: 45_000, category: 'food' as const, merchant: 'Highlands Coffee', date: today, description: null, isIncome: false };
    const foodNow = (yesterday >= first ? 1_760_000 - lateFood.amount : 1_760_000) - coffee.amount;
    // Thêm một đơn Shopee hôm qua: mức chi mỗi ngày chia theo thói quen nên ngày hay chi nhiều (cuối tuần) có mức cao hơn;
    // lẩu + đơn này vẫn vượt mức của mọi thứ trong tuần (kể cả mức đã nới). Trừ vào tổng Mua sắm để tháng vẫn đúng số.
    const lateShop = { amount: 150_000, category: 'shopping' as const, merchant: 'Shopee', date: yesterday, description: null, isIncome: false };
    const shopNow = yesterday >= first ? 1_250_000 - lateShop.amount : 1_250_000;
    curTx = [
      ...spread('food', foodNow, 8, first, yesterday >= first ? yesterday : today),
      lateFood,
      lateShop,
      coffee,
      ...spread('transport', 520_000, 5, first, today),
      ...spread('shopping', shopNow, 3, first, today),
      ...spread('entertainment', 100_000, 1, first, today),
      ...fixedBills(1_150_000, first, today),
      ...spread('other', 120_000, 2, first, today),
    ];
  } else {
    // demo2: 6 ngày gần nhất đạt (≤ 170k/ngày, không tính Hóa đơn), ngày thứ 7 vượt.
    curTx = [];
    const daily = [120_000, 95_000, 140_000, 60_000, 130_000, 110_000]; // hôm qua → 6 ngày trước
    daily.forEach((amt, i) => {
      const d = addDays(today, -(i + 1));
      curTx.push({ amount: amt - 30_000, category: 'food', merchant: 'Cơm tấm', date: d, description: null, isIncome: false });
      curTx.push({ amount: 30_000, category: 'transport', merchant: 'Grab', date: d, description: null, isIncome: false });
    });
    curTx.push({ amount: 260_000, category: 'shopping', merchant: 'Shopee', date: addDays(today, -7), description: null, isIncome: false });
    curTx.push({ amount: 1_150_000, category: 'bills', merchant: 'EVN điện', date: addDays(today, -8), description: null, isIncome: false });
  }

  // demo2: giao dịch tháng trước rải đều cả tháng; đầu tháng mới chúng rơi vào 8 ngày storyboard và làm gãy streak.
  // Bỏ các khoản đó để "6 ngày đạt, ngày thứ 7 vượt" đúng vào bất kỳ ngày nào (kỳ chấm kéo qua 1/12).
  const storyStart = addDays(today, -8);
  const prevKept = template === 'demo2' ? [...prevTx.filter((t) => t.date < storyStart && t.category === 'bills'), ...demo2History(prevFirst, today, storyStart)] : prevTx;

  // demo1: thêm 2 tháng cũ hơn có nhịp chi rõ (cuối tuần, sau lương, hoá đơn đúng ngày) cho mô phỏng cuối kỳ học.
  const older = template === 'demo1' ? [addMonths(prev, -2), addMonths(prev, -1)] : [];
  const olderTx = older.length > 0 ? [...patternedHistory(cycle.start(older[0]!), addDays(prevFirst, -1)), ...transferHistory(cycle.start(older[0]!), addDays(prevFirst, -1), payday)] : [];
  // demo1: lương kỳ trước và kỳ này về đúng ngày đầu kỳ, khớp ngày lương (trước đây chỉ 2 tháng cũ có lương, lại về ngày 1)
  const salaries = template === 'demo1' ? [salary(prevFirst), salary(first)] : [];

  return {
    user,
    payday,
    budgets: { ...Object.fromEntries(older.map((m) => [m, defaultBudgets()])), [prev]: defaultBudgets(), [month]: defaultBudgets() },
    transactions: [...olderTx, ...prevKept, ...salaries, ...curTx],
  };
}

/**
 * Lịch sử có nhịp tiêu dùng (tất định theo ngày): ngày thường ăn trưa + đi lại; thứ sáu ăn tối + giải trí; cuối tuần
 * ăn ngoài nhiều hơn, hay mua sắm; ngày 2 sau lương có một khoản mua sắm lớn; hoá đơn rơi đúng ngày 5, 10, 15.
 * Tổng mỗi danh mục một tháng vẫn dưới hạn mức mặc định.
 */
export function patternedHistory(from: string, to: string): Omit<TransactionRow, 'id' | 'userId'>[] {
  const out: Omit<TransactionRow, 'id' | 'userId'>[] = [];
  const tx = (amount: number, category: CategoryKey, merchant: string, date: string) =>
    out.push({ amount: Math.round(amount / 1000) * 1000, category, merchant, date, description: null, isIncome: false });
  // Nhiễu tất định 0..1 theo ngày + kênh.
  const noise = (date: string, ch: number) => {
    let h = 2166136261 ^ ch;
    for (let i = 0; i < date.length; i++) h = Math.imul(h ^ date.charCodeAt(i), 16777619);
    return ((h >>> 0) % 1000) / 1000;
  };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    const dom = Number(d.slice(8, 10));
    if (dom === 5) tx(720_000, 'bills', 'EVN điện', d);
    if (dom === 10) tx(250_000, 'bills', 'Internet FPT', d);
    if (dom === 15) tx(150_000, 'bills', 'Điện thoại', d);
    if (dom === 2) tx(400_000 + noise(d, 9) * 100_000, 'shopping', 'Shopee', d);
    if (wd >= 1 && wd <= 4) {
      if (noise(d, 1) < 0.7) tx(30_000 + noise(d, 2) * 15_000, 'food', 'Cơm tấm', d);
      if (noise(d, 3) < 0.5) tx(18_000 + noise(d, 4) * 10_000, 'transport', 'Grab', d);
    } else if (wd === 5) {
      tx(75_000 + noise(d, 2) * 30_000, 'food', 'GrabFood', d);
      if (noise(d, 5) < 0.4) tx(80_000 + noise(d, 6) * 40_000, 'entertainment', 'CGV', d);
      tx(25_000, 'transport', 'Grab', d);
    } else {
      tx(90_000 + noise(d, 2) * 50_000, 'food', wd === 6 ? 'Lẩu' : 'Phở', d);
      if (noise(d, 7) < (wd === 6 ? 0.3 : 0.15)) tx(120_000 + noise(d, 8) * 120_000, 'shopping', 'TikTok Shop', d);
      if (wd === 6 && noise(d, 5) < 0.3) tx(60_000 + noise(d, 6) * 30_000, 'entertainment', 'Trà sữa', d);
      tx(35_000 + noise(d, 4) * 15_000, 'transport', 'Be', d);
    }
  }
  return out;
}

/**
 * demo2: chi đều mỗi ngày trước 8 ngày storyboard (cửa sổ hồ sơ streak cần ~36 ngày). Ngày đạt 85.000, cứ 5 ngày có 1 ngày
 * 205.000 (vượt mục tiêu ≈ 170.000). Tổng mỗi danh mục trong một tháng vẫn dưới hạn mức để tháng trước không báo vượt.
 */
function demo2History(prevFirst: string, today: string, storyStart: string): Omit<TransactionRow, 'id' | 'userId'>[] {
  const out: Omit<TransactionRow, 'id' | 'userId'>[] = [];
  const back = addDays(today, -45);
  const start = back < prevFirst ? back : prevFirst;
  const tx = (amount: number, category: CategoryKey, merchant: string, date: string) => out.push({ amount, category, merchant, date, description: null, isIncome: false });
  for (let d = start, i = 0; d < storyStart; d = addDays(d, 1), i++) {
    if (i % 5 === 4) {
      tx(60_000, 'food', 'Bún bò', d);
      tx(130_000, 'shopping', 'Shopee', d);
      tx(15_000, 'other', 'Gửi xe', d);
    } else {
      tx(50_000, 'food', 'Cơm tấm', d);
      tx(20_000, 'transport', 'Grab', d);
      tx(15_000, 'entertainment', 'Trà sữa', d);
    }
  }
  return out;
}

/**
 * Chuyển khoản mẫu cho luồng chuyển tiền (demo1, 2 tháng cũ): người nhận lưu dạng "TÊN · Ngân hàng •••• 4 số cuối" và đã có
 * nhãn, để gợi ý nhãn có lịch sử mà học: góp cơm trưa với đồng nghiệp (Ăn uống), tiền phòng đầu tháng (Hóa đơn), đá bóng
 * cuối tuần (Giải trí), mua đồ của người quen (Mua sắm), lương về đúng ngày lương của tài khoản (khoản thu).
 */
export function transferHistory(from: string, to: string, payday = 1): Omit<TransactionRow, 'id' | 'userId'>[] {
  const out: Omit<TransactionRow, 'id' | 'userId'>[] = [];
  const tx = (amount: number, category: string, merchant: string, date: string, description: string, isIncome = false) =>
    out.push({ amount, category: category as CategoryKey, merchant, date, description, isIncome });
  let sat = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    const dom = Number(d.slice(8, 10));
    const mm = Number(d.slice(5, 7));
    if (wd === 2 || wd === 4) tx(45_000, 'food', 'TRAN THI MAI · Vietcombank •••• 1234', d, 'Gop com trua');
    if (wd === 6 && sat++ % 2 === 0) tx(120_000, 'entertainment', 'NGUYEN VAN NAM · Techcombank •••• 8899', d, 'Da bong');
    if (dom === 3) tx(2_500_000, 'bills', 'LE VAN HUNG · BIDV •••• 4567', d, `Tien phong thang ${mm}`);
    if (dom === 18) tx(350_000, 'shopping', 'HOANG MY · ACB •••• 3344', d, 'Mua ao');
    if (dom === payday) tx(15_000_000, 'income_salary', 'CONG TY TNHH SAO VIET · ACB •••• 2468', d, `Luong thang ${mm}`, true);
  }
  return out;
}
