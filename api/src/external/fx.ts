import { ExternalError, fetchWithTimeout } from './http';

/**
 * Tỷ giá ngoại tệ sang VND cho agent (tool get_exchange_rate).
 * - Nguồn chính: bảng tỷ giá XML công khai của Vietcombank (mua tiền mặt / mua chuyển khoản / bán).
 * - Dự phòng: tỷ giá tham chiếu theo ngày của currency-api (mã nguồn mở, qua CDN jsDelivr), chỉ có giá giữa.
 * - Cache trong RAM (mặc định 3 giờ) để không thêm độ trễ vào lượt chat; nguồn lỗi thì dùng bản cache cũ nếu có.
 * Dữ liệu dạng số có cấu trúc, không có văn bản tự do nên không mang theo chỉ dẫn lạ vào prompt.
 */

export interface FxQuote {
  /** VND cho 1 đơn vị ngoại tệ. */
  buyCash: number | null;
  buyTransfer: number | null;
  sell: number | null;
  /** Giá tham chiếu (nguồn dự phòng chỉ có giá này). */
  mid: number | null;
}

export interface FxTable {
  source: string;
  /** ISO, thời điểm nguồn công bố (hoặc lúc tải nếu nguồn không ghi). */
  updatedAt: string;
  rates: Record<string, FxQuote>;
}

export interface FxProvider {
  getRates(): Promise<FxTable>;
}

export const VCB_URL = 'https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx';
export const CURRENCY_API_URL = 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/vnd.json';

const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const v = Number(s.replace(/,/g, '').trim());
  return Number.isFinite(v) && v > 0 ? v : null;
};

/** `<DateTime>11/29/2026 4:59:59 PM</DateTime>` + `<Exrate CurrencyCode="USD" Buy="25,100.00" Transfer="25,130.00" Sell="25,490.00"/>` */
export function parseVcbXml(xml: string, now = new Date()): FxTable {
  const rates: Record<string, FxQuote> = {};
  for (const m of xml.matchAll(/<Exrate\s+([^>]*?)\/?>/g)) {
    const attrs = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
    const code = attrs.CurrencyCode?.trim().toUpperCase();
    if (!code || !/^[A-Z]{3}$/.test(code)) continue;
    const q: FxQuote = { buyCash: num(attrs.Buy), buyTransfer: num(attrs.Transfer), sell: num(attrs.Sell), mid: null };
    if (q.buyCash === null && q.buyTransfer === null && q.sell === null) continue;
    rates[code] = q;
  }
  if (Object.keys(rates).length === 0) throw new ExternalError('vietcombank', 'không đọc được bảng tỷ giá');
  const dt = xml.match(/<DateTime>([^<]+)<\/DateTime>/)?.[1];
  const parsed = dt ? parseUsDateTime(dt) : null;
  return { source: 'Vietcombank', updatedAt: (parsed ?? now).toISOString(), rates };
}

/** "11/29/2026 4:59:59 PM" (giờ VN) → Date. */
function parseUsDateTime(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[4]);
  if (m[7]) h = (h % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  const iso = `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}T${String(h).padStart(2, '0')}:${m[5]}:${m[6]}+07:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `{ "date": "2026-11-29", "vnd": { "usd": 0.0000393, ... } }`: số ngoại tệ cho 1 VND → đảo lại thành VND cho 1 đơn vị. */
export function parseCurrencyApi(body: unknown): FxTable {
  const b = body as { date?: string; vnd?: Record<string, number> };
  if (!b?.vnd || typeof b.vnd !== 'object') throw new ExternalError('currency-api', 'dữ liệu không đúng dạng');
  const rates: Record<string, FxQuote> = {};
  for (const [k, v] of Object.entries(b.vnd)) {
    if (!/^[a-z]{3}$/.test(k) || typeof v !== 'number' || !(v > 0)) continue;
    rates[k.toUpperCase()] = { buyCash: null, buyTransfer: null, sell: null, mid: 1 / v };
  }
  if (Object.keys(rates).length === 0) throw new ExternalError('currency-api', 'không có tỷ giá');
  const updatedAt = b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? `${b.date}T00:00:00+07:00` : new Date().toISOString();
  return { source: 'tỷ giá tham chiếu quốc tế (currency-api)', updatedAt: new Date(updatedAt).toISOString(), rates };
}

export interface FxServiceOptions {
  timeoutMs?: number;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class FxService implements FxProvider {
  private cache: { at: number; table: FxTable } | null = null;
  private inflight: Promise<FxTable> | null = null;
  private readonly timeoutMs: number;
  private readonly ttlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(opts: FxServiceOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? 2500;
    this.ttlMs = opts.ttlMs ?? 3 * 60 * 60 * 1000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async getRates(): Promise<FxTable> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.table;
    // Nhiều lượt chat cùng lúc dùng chung một lần tải.
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async load(): Promise<FxTable> {
    const errors: string[] = [];
    for (const get of [() => this.fromVcb(), () => this.fromCurrencyApi()]) {
      try {
        const table = await get();
        this.cache = { at: this.now(), table };
        return table;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    if (this.cache) return this.cache.table; // nguồn đều lỗi: dùng bản cũ, updatedAt vẫn cho biết là cũ
    throw new ExternalError('fx', errors.join('; '));
  }

  private async fromVcb(): Promise<FxTable> {
    const res = await fetchWithTimeout(VCB_URL, { headers: { accept: 'application/xml,text/xml' } }, this.timeoutMs, this.fetchImpl);
    if (!res.ok) throw new ExternalError('vietcombank', `HTTP ${res.status}`);
    return parseVcbXml(await res.text(), new Date(this.now()));
  }

  private async fromCurrencyApi(): Promise<FxTable> {
    const res = await fetchWithTimeout(CURRENCY_API_URL, { headers: { accept: 'application/json' } }, this.timeoutMs, this.fetchImpl);
    if (!res.ok) throw new ExternalError('currency-api', `HTTP ${res.status}`);
    return parseCurrencyApi(await res.json());
  }
}
