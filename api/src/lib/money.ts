import { normalizeVN } from './text';

/**
 * Bắt số tiền trong câu tiếng Việt, kể cả gõ không dấu/teencode:
 * "150k", "150 nghìn", "1tr2", "1,5 triệu", "200.000đ", "200000 dong", "2 củ", "ăn gì với 150".
 * Dùng cho cả input người dùng (slot max_budget) và output LLM (number guard).
 */
interface Hit {
  start: number;
  end: number;
  value: number;
}

const num = (s: string) => Number(s.replace(',', '.'));

const RULES: { re: RegExp; toValue: (m: RegExpExecArray) => number | null }[] = [
  // 1 tỷ, 1,5 tỉ, 2ty, 1 ty 2 (QC 02/12 P0 #4: trước đây "1 tỷ" thành 1.000đ)
  {
    re: /(\d+(?:[.,]\d+)?)\s*(?:ty|ti)(?![a-z])\s*(\d{1,3})?(?!\d)/g,
    toValue: (m) => {
      const base = num(m[1]!) * 1_000_000_000;
      const tail = m[2];
      if (!tail) return base;
      const scale = tail.length === 1 ? 100_000_000 : tail.length === 2 ? 10_000_000 : 1_000_000;
      return base + Number(tail) * scale;
    },
  },
  // 1tr2, 1 tr 5, 2trieu, 1,5 trieu, 1tr200
  {
    re: /(\d+(?:[.,]\d+)?)\s*(?:tr|trieu)(?![a-z])\s*(\d{1,3})?(?!\d)/g,
    toValue: (m) => {
      const base = num(m[1]!) * 1_000_000;
      const tail = m[2];
      if (!tail) return base;
      const scale = tail.length === 1 ? 100_000 : tail.length === 2 ? 10_000 : 1_000;
      return base + Number(tail) * scale;
    },
  },
  // 2 cu (= 2 triệu, tiếng lóng)
  { re: /(\d+(?:[.,]\d+)?)\s*cu(?![a-z])/g, toValue: (m) => num(m[1]!) * 1_000_000 },
  // 150k, 150 nghin, 150 ngan, 150ng, 1.5k
  {
    re: /(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan|ng)(?![a-z])/g,
    toValue: (m) => Math.round(num(m[1]!) * 1000),
  },
  // 1.234.567d / 200,000 vnd / 200.000
  {
    re: /(\d{1,3}(?:[.,]\d{3})+)\s*(?:d|vnd|dong)?(?![a-z\d])/g,
    toValue: (m) => Number(m[1]!.replace(/[.,]/g, '')),
  },
  // 200000d / 200000 dong / 200000
  {
    // (?<![\d/]) để không bắt năm trong "11/2026"
    re: /(?<![\d/])(\d{4,})\s*(?:d|vnd|dong)?(?![a-z\d])/g,
    toValue: (m) => Number(m[1]!),
  },
  // "voi 150", "co 150", "duoi 150", "tam 150" → 150k
  {
    re: /(?:voi|co|duoi|tam|khoang|budget)\s+(\d{2,3})(?![\d.,a-z])/g,
    toValue: (m) => Number(m[1]!) * 1000,
  },
];

export function extractMoneyAmounts(text: string): number[] {
  const s = normalizeVN(text);
  const taken: boolean[] = new Array(s.length).fill(false);
  const hits: Hit[] = [];
  for (const { re, toValue } of RULES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.slice(start, end).some(Boolean)) continue;
      const value = toValue(m);
      if (value === null || !Number.isFinite(value) || value <= 0) continue;
      for (let i = start; i < end; i++) taken[i] = true;
      hits.push({ start, end, value });
    }
  }
  return hits.sort((a, b) => a.start - b.start).map((h) => h.value);
}

/** Số tiền đầu tiên trong câu, hoặc null. */
export function parseMoney(text: string): number | null {
  return extractMoneyAmounts(text)[0] ?? null;
}
