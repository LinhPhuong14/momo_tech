import { isFixedCost, type CategoryKey } from '@app/shared';
import type { TransactionRow, UserRow } from '../data/types';
import { addDays } from '../lib/time';

/**
 * Dòng thời gian cho tài khoản demo: dữ liệu mẫu tạo lúc mở demo, sau đó vẫn "sống" tiếp theo ngày thật.
 * - Bù ngày (sync): mỗi ngày đã trôi qua mà chưa có dữ liệu được sinh bằng cách lấy một ngày CÙNG THỨ trong lịch sử của
 *   chính người dùng (kể cả ngày không chi), giữ nguyên danh mục và nơi chi, xê dịch số tiền ±15%. Khoản định kỳ (hoá đơn,
 *   lương) lặp đúng ngày của tháng trước. Nhờ vậy nhịp cuối tuần, ngày sau lương, ngày không chi vẫn giống người thật.
 * - Phát trực tiếp (tick): sinh một khoản chi cho lúc này, danh mục theo khung giờ (trưa ăn uống, tối giải trí…),
 *   nơi chi và cỡ tiền lấy từ lịch sử của người dùng. Không bịa tên quán: chỉ dùng lại tên đã có trong sổ.
 * Chỉ áp cho tài khoản demo (bản sao hoặc tài khoản mẫu), không bao giờ ghi vào sổ của tài khoản thật.
 */

export const BACKFILL_MAX_DAYS = 30;
/** Cửa sổ lịch sử làm mẫu: 8 tuần, mỗi thứ có 8 ngày để chọn. */
export const POOL_DAYS = 56;
const JITTER = 0.15;
const TRANSFER_KEY = / · .+ •••• \d{4}$/;

export type NewTxn = Omit<TransactionRow, 'id' | 'userId'>;

export function isTimelineUser(u: Pick<UserRow, 'demoTemplate' | 'passwordHash'>): boolean {
  return u.demoTemplate !== null || u.passwordHash === null;
}

/** Bộ sinh số giả ngẫu nhiên có seed (mulberry32): cùng seed cùng kết quả, để test được. */
export function rngOf(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const jitter = (amount: number, r: () => number) => Math.max(1000, Math.round((amount * (1 - JITTER + 2 * JITTER * r())) / 1000) * 1000);
const recurring = (t: Pick<TransactionRow, 'isIncome' | 'category'>) => t.isIncome || isFixedCost(t.category);

/** Cùng ngày của tháng trước (31/3 → 28 hoặc 29/2 thì bỏ qua). */
function sameDayLastMonth(date: string): string | null {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  if (d > last) return null;
  return `${py}-${String(pm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Sinh giao dịch cho các ngày [from..to] từ lịch sử `history` (giao dịch trước `from`).
 * Ngày đã sinh cũng thành lịch sử cho ngày sau (để khoản định kỳ hằng tháng lặp tiếp khi bù dài).
 */
export function generateDays(history: TransactionRow[] | NewTxn[], from: string, to: string, seed: string): NewTxn[] {
  const out: NewTxn[] = [];
  const all: NewTxn[] = [...history];
  const earliest = all.reduce((m, t) => (t.date < m ? t.date : m), from);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = rngOf(`${seed}|${d}`);
    // Định kỳ: lặp lại đúng khoản của cùng ngày tháng trước (hoá đơn, tiền nhà, lương).
    const prevDay = sameDayLastMonth(d);
    if (prevDay) for (const t of all) if (t.date === prevDay && recurring(t)) out.push({ ...t, date: d });
    // Linh hoạt: lấy một ngày cùng thứ trong POOL_DAYS ngày trước d (kể cả ngày không chi), chỉ trong khoảng có lịch sử.
    const usable: string[] = [];
    for (let k = 7; k <= POOL_DAYS; k += 7) if (addDays(d, -k) >= earliest) usable.push(addDays(d, -k));
    if (usable.length === 0) continue;
    const pick = usable[Math.floor(r() * usable.length)]!;
    for (const t of all) {
      if (t.date !== pick || recurring(t)) continue;
      out.push({ amount: jitter(t.amount, r), category: t.category, merchant: t.merchant, date: d, description: t.description, isIncome: false });
    }
    all.push(...out.filter((t) => t.date === d));
  }
  return out;
}

/** Danh mục hợp với khung giờ (giờ Việt Nam), xếp theo ưu tiên. */
export function categoriesForHour(hour: number): CategoryKey[] {
  if (hour >= 6 && hour < 10) return ['food', 'transport'];
  if (hour >= 10 && hour < 14) return ['food'];
  if (hour >= 14 && hour < 17) return ['food', 'shopping'];
  if (hour >= 17 && hour < 19) return ['transport', 'food'];
  if (hour >= 19 && hour < 23) return ['food', 'entertainment', 'shopping'];
  return ['shopping', 'entertainment'];
}

/**
 * Một khoản chi "vừa xảy ra" lúc `hour` ngày `today`: chọn danh mục theo khung giờ (có tính tần suất của người dùng),
 * rồi lấy một khoản cùng danh mục trong lịch sử làm mẫu (nơi chi, mô tả, cỡ tiền ±15%).
 */
export function liveTransaction(history: TransactionRow[], today: string, hour: number, seed: string): NewTxn | null {
  const r = rngOf(seed);
  // Bỏ khoản chuyển khoản cho người quen (merchant dạng "TÊN · Ngân hàng •••• 1234"): khoản tự sinh nên là chi tiêu thường.
  const flex = history.filter((t) => !recurring(t) && t.date < today && t.date >= addDays(today, -POOL_DAYS) && !TRANSFER_KEY.test(t.merchant ?? ''));
  if (flex.length === 0) return null;
  const wanted = categoriesForHour(hour);
  const pool = flex.filter((t) => wanted.includes(t.category));
  const src = pool.length > 0 ? pool : flex;
  const t = src[Math.floor(r() * src.length)]!;
  return { amount: jitter(t.amount, r), category: t.category, merchant: t.merchant, date: today, description: t.description, isIncome: false };
}

export function hourVN(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hour12: false }).format(now)) % 24;
}
