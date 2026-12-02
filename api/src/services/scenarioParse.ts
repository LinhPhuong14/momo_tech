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
  /** limit: hạn mức kỳ đang xem (để kẹp "giảm hạn mức" không quá hạn mức, và tính phần trăm ra tiền). */
  categories: { key: string; label: string; fixed: boolean; limit?: number | null }[];
  /**
   * Tỉ lệ một món ("trà sữa") trong mục chi của nó, từ lịch sử chi của người dùng: "bỏ trà sữa" chỉ bớt phần đó, không
   * cắt cả Ăn uống. null = không thấy món đó trong lịch sử.
   */
  itemShare?: (words: string) => { key: string; share: number; label: string } | null;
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

/**
 * Ngày người dùng nêu rõ ("ngày 20", "20/12") mà nằm sau ngày cuối tháng ngân sách, trong tháng kế (tới `nextEnd`): trả ngày
 * đó (QC 02/12 vòng 7, G5: "mua tai nghe 2 triệu ngày 20" từng bị đổi lặng lẽ thành 09/12). Ngày trong tháng này hoặc không
 * nêu ngày thì null.
 */
export function dateAfterPeriod(text: string, c: ScenarioContext, nextEnd: string): string | null {
  const n = normalizeVN(text);
  const dm = n.match(/\b(\d{1,2})\s*[/-]\s*(\d{1,2})\b/);
  const dOnly = n.match(/\bngay\s+(\d{1,2})\b/);
  if (!dm && !dOnly) return null;
  if (dateIn(n, c)) return null;
  for (let d = addDays(c.end, 1); d <= nextEnd; d = addDays(d, 1)) {
    const day = Number(d.slice(8, 10));
    if (dm ? day === Number(dm[1]) && Number(d.slice(5, 7)) === Number(dm[2]) : day === Number(dOnly![1])) return d;
  }
  return null;
}

/** Số tiền trong câu (đã bỏ ngày, phần trăm). */
export const moneyInText = (text: string) => moneyIn(wordPercents(normalizeVN(text)));
/** Câu nói chi vào tháng sau ("mua tai nghe 2 triệu tháng sau"). */
export const saysNextMonth = (text: string) => /\b(thang sau|ky sau|thang toi|sang thang)\b/.test(normalizeVN(text));
/** Câu bớt chi, để dành hay đổi ngân sách: không phải một khoản mua. */
export const saysCut = (text: string) => /\b(giam|bot|cat|it hon|tiet kiem|han che|de danh|giu lai|ngan sach|han muc|tang|nang|tra gop)\b/.test(normalizeVN(text));

/**
 * "Nếu mỗi ngày chỉ tiêu 100k thì cuối tháng còn bao nhiêu" (QC vòng 7, G7): mức chi mỗi ngày người dùng tự đặt, không phải
 * một khoản mua thêm 100k. "Mỗi ngày tiêu thêm 50k", "mỗi ngày nên chi bao nhiêu" thì null.
 */
export function dailyCapIn(text: string): number | null {
  const n = normalizeVN(text);
  if (!/\b(moi ngay|1 ngay|mot ngay|hang ngay)\b/.test(n) || !/\b(chi|tieu|xai)\b/.test(n) || /\b(them|nen)\b/.test(n)) return null;
  const v = moneyIn(n.replace(/\b(moi|1|mot|hang) ngay\b/g, ' '));
  return v && v >= 1000 && v <= 50_000_000 ? v : null;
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
// "bỏ trà sữa", "cai cà phê", "không đi xem phim nữa" cũng là thay đổi (QC 02/12 vòng 7, G2)
const CHANGE_VERB = /\b(bot|giam|cat|tang|them|mua|chi them|khong chi|nhin|de danh|tiet kiem|dat|doi|nang|ha|chuyen|nhe tay|cat han|bo han|bo|cai|nghi)\b|\bkhong (uong|an|mua|di|choi|goi|dat|xem)\b.*\bnua\b/;
const HYPOTHETICAL = /\b(neu|gia su|gia nhu|lo nhu|thu xem|tinh thu)\b/;
/** "bớt grab một nửa thì tiết kiệm được bao nhiêu": vế trước "thì" nêu thay đổi, vế sau mới hỏi. */
const CHANGE_THEN = new RegExp(`(?:${CHANGE_VERB.source}).*\\bthi\\b`);
/** Hỏi chính mức thay đổi ("bớt bao nhiêu thì đủ", "phải bớt mục nào"): là câu hỏi, không phải lệnh. */
const ASK_CHANGE = /\b(bot|giam|cat|tiet kiem|de danh)( them)? (bao nhieu|muc nao|cai nao|o dau|gi)\b|\b(phai|can|nen) (bot|giam|cat) (muc nao|o dau|gi|bao nhieu)\b/;

/**
 * Câu hỏi về kết quả đang xem, không phải lệnh tính thử (Linh 02/12: đừng sinh kịch bản cho mọi câu; QC 02/12: tách
 * lệnh tính thử khỏi câu hỏi chung). Màn Mô phỏng trả lời câu hỏi bằng phần giải thích số đang xem.
 * - Không có dấu hỏi, từ để hỏi hay lời nhờ giải thích → lệnh ("bớt ăn uống 20%", "cuối tuần nhẹ tay", "mua giày 500k").
 * - Có dấu hỏi mà vẫn nêu thay đổi cụ thể (động từ thay đổi kèm số, hoặc "nếu/giả sử") → vẫn là lệnh
 *   ("bớt ăn uống 20% thì sao?", "nếu bớt trà sữa thì sao", "để dành 1 triệu được không?").
 * - Còn lại là câu hỏi: "cuối tháng còn bao nhiêu?", "mục nào đang vượt", "số 3 triệu này lấy ở đâu?", "có nên bớt ăn uống không?".
 */
export function isSimQuestion(text: string): boolean {
  const n = wordPercents(normalizeVN(text));
  const asks = EXPLAIN.test(n) || ASK.test(n.replace(/[?!.…\s]+$/, '')) || /\?\s*$/.test(text);
  if (!asks) return false;
  if (ASK_CHANGE.test(n)) return true;
  return !(CHANGE_VERB.test(n) && (/\d/.test(n) || HYPOTHETICAL.test(n) || CHANGE_THEN.test(n)));
}

/** Câu có nhắc một thay đổi (động từ thay đổi hoặc con số): đọc không ra kịch bản thì nên hỏi lại cho rõ, không coi là câu hỏi. */
export function mentionsChange(text: string): boolean {
  const n = normalizeVN(text);
  return CHANGE_VERB.test(n) || /\d/.test(n) || /\b(cuoi tuan|moi tuan|nhin chi)\b/.test(n);
}

/** "một nửa" = 50%, "một phần ba" ≈ 33,3%, "gấp đôi" = +100%: đổi thành phần trăm trước khi đọc. */
function wordPercents(n: string): string {
  return n
    .replace(/\bmot nua\b/g, '50%')
    .replace(/\bmot phan ba\b/g, '33,3%')
    .replace(/\bmot phan tu\b|\bmot phan bon\b/g, '25%')
    .replace(/\bgap doi\b/g, 'tang 100%');
}

/** Tên mục chi (không phải tên món): "ăn uống", "mua sắm"… hoặc tên mục tự tạo. */
const CATEGORY_WORD = /\b(an uong|mua sam|giai tri|di chuyen|hoa don|khac|chi tieu)\b/;
const FULL_CUT = /\b(bo|cat han|bo han|cai|nghi|thoi|dung)\b|\bkhong (uong|an|mua|di|choi|goi|dat)\b.*\bnua\b/;
const ITEM_FILLER = new Set(['bo', 'cat', 'han', 'cai', 'nghi', 'thoi', 'dung', 'khong', 'uong', 'an', 'mua', 'di', 'choi', 'goi', 'dat', 'nua', 'bot', 'giam', 'it', 'hon', 'moi', 'ngay', 'tuan', 'thang', 'luon', 'di', 'het', 'cho', 'minh', 'toi', 'em', 'neu', 'thi', 'sao', 'the', 'nao', 'xem', 'thu', 'tinh']);

/** "Bỏ trà sữa", "bớt trà sữa 50%", "không uống trà sữa nữa": bớt đúng phần của món đó trong mục chi (theo lịch sử). */
function itemCut(n: string, c: ScenarioContext, pct: number | null): { key: string; scale: number; label: string; share: number; cut: number } | null {
  if (!c.itemShare || CATEGORY_WORD.test(n) || c.categories.some((x) => n.includes(normalizeVN(x.label)))) return null;
  const full = FULL_CUT.test(n);
  if (!full && pct === null) return null;
  // "nếu bỏ trà sữa thì cuối tháng còn bao nhiêu": món nằm giữa "nếu" và "thì"
  const words = stripPercents(n).replace(/\bthi\b.*$/, ' ').replace(/^(neu|gia su|gia nhu)\b/, ' ').replace(/\d+/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !ITEM_FILLER.has(w)).join(' ');
  if (!words) return null;
  const hit = c.itemShare(words);
  if (!hit || hit.share <= 0) return null;
  const cut = full && pct === null ? 1 : Math.min(1, (pct ?? 100) / 100);
  return { key: hit.key, scale: clampScale(1 - hit.share * cut), label: hit.label, share: hit.share, cut };
}

/**
 * "Giảm ngân sách ăn uống 20%" có hai nghĩa: chi ít hơn 20% (Mô phỏng thường hiểu vậy) hay hạ hạn mức 20%. Câu nêu ngân
 * sách/hạn mức kèm phần trăm (không kèm số tiền) thì hỏi lại kèm hai lựa chọn, không đoán (Linh 02/12).
 */
export interface ScenarioClarify {
  question: string;
  options: { label: string; text: string }[];
}
export function scenarioClarify(text: string, c: ScenarioContext): ScenarioClarify | null {
  const n = wordPercents(normalizeVN(text));
  // Chỉ chiều giảm: "tăng ngân sách ăn uống 10%" là lệnh đổi hạn mức (budgetChange.percentCommand, QC 02/12 vòng 2)
  if (!/\b(giam|bot|cat|ha)\b/.test(n) || /\b(tang|nang|them)\b/.test(n)) return null;
  // Chỉ hỏi khi nói "ngân sách" của một mục kèm phần trăm, không kèm số tiền; "hạn mức" là rõ (đổi hạn mức)
  if (!/\bngan sach\b/.test(n) || /\bhan muc\b/.test(n)) return null;
  const pct = percentIn(n);
  if (pct === null || pct <= 0 || pct > 100 || moneyIn(n) !== null) return null;
  const cat = categoryIn(n, c);
  const target = cat ? c.categories.find((x) => x.key === cat) : undefined;
  if (!target || !target.limit || target.limit <= 0) return null;
  const name = target.label;
  const p = formatPercent(pct / 100);
  const delta = Math.round((target.limit * pct) / 100 / 1000) * 1000;
  return {
    question: `Bạn muốn giữ ngân sách và thử chi ít hơn ${p} ở ${name}, hay giảm ngân sách ${name} ${p}?`,
    options: [
      { label: `Chi ít hơn ${p} ở ${name}`, text: `bớt ${name.toLowerCase()} ${p}` },
      { label: `Giảm ngân sách ${name} ${p} (−${formatVND(delta)})`, text: `giảm ngân sách ${name.toLowerCase()} ${formatVND(delta)}` },
    ],
  };
}

export function parseScenarioRules(text: string, c: ScenarioContext): SimScenario {
  const s: SimScenario = {};
  // Dấu phẩy, dấu chấm nằm giữa hai chữ số là phần thập phân ("36,5%", "1,2 triệu", "1.200.000"), không phải chỗ ngắt ý
  const clauses = wordPercents(normalizeVN(text))
    .split(/[;\n]|(?<!\d)[,.]|[,.](?!\d)|\bva\b|\bnhung\b|\bthem nua\b|\broi\b/)
    .map((x) => x.trim())
    .filter(Boolean);
  // Vế sau không có động từ ("bỏ trà sữa và cà phê") dùng lại cách bớt món của vế trước
  let lastItem: { cut: number } | null = null;
  for (const n of clauses) {
    const pct = percentIn(n);
    // "chi ít đi một nửa", "tiêu ít lại" cũng là bớt (QC vòng 7, S11)
    const cut = /\b(giam|bot|cat|it hon|it di|it lai|tiet kiem|han che)\b/.test(n);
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
    const bare: boolean = lastItem !== null && !cut && !raise && pct === null && !moneyIn(n) && !FULL_CUT.test(n);
    const item: ReturnType<typeof itemCut> = cut || FULL_CUT.test(n) ? itemCut(n, c, pct) : bare ? itemCut(`bo ${n}`, c, lastItem!.cut < 1 ? lastItem!.cut * 100 : null) : null;
    lastItem = item ? { cut: item.cut } : null;
    if (item) {
      // Nhiều món cùng mục ("bỏ trà sữa và cà phê"): cộng phần bớt của từng món
      s.catScale = { ...s.catScale, [item.key]: clampScale((s.catScale?.[item.key] ?? 1) - item.share * item.cut) };
      s.itemCuts = [...(s.itemCuts ?? []), { label: item.label, key: item.key, share: item.share, cut: item.cut }];
      continue;
    }
    if (/\b(han muc|ngan sach)\b/.test(n) && cat && (cut || raise)) {
      // "Giảm hạn mức ăn uống 20%": phần trăm của hạn mức đang có
      const lim = c.categories.find((x) => x.key === cat)?.limit ?? 0;
      const v = moneyIn(n) ?? (pct !== null && lim > 0 && /\bhan muc\b/.test(n) ? Math.round((lim * pct) / 100 / 1000) * 1000 : null);
      if (v) {
        s.limitDelta = { ...s.limitDelta, [cat]: (raise && !cut ? 1 : -1) * v };
        continue;
      }
    }
    if (cat && (cut || raise) && (pct !== null || (/\b(cat han|bo han|khong .* nua)\b/.test(n) && (CATEGORY_WORD.test(n) || !c.itemShare)))) {
      const scale = /\b(cat han|bo han)\b/.test(n) ? 0 : 1 + ((raise && !cut ? 1 : -1) * (pct ?? 100)) / 100;
      s.catScale = { ...s.catScale, [cat]: clampScale(scale) };
      continue;
    }
    // "Giảm chi tiêu 20%" không nêu mục: áp cho mọi mục chi trừ hóa đơn cố định
    if (!cat && (cut || raise) && pct !== null && /\b(chi tieu|chi|tieu|moi thu|tat ca|toan bo|moi muc|ngan sach)\b/.test(n)) {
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
  const itemKeys = new Set((s.itemCuts ?? []).map((x) => x.key));
  for (const it of s.itemCuts ?? []) {
    const total = s.catScale?.[it.key];
    out.push(`${it.cut >= 1 ? 'Bỏ' : `Bớt ${formatPercent(it.cut)}`} ${it.label} (${formatPercent(it.share)} tiền ${label(it.key)})${total !== undefined && total !== 1 ? `: ${label(it.key)} −${formatPercent(1 - total)}` : ''}`);
  }
  for (const [k, v] of Object.entries(s.catScale ?? {})) {
    if (v === 1 || itemKeys.has(k)) continue;
    out.push(v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${v < 1 ? '−' : '+'}${formatPercent(Math.abs(1 - v))}`);
  }
  if (s.weekendScale !== undefined && s.weekendScale !== 1) out.push(`Cuối tuần ${s.weekendScale < 1 ? '−' : '+'}${formatPercent(Math.abs(1 - s.weekendScale))}`);
  if (s.noSpendDays) out.push(`${s.noSpendDays} ngày không chi mỗi tuần`);
  for (const p of s.planned ?? []) out.push(`${label(p.category)} ${formatVND(p.amount)} ngày ${p.date.slice(8, 10)}/${p.date.slice(5, 7)}`);
  if (s.savingsGoal) out.push(`Để dành ${formatVND(s.savingsGoal)}`);
  for (const [k, v] of Object.entries(s.limitDelta ?? {})) if (v) out.push(`Ngân sách ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`);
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
  // Hạ hạn mức không quá hạn mức đang có (QC 02/12: "giảm giải trí một nửa" thành −600.000đ khi hạn mức chỉ 500.000đ)
  const limitOf = (k: string) => c.categories.find((x) => x.key === k)?.limit ?? null;
  const ldc = ld.map(([k, v]) => [k, Math.round((limitOf(k) !== null && v < 0 ? Math.max(v, -limitOf(k)!) : v) / 1000) * 1000] as const).filter(([, v]) => v !== 0);
  if (ldc.length) s.limitDelta = Object.fromEntries(ldc);
  const ic = (raw.itemCuts ?? []).filter((x) => s.catScale?.[x.key] !== undefined && x.share > 0 && x.share <= 1 && x.cut > 0 && x.cut <= 1).slice(0, 5);
  if (ic.length) s.itemCuts = ic.map((x) => ({ label: String(x.label).slice(0, 40), key: x.key, share: x.share, cut: x.cut }));
  const pl = (raw.planned ?? [])
    .filter((p) => keys.has(p.category) && Number.isFinite(p.amount) && p.amount > 0 && p.amount <= 1_000_000_000 && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
    .map((p) => ({ amount: Math.round(p.amount / 1000) * 1000, category: p.category, date: clampDate(p.date, c) }))
    .slice(0, 5);
  if (pl.length) s.planned = pl;
  if (raw.savingsGoal && Number.isFinite(raw.savingsGoal) && raw.savingsGoal > 0) s.savingsGoal = Math.round(Math.min(raw.savingsGoal, 1_000_000_000) / 1000) * 1000;
  return s;
}

export const isEmptyScenario = (s: SimScenario) => describeScenario(s, { categories: [], today: '', first: '', end: '' }).length === 0;

/**
 * Tỉ lệ món trong mục chi từ lịch sử (60 ngày): khoản có mô tả/nơi chi chứa cụm từ, mục hay gặp nhất của các khoản đó,
 * tỉ lệ = tổng các khoản đó / tổng mục đó cùng khoảng. Tên hiển thị lấy theo mô tả hay gặp nhất.
 */
/**
 * Người dùng gọi theo việc ("xem phim", "cà phê") còn lịch sử ghi theo nơi chi ("CGV", "Highlands"): chỉ dùng khi chính cụm
 * từ không khớp khoản nào (QC 02/12 vòng 7, S19). Tên chuỗi phổ biến, để khớp với lịch sử của chính người dùng.
 */
const ITEM_ALIAS: [RegExp, string[]][] = [
  [/^(di )?(xem )?phim$|^rap( phim)?$/, ['cgv', 'galaxy', 'lotte cinema', 'bhd', 'cinestar', 'beta cinemas', 'phim']],
  [/^(ca phe|cafe|cf)$/, ['highlands', 'phuc long', 'the coffee house', 'starbucks', 'katinat', 'cong ca phe', 'cafe']],
];
const wordRe = (phrase: string) => new RegExp(`(^|\\s)${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);

export function itemShareFrom(txns: { amount: number; category: string; description: string | null; merchant: string | null; isIncome: boolean }[]): NonNullable<ScenarioContext['itemShare']> {
  const spends = txns.filter((t) => !t.isIncome);
  return (words: string) => {
    const phrase = words.trim();
    if (phrase.length < 2) return null;
    const textOf = (t: (typeof spends)[number]) => normalizeVN(`${t.description ?? ''} ${t.merchant ?? ''}`);
    let re = wordRe(phrase);
    let hits = spends.filter((t) => re.test(textOf(t)));
    const alias = hits.length === 0 ? ITEM_ALIAS.find(([k]) => k.test(phrase))?.[1] : undefined;
    if (alias) {
      re = new RegExp(alias.map((a) => wordRe(a).source).join('|'));
      hits = spends.filter((t) => re.test(textOf(t)));
    }
    if (hits.length === 0) return null;
    const byCat = new Map<string, number>();
    for (const t of hits) byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount);
    const key = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const catTotal = spends.filter((t) => t.category === key).reduce((x, t) => x + t.amount, 0);
    const names = new Map<string, number>();
    for (const t of hits) {
      // Tên hiển thị: phần (mô tả hoặc nơi chi) chứa cụm từ, giữ dấu
      const name = [t.description, t.merchant].find((x) => x && re.test(normalizeVN(x)))?.trim();
      if (t.category === key && name) names.set(name, (names.get(name) ?? 0) + 1);
    }
    const label = ([...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? phrase).slice(0, 30);
    return catTotal > 0 ? { key, share: Math.round((byCat.get(key)! / catTotal) * 1000) / 1000, label } : null;
  };
}
