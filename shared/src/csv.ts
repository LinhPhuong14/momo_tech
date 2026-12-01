import type { CategoryKey } from './contract';

/**
 * Nhập giao dịch từ CSV (FLOW 1.4 bước 3A, spec 5.3 `POST /api/transactions/import`).
 * Web dùng để xem trước 5 dòng đầu, API dùng lại đúng hàm này để kiểm tra trước khi lưu,
 * nên hai bên luôn báo cùng một lỗi cho cùng một file.
 *
 * Định dạng: `date,amount,category,merchant,description`, ví dụ `2026-11-01,45000,Ăn uống,Grab Food,Cơm trưa`.
 * Chấp nhận thêm: dấu `;` (Excel tiếng Việt), BOM, ngày `DD/MM/YYYY`, số tiền `45.000` / `45,000đ`,
 * danh mục theo tên (có dấu hay không dấu) hoặc theo key.
 */

export const CSV_COLUMNS = ['date', 'amount', 'category', 'merchant', 'description'] as const;
export const CSV_MAX_ROWS = 500;
export const CSV_MAX_BYTES = 256 * 1024;
/** Câu báo lỗi của FLOW 1.4; web nối thêm link "Tải template CSV mẫu tại đây." */
export const CSV_FORMAT_ERROR = 'File không đúng định dạng.';

export interface CsvCategory {
  key: CategoryKey;
  label: string;
}

export interface CsvTransaction {
  /** Số dòng trong file (dòng tiêu đề là 1). */
  line: number;
  date: string; // YYYY-MM-DD
  amount: number;
  category: CategoryKey;
  merchant: string | null;
  description: string | null;
}

export interface CsvLineError {
  /** null: lỗi của cả file (rỗng, quá nhiều dòng). */
  line: number | null;
  message: string;
}

export interface CsvParseResult {
  rows: CsvTransaction[];
  errors: CsvLineError[];
}

type Column = (typeof CSV_COLUMNS)[number];

const HEADER_ALIASES: Record<string, Column> = {
  date: 'date',
  ngay: 'date',
  'ngay giao dich': 'date',
  amount: 'amount',
  'so tien': 'amount',
  category: 'category',
  'danh muc': 'category',
  merchant: 'merchant',
  'noi chi': 'merchant',
  'ten noi': 'merchant',
  description: 'description',
  'ghi chu': 'description',
};

/** "Ăn  Uống" → "an uong": so khớp danh mục và tiêu đề cột không phân biệt dấu, hoa thường. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tách CSV theo RFC 4180: ô trong ngoặc kép được chứa dấu phân cách, xuống dòng và "" (một dấu "). */
function splitRows(text: string, sep: string): { cells: string[]; line: number }[] {
  const out: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === sep) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cells.push(cell);
      out.push({ cells, line: start });
      cells = [];
      cell = '';
      line++;
      start = line;
    } else cell += ch;
  }
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    out.push({ cells, line: start });
  }
  return out.filter((r) => r.cells.some((c) => c.trim() !== ''));
}

function isRealDate(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** '2026-11-01' | '1/11/2026' | '01-11-2026' → '2026-11-01'; sai → null. */
export function parseCsvDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s))) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else return null;
  if (!isRealDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * '45000' | '45.000' | '45,000đ' | '45 000 VND' → 45000. VND không có phần lẻ nên dấu . , và khoảng trắng
 * chỉ được là phân cách nghìn (nhóm 3 chữ số); '45000.5' hay '4.50' bị từ chối thay vì đoán.
 */
export function parseCsvAmount(raw: string): number | null {
  const s = raw.trim().replace(/\s*(đ|d|vnd|vnđ)$/i, '');
  // Cách viết Việt (QC vòng 5, R5-1030): "50k", "1,5k", "2tr", "1tr2", "1.5 triệu"
  const unit = /^(\d{1,4}(?:[.,]\d{1,3})?)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|củ|cu)(\d{1,3})?$/i.exec(s);
  if (unit) {
    const base = Number(unit[1]!.replace(',', '.'));
    const u = unit[2]!.toLowerCase();
    const big = /^(tr|triệu|trieu|củ|cu)$/.test(u);
    if (!big && unit[3]) return null;
    const n = Math.round(big ? base * 1_000_000 + (unit[3] ? Number(unit[3].padEnd(3, '0')) * 1000 : 0) : base * 1000);
    return n > 0 && n <= 1_000_000_000 ? n : null;
  }
  if (!/^\d{1,10}$/.test(s) && !/^\d{1,3}([.,\s]\d{3})+$/.test(s)) return null;
  const n = Number(s.replace(/[\s.,]/g, ''));
  return n > 0 && n <= 1_000_000_000 ? n : null;
}

/**
 * Đọc CSV giao dịch. `categories`: danh mục người dùng chọn được (6 mặc định + danh mục tự tạo).
 * `range`: khoảng ngày được nhập, gồm cả hai đầu (YYYY-MM-DD).
 */
export function parseTransactionsCsv(text: string, categories: CsvCategory[], range: { from: string; to: string }): CsvParseResult {
  const errors: CsvLineError[] = [];
  const body = text.replace(/^﻿/, '');
  if (body.includes('�')) {
    return { rows: [], errors: [{ line: null, message: 'File chưa lưu dạng UTF-8 nên lỗi dấu tiếng Việt. Trong Excel chọn Lưu thành "CSV UTF-8".' }] };
  }
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const table = splitRows(body, sep);
  const header = table.shift();
  if (!header) return { rows: [], errors: [{ line: null, message: 'File trống, chưa có dòng nào.' }] };

  const index: Partial<Record<Column, number>> = {};
  header.cells.forEach((c, i) => {
    const col = HEADER_ALIASES[fold(c)];
    if (col && index[col] === undefined) index[col] = i;
  });
  const missing = (['date', 'amount', 'category'] as const).filter((c) => index[c] === undefined);
  if (missing.length > 0) {
    return { rows: [], errors: [{ line: header.line, message: `Dòng tiêu đề phải là ${CSV_COLUMNS.join(',')} (thiếu cột ${missing.join(', ')}).` }] };
  }
  if (table.length === 0) return { rows: [], errors: [{ line: null, message: 'File chỉ có dòng tiêu đề, chưa có giao dịch nào.' }] };
  if (table.length > CSV_MAX_ROWS) {
    return { rows: [], errors: [{ line: null, message: `Mỗi lần nhập tối đa ${CSV_MAX_ROWS} giao dịch, file này có ${table.length}.` }] };
  }

  const byName = new Map<string, CategoryKey>();
  for (const c of categories) {
    byName.set(fold(c.label), c.key);
    byName.set(fold(c.key), c.key);
  }

  const rows: CsvTransaction[] = [];
  for (const { cells, line } of table) {
    const get = (c: Column) => {
      const i = index[c];
      return i === undefined ? '' : (cells[i] ?? '').trim();
    };
    const fail = (message: string) => errors.push({ line, message: `Dòng ${line}: ${message}` });

    const date = parseCsvDate(get('date'));
    if (!date) {
      fail(`ngày "${get('date')}" không hợp lệ, cần dạng 2026-11-01 hoặc 01/11/2026.`);
      continue;
    }
    if (date > range.to) {
      fail(`ngày ${date} chưa tới, chỉ nhập được giao dịch đã chi.`);
      continue;
    }
    if (date < range.from) {
      fail(`ngày ${date} cũ quá, chỉ nhập được từ ${range.from}.`);
      continue;
    }
    const amount = parseCsvAmount(get('amount'));
    if (amount === null) {
      fail(`số tiền "${get('amount')}" không hợp lệ, cần số dương như 45000, 45.000 hoặc 45k.`);
      continue;
    }
    const category = byName.get(fold(get('category')));
    if (!category) {
      fail(`danh mục "${get('category')}" không có trong ngân sách.`);
      continue;
    }
    const merchant = get('merchant').slice(0, 100) || null;
    const description = get('description').slice(0, 200) || null;
    rows.push({ line, date, amount, category, merchant, description });
  }
  return { rows, errors };
}

/**
 * Ô CSV an toàn khi mở bằng Excel / Google Sheets (QC 30/11, TXN-14): ô bắt đầu bằng = + - @ hoặc tab/CR bị coi là công
 * thức, nên thêm tiền tố ' ; rồi bọc ngoặc kép nếu có dấu phẩy, ngoặc kép hay xuống dòng. Dùng cho mọi chức năng xuất CSV.
 */
export function csvSafeCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
