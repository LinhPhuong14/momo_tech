import { detectInjection, neutralize } from '../agent/policy';
import { ExternalError, fetchWithTimeout } from './http';

/**
 * Tìm kiếm web cho agent (tool web_search), chỉ trong danh sách nguồn cho phép.
 *
 * Kết quả web là nội dung KHÔNG tin cậy (có thể chứa prompt injection gián tiếp), nên:
 * - chỉ giữ kết quả có hostname thuộc allowlist, kèm tên nguồn hiển thị (không đưa URL cho model);
 * - bỏ thẻ HTML, URL, token điều khiển; cắt mỗi trích đoạn ≤ 280 ký tự, tối đa 4 kết quả;
 * - loại hẳn kết quả có dấu hiệu chỉ dẫn (detectInjection);
 * - truy vấn gửi ra ngoài bỏ email/số điện thoại, ≤ 120 ký tự; cache 30 phút theo truy vấn.
 */

export interface SearchHit {
  /** Tên nguồn hiển thị, ví dụ "VnExpress". */
  source: string;
  title: string;
  snippet: string;
  /** YYYY-MM-DD nếu nhà cung cấp có ngày đăng. */
  published: string | null;
}

export interface WebSearch {
  search(query: string): Promise<SearchHit[]>;
}

export type SearchProvider = 'tavily' | 'brave';

/** Nguồn mặc định: báo chính thống và cơ quan nhà nước có số liệu giá cả, tỷ giá, CPI, giá xăng. */
export const DEFAULT_SEARCH_DOMAINS: Record<string, string> = {
  'vnexpress.net': 'VnExpress',
  'tuoitre.vn': 'Tuổi Trẻ',
  'thanhnien.vn': 'Thanh Niên',
  'vneconomy.vn': 'VnEconomy',
  'cafef.vn': 'CafeF',
  'baochinhphu.vn': 'Báo Chính phủ',
  'sbv.gov.vn': 'Ngân hàng Nhà nước',
  'gso.gov.vn': 'Tổng cục Thống kê',
  'petrolimex.com.vn': 'Petrolimex',
  'vietcombank.com.vn': 'Vietcombank',
};

/** "a.vn=Tên A,b.com=Tên B" → map; rỗng → mặc định. */
export function parseDomains(spec: string | undefined): Record<string, string> {
  if (!spec?.trim()) return DEFAULT_SEARCH_DOMAINS;
  const out: Record<string, string> = {};
  for (const part of spec.split(',')) {
    const [d, name] = part.split('=').map((x) => x?.trim());
    if (d && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d)) out[d.toLowerCase()] = name || d;
  }
  return Object.keys(out).length ? out : DEFAULT_SEARCH_DOMAINS;
}

export function sourceOf(url: string, domains: Record<string, string>): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [d, name] of Object.entries(domains)) if (host === d || host.endsWith(`.${d}`)) return name;
  return null;
}

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/** Bỏ HTML, URL, token điều khiển; một dòng; cắt độ dài. */
export function cleanText(s: string, max: number): string {
  const t = neutralize(decode(s.replace(/<[^>]*>/g, ' ')))
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Truy vấn gửi ra ngoài: bỏ email, số điện thoại, token điều khiển; ≤ 120 ký tự. */
export function cleanQuery(q: string): string {
  return neutralize(q)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '')
    .replace(/\+?\d[\d\s.-]{8,}\d/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

interface RawHit {
  url: string;
  title: string;
  content: string;
  published?: string | null;
}

export interface WebSearchOptions {
  provider: SearchProvider;
  apiKey: string;
  domains?: Record<string, string>;
  timeoutMs?: number;
  maxResults?: number;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class WebSearchService implements WebSearch {
  readonly domains: Record<string, string>;
  private readonly cache = new Map<string, { at: number; hits: SearchHit[] }>();
  private readonly o: Required<Omit<WebSearchOptions, 'domains'>>;

  constructor(opts: WebSearchOptions) {
    this.domains = opts.domains ?? DEFAULT_SEARCH_DOMAINS;
    this.o = {
      provider: opts.provider,
      apiKey: opts.apiKey,
      timeoutMs: opts.timeoutMs ?? 2500,
      maxResults: opts.maxResults ?? 4,
      ttlMs: opts.ttlMs ?? 30 * 60 * 1000,
      fetchImpl: opts.fetchImpl ?? fetch,
      now: opts.now ?? Date.now,
    };
  }

  async search(query: string): Promise<SearchHit[]> {
    const q = cleanQuery(query);
    if (q.length < 2) throw new ExternalError('search', 'truy vấn rỗng');
    const key = q.toLowerCase();
    const hit = this.cache.get(key);
    if (hit && this.o.now() - hit.at < this.o.ttlMs) return hit.hits;

    const raw = this.o.provider === 'tavily' ? await this.tavily(q) : await this.brave(q);
    const hits: SearchHit[] = [];
    for (const r of raw) {
      const source = sourceOf(r.url, this.domains);
      if (!source) continue;
      const title = cleanText(r.title, 140);
      const snippet = cleanText(r.content, 280);
      if (!snippet || detectInjection(`${title} ${snippet}`)) continue;
      const published = r.published && /^\d{4}-\d{2}-\d{2}/.test(r.published) ? r.published.slice(0, 10) : null;
      hits.push({ source, title, snippet, published });
      if (hits.length >= this.o.maxResults) break;
    }
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(key, { at: this.o.now(), hits });
    return hits;
  }

  private async tavily(q: string): Promise<RawHit[]> {
    const res = await fetchWithTimeout(
      'https://api.tavily.com/search',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
        body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 8, include_domains: Object.keys(this.domains) }),
      },
      this.o.timeoutMs,
      this.o.fetchImpl,
    );
    if (!res.ok) throw new ExternalError('tavily', `HTTP ${res.status}`);
    const body = (await res.json()) as { results?: { url?: string; title?: string; content?: string; published_date?: string }[] };
    return (body.results ?? []).map((r) => ({ url: r.url ?? '', title: r.title ?? '', content: r.content ?? '', published: r.published_date ?? null }));
  }

  private async brave(q: string): Promise<RawHit[]> {
    const sites = Object.keys(this.domains)
      .map((d) => `site:${d}`)
      .join(' OR ');
    const url = `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: `${q} (${sites})`, count: '10', country: 'vn', search_lang: 'vi' })}`;
    const res = await fetchWithTimeout(url, { headers: { accept: 'application/json', 'x-subscription-token': this.o.apiKey } }, this.o.timeoutMs, this.o.fetchImpl);
    if (!res.ok) throw new ExternalError('brave', `HTTP ${res.status}`);
    const body = (await res.json()) as { web?: { results?: { url?: string; title?: string; description?: string; page_age?: string }[] } };
    return (body.web?.results ?? []).map((r) => ({ url: r.url ?? '', title: r.title ?? '', content: r.description ?? '', published: r.page_age ?? null }));
  }
}
