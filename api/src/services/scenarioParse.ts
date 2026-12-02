import { formatPercent, formatVND, type SimScenario } from '@app/shared';
import { percentIn, stripPercents } from '../lib/percent';
import { normalizeVN } from '../lib/text';
import { addDays, weekdayOf } from '../lib/time';
import { ruleCategory } from './categorize';
import { parseMoney } from './splitParse';

/**
 * Đọc câu nói tự nhiên thành kịch bản mô phỏng, bằng quy tắc (luôn chạy được, không cần mạng). Dùng làm đường dự phòng
 * khi model không chạy hoặc trả sai. Hiểu các ý thường gặp:
 *   "bớt ăn uống 20%", "giảm ăn uống 36,5%", "cắt hẳn trà sữa", "tăng di chuyển 10%" → catScale
 *   "giảm chi tiêu 20%" (không nêu mục)                                    → catScale mọi mục trừ hóa đơn cố định
 *   "cuối tuần nhẹ tay" / "cuối tuần bớt 30%"                              → weekendScale
 *   "mỗi tuần nhịn chi 1 ngày"                                             → noSpendDays
 *   "để dành 1 triệu", "tiết kiệm 500k"                                    → savingsGoal
 *   "tăng hạn mức ăn uống 300k", "giảm ngân sách mua sắm 200k"            → limitDelta
 *   "mua tai nghe 2 triệu ngày 15", "đi Đà Lạt 3tr cuối tuần", "sinh nhật bạn 500k thứ 7" → planned
 */

export interface ScenarioContext {
  categories: { key: string; label: string; fixed: boolean }[];
  today: string;
  /** Ngày đầu tiên được mô phỏng (mai hoặc đầu kỳ tới) và ngày cuối kỳ. */
  first: string;
  end: string;
}

const ALIAS: [RegExp, string][] = [
  [/\b(an uong|an ngoai|an vat|do an|tra sua|ca phe|cafe|coffee|com|bun|pho|nha hang|quan an|an sang|an trua|an toi|nhau|lau)\b/, 'food'],
  [/\b(mua sam|shopping|quan ao|mua do|my pham|giay dep|online)\b/, 'shopping'],
  [/\b(giai tri|xem phim|phim|karaoke|game|choi|du lich|di choi|concert|gym)\b/, 'entertainment'],
  [/\b(di chuyen|grab|be|xang|xe|taxi|gui xe|xe buyt|ve may bay)\b/, 'transport'],
  [/\b(hoa don|tien dien|tien nuoc|tien nha|internet|dien thoai|hoc phi)\b/, 'bills'],
  [/\b(khac|linh tinh)\b/, 'other'],
];
const WD: [RegExp, number][] = [
  [/\b(chu nhat|cn)\b/, 0],
  [/\bthu (2|hai)\b/, 1],
  [/\bthu (3|ba)\b/, 2],
  [/\bthu (4|tu)\b/, 3],
  [/\bthu (5|nam)\b/, 4],
  [/\bthu (6|sau)\b/, 5],
  [/\bthu (7|bay)\b/, 6],
];

const clampDate = (d: string, c: ScenarioContext) => (d < c.first ? c.first : d > c.end ? c.end : d);

function categoryIn(n: string, c: ScenarioContext): string | null {
  const custom = c.categories.find((x) => !['food', 'transport', 'shopping', 'entertainment', 'bills', 'other'].includes(x.key) && n.includes(normalizeVN(x.label)));
  if (custom) return custom.key;
  for (const [re, key] of ALIAS) if (re.test(n) && c.categories.some((x) => x.key === key)) return key;
  const r = ruleCategory(n);
  return r && c.categories.some((x) => x.key === r) ? r : null;
}

/** Ngày trong câu: "ngày 15", "15/12", "thứ 7", "chủ nhật", "cuối tuần", "mai", "tuần sau", "cuối kỳ"; không có → null. */
function dateIn(n: string, c: ScenarioContext): string | null {
  const dm = n.match(/\b(\d{1,2})\s*[/-]\s*(\d{1,2})\b/);
  const dOnly = n.match(/\bngay\s+(\d{1,2})\b/);
  const candidates: string[] = [];
  for (let d = c.first; d <= c.end; d = addDays(d, 1)) candidates.push(d);
  if (dm) {
    const hit = candidates.find((d) => Number(d.slice(8, 10)) === Number(dm[1]) && Number(d.slice(5, 7)) === Number(dm[2]));
    if (hit) return hit;
  }
  if (dOnly) {
    const hit = candidates.find((d) => Number(d.slice(8, 10)) === Number(dOnly[1]));
    if (hit) return hit;
  }
  if (/\b(ngay mai|mai)\b/.test(n)) return clampDate(addDays(c.today, 1), c);
  if (/\b(cuoi ky|cuoi thang)\b/.test(n)) return clampDate(addDays(c.end, -1), c);
  if (/\b(dau ky|dau thang)\b/.test(n)) return c.first;
  const after = /\btuan sau\b/.test(n) ? addDays(c.today, 7) : c.first;
  if (/\bcuoi tuan\b/.test(n)) return candidates.find((d) => d >= after && weekdayOf(d) === 6) ?? null;
  for (const [re, wd] of WD) if (re.test(n)) return candidates.find((d) => d >= after && weekdayOf(d) === wd) ?? null;
  if (/\btuan sau\b/.test(n)) return clampDate(after, c);
  return null;
}

/** Bỏ ngày, phần trăm, số lượng ngày rồi mới tìm tiền ("ngày 15" không phải 15.000đ). */
function moneyIn(n: string): number | null {
  const cleaned = stripPercents(n)
    .replace(/\b\d{1,2}\s*[/-]\s*\d{1,2}\b/g, ' ')
    .replace(/\bngay\s+\d{1,2}\b/g, ' ')
    .replace(/\bthu\s+[2-7]\b/g, ' ')
    .replace(/\b\d\s+ngay\b/g, ' ');
  const m = cleaned.match(/(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|tr|trieu|cu|d|vnd|dong)?(\d{1,3})?(?![a-z0-9])/);
  if (!m) return null;
  const v = parseMoney(m[1]!, m[2], m[3]);
  return v > 0 ? v : null;
}

/** Lời nhờ giải thích kết quả đang xem. */
const EXPLAIN = /\b(giai thich|chi tiet|tai sao|vi sao|sao lai|la sao|nghia la (gi|sao)|cach tinh|tinh the nao|tinh sao|dua vao dau|dua tren gi|co chac|dung khong|hieu sao|y la gi|the nghia la|noi ro|cu the hon|ro hon)\b/;
/** Từ để hỏi và tiểu từ hỏi cuối câu ("có vượt không", "đã hết chưa"). */
const ASK = /\b(bao nhieu|the nao|ra sao|nhu nao|thi sao|la gi|lam gi|o dau|tu dau|khi nao|bao gio|ngay nao|muc nao|cai nao|cho nao|may (ngay|lan|muc|tuan)|co phai|duoc khong|co nen|nen (khong|ko))\b|\b(khong|ko|chua|nhi)\s*$/;
/** Động từ đổi nhịp chi hay thêm khoản: dấu hiệu của một lệnh tính thử. */
const CHANGE_VERB = /\b(bot|giam|cat|tang|them|mua|chi them|khong chi|nhin|de danh|tiet kiem|dat|doi|nang|ha|chuyen|nhe tay|cat han|bo han)\b/;
const HYPOTHETICAL = /\b(neu|gia su|gia nhu|lo nhu|thu xem|tinh thu)\b/;

/**
 * Câu hỏi về kết quả đang xem, không phải lệnh tính thử (Linh 02/12: đừng sinh kịch bản cho mọi câu; QC 02/12: tách
 * lệnh tính thử khỏi câu hỏi chung). Màn Mô phỏng trả lời câu hỏi bằng phần giải thích số đang xem.
 * - Không có dấu hỏi, từ để hỏi hay lời nhờ giải thích → lệnh ("bớt ăn uống 20%", "cuối tuần nhẹ tay", "mua giày 500k").
 * - Có dấu hỏi mà vẫn nêu thay đổi cụ thể (động từ thay đổi kèm số, hoặc "nếu/giả sử") → vẫn là lệnh
 *   ("bớt ăn uống 20% thì sao?", "nếu bớt trà sữa thì sao", "để dành 1 triệu được không?").
 * - Còn lại là câu hỏi: "cuối tháng còn bao nhiêu?", "mục nào đang vượt", "số 3 triệu này lấy ở đâu?", "có nên bớt ăn uống không?".
 */
export function isSimQuestion(text: string): boolean {
  const n = normalizeVN(text);
  const asks = EXPLAIN.test(n) || ASK.test(n.replace(/[?!.…\s]+$/, '')) || /\?\s*$/.test(text);
  if (!asks) return false;
  return !(CHANGE_VERB.test(n) && (/\d/.test(n) || HYPOTHETICAL.test(n)));
}

/** Câu có nhắc một thay đổi (động từ thay đổi hoặc con số): đọc không ra kịch bản thì nên hỏi lại cho rõ, không coi là câu hỏi. */
export function mentionsChange(text: string): boolean {
  const n = normalizeVN(text);
  return CHANGE_VERB.test(n) || /\d/.test(n) || /\b(cuoi tuan|moi tuan|nhin chi)\b/.test(n);
}

export function parseScenarioRules(text: string, c: ScenarioContext): SimScenario {
  const s: SimScenario = {};
  // Dấu phẩy, dấu chấm nằm giữa hai chữ số là phần thập phân ("36,5%", "1,2 triệu", "1.200.000"), không phải chỗ ngắt ý
  const clauses = normalizeVN(text)
    .split(/[;\n]|(?<!\d)[,.]|[,.](?!\d)|\bva\b|\bnhung\b|\bthem nua\b|\broi\b/)
    .map((x) => x.trim())
    .filter(Boolean);
  for (const n of clauses) {
    const pct = percentIn(n);
    const cut = /\b(giam|bot|cat|it hon|tiet kiem|han che)\b/.test(n);
    const raise = /\b(tang|them|nhieu hon)\b/.test(n);
    const cat = categoryIn(n, c);

    if (/\bcuoi tuan\b/.test(n) && (cut || raise || /\bnhe tay\b/.test(n)) && !moneyIn(n)) {
      s.weekendScale = pct !== null ? clampScale(1 + ((raise && !cut ? 1 : -1) * pct) / 100) : raise && !cut ? 1.3 : 0.7;
      continue;
    }
    const noSpend = n.match(/\b(nhin chi|khong chi|khong tieu|nhin tieu|ngay khong chi|no spend)\b.*?(\d)\s*ngay|\b(\d)\s*ngay\s*(khong chi|khong tieu|nhin)/);
    if (noSpend || /\b(nhin chi|khong chi tieu|khong tieu gi)\b/.test(n)) {
      const k = Number(noSpend?.[2] ?? noSpend?.[3] ?? 1);
      s.noSpendDays = Math.max(0, Math.min(3, k));
      continue;
    }
    const goal = /\b(de danh|tiet kiem duoc|danh ra|giu lai|con lai|du lai|de lai)\b/.test(n) ? moneyIn(n) : null;
    if (goal) {
      s.savingsGoal = goal;
      continue;
    }
    if (/\b(han muc|ngan sach)\b/.test(n) && cat && (cut || raise)) {
      const v = moneyIn(n);
      if (v) {
        s.limitDelta = { ...s.limitDelta, [cat]: (raise && !cut ? 1 : -1) * v };
        continue;
      }
    }
    if (cat && (cut || raise) && (pct !== null || /\b(cat han|bo han|khong .* nua)\b/.test(n))) {
      const scale = /\b(cat han|bo han)\b/.test(n) ? 0 : 1 + ((raise && !cut ? 1 : -1) * (pct ?? 100)) / 100;
      s.catScale = { ...s.catScale, [cat]: clampScale(scale) };
      continue;
    }
    // "Giảm chi tiêu 20%" không nêu mục: áp cho mọi mục chi trừ hóa đơn cố định
    if (!cat && (cut || raise) && pct !== null && /\b(chi tieu|chi|tieu|moi thu|tat ca|toan bo|moi muc)\b/.test(n)) {
      const scale = clampScale(1 + ((raise && !cut ? 1 : -1) * pct) / 100);
      const flex = c.categories.filter((x) => !x.fixed);
      if (flex.length > 0) {
        s.catScale = { ...s.catScale, ...Object.fromEntries(flex.map((x) => [x.key, scale])) };
        continue;
      }
    }
    const amount = moneyIn(n);
    if (amount && !cut) {
      const date = dateIn(n, c) ?? clampDate(addDays(c.first, 6), c);
      s.planned = [...(s.planned ?? []), { amount, category: cat ?? 'shopping', date }].slice(0, 5);
    }
  }
  return s;
}

/** Hệ số nhịp chi trong 0..2, giữ ba chữ số thập phân để "36,5%" vẫn là 0,635 (không làm tròn thành 0,64). */
const clampScale = (v: number) => Math.max(0, Math.min(2, Math.round(v * 1000) / 1000));

/** Diễn giải kịch bản thành các ý ngắn (do code ghép, không qua model) để người dùng kiểm lại. */
export function describeScenario(s: SimScenario, c: ScenarioContext): string[] {
  const label = (k: string) => c.categories.find((x) => x.key === k)?.label ?? k;
  const out: string[] = [];
  for (const [k, v] of Object.entries(s.catScale ?? {})) {
    if (v === 1) continue;
    out.push(v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${v < 1 ? '−' : '+'}${formatPercent(Math.abs(1 - v))}`);
  }
  if (s.weekendScale !== undefined && s.weekendScale !== 1) out.push(`Cuối tuần ${s.weekendScale < 1 ? '−' : '+'}${formatPercent(Math.abs(1 - s.weekendScale))}`);
  if (s.noSpendDays) out.push(`${s.noSpendDays} ngày không chi mỗi tuần`);
  for (const p of s.planned ?? []) out.push(`${label(p.category)} ${formatVND(p.amount)} ngày ${p.date.slice(8, 10)}/${p.date.slice(5, 7)}`);
  if (s.savingsGoal) out.push(`Để dành ${formatVND(s.savingsGoal)}`);
  for (const [k, v] of Object.entries(s.limitDelta ?? {})) if (v) out.push(`Hạn mức ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`);
  return out;
}

/** Kiểm và kẹp kịch bản (từ model hoặc quy tắc) vào giới hạn hợp lệ của kỳ. */
export function sanitizeScenario(raw: SimScenario, c: ScenarioContext): SimScenario {
  const keys = new Set(c.categories.map((x) => x.key));
  const s: SimScenario = {};
  const cs = Object.entries(raw.catScale ?? {}).filter(([k, v]) => keys.has(k) && Number.isFinite(v));
  if (cs.length) s.catScale = Object.fromEntries(cs.map(([k, v]) => [k, clampScale(v)]));
  if (raw.weekendScale !== undefined && Number.isFinite(raw.weekendScale)) s.weekendScale = clampScale(raw.weekendScale);
  if (raw.noSpendDays) s.noSpendDays = Math.max(0, Math.min(3, Math.round(raw.noSpendDays)));
  const ld = Object.entries(raw.limitDelta ?? {}).filter(([k, v]) => keys.has(k) && Number.isFinite(v) && Math.abs(v) <= 100_000_000);
  if (ld.length) s.limitDelta = Object.fromEntries(ld.map(([k, v]) => [k, Math.round(v / 1000) * 1000]));
  const pl = (raw.planned ?? [])
    .filter((p) => keys.has(p.category) && Number.isFinite(p.amount) && p.amount > 0 && p.amount <= 1_000_000_000 && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
    .map((p) => ({ amount: Math.round(p.amount / 1000) * 1000, category: p.category, date: clampDate(p.date, c) }))
    .slice(0, 5);
  if (pl.length) s.planned = pl;
  if (raw.savingsGoal && Number.isFinite(raw.savingsGoal) && raw.savingsGoal > 0) s.savingsGoal = Math.round(Math.min(raw.savingsGoal, 1_000_000_000) / 1000) * 1000;
  return s;
}

export const isEmptyScenario = (s: SimScenario) => describeScenario(s, { categories: [], today: '', first: '', end: '' }).length === 0;
