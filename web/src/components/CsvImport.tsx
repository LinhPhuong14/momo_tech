import { useMemo, useState } from 'react';
import {
  CSV_COLUMNS,
  CSV_FORMAT_ERROR,
  CSV_MAX_BYTES,
  CSV_MAX_ROWS,
  formatVND,
  parseTransactionsCsv,
  type BudgetItemView,
  type CsvParseResult,
  type ImportTransactionsResponse,
} from '@app/shared';
import { api, ApiRequestError } from '../api';
import { MONTHS_BACK, shiftMonth } from '../app/month';
import { todayVN } from '../demo/time';
import { Icon } from './Icon';

/**
 * Onboarding bước 3A (FLOW 1.4): chọn file CSV → xem trước 5 dòng đầu → nhập.
 * Bản xem trước và API dùng chung `parseTransactionsCsv`, nên lỗi báo ở đây cũng là lỗi server sẽ báo.
 * File quá CSV_MAX_ROWS dòng được chia lô ngay trên máy (QC 20 kịch bản, S9): mỗi lô gửi riêng, cùng một lựa chọn về
 * dòng trùng. Các dòng giống hệt nhau luôn nằm chung một lô, để "bỏ qua dòng trùng" không bỏ nhầm dòng lặp thật trong file.
 */
export function CsvImport({
  month,
  categories,
  onImported,
  onCancel,
  cancelLabel = 'Chọn cách khác',
}: {
  month: string;
  categories: BudgetItemView[];
  onImported: (r: ImportTransactionsResponse) => void;
  onCancel: () => void;
  /** Onboarding: quay lại chọn cách khác; Cài đặt: "Huỷ". */
  cancelLabel?: string;
}) {
  const today = todayVN();
  const [file, setFile] = useState<{ name: string; parsed: CsvParseResult; chunks: string[] } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Đang gửi lô thứ mấy (1..n). */
  const [batch, setBatch] = useState(0);
  /** Máy chủ báo có dòng trùng khoản đã ghi: hỏi bỏ qua hay vẫn nhập, rồi gửi tiếp từ lô đang dở. */
  const [dupAsk, setDupAsk] = useState<{ message: string; count: number; from: number; done: Partial<ImportTransactionsResponse> } | null>(null);
  const template = useMemo(() => templateCsv(month, today), [month, today]);
  const labelOf = (key: string) => categories.find((c) => c.key === key)?.label ?? key;

  async function pick(f: File | undefined) {
    setFile(null);
    setFileError(null);
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) return setFileError(`File lớn quá, tối đa ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    const text = await f.text();
    const prepared = prepare(text, categories, { from: `${shiftMonth(month, -MONTHS_BACK)}-01`, to: today });
    if ('error' in prepared) return setFileError(prepared.error);
    setFile({ name: f.name, parsed: prepared.parsed, chunks: prepared.chunks });
  }

  async function submit(from = 0, duplicates?: 'skip' | 'keep', done: Partial<ImportTransactionsResponse> = {}) {
    if (!file) return;
    setBusy(true);
    setFileError(null);
    setDupAsk(null);
    const sum = { added: done.added ?? 0, skipped: done.skipped ?? 0, months: [...(done.months ?? [])] };
    let i = from;
    try {
      for (; i < file.chunks.length; i++) {
        setBatch(i + 1);
        const r = await api.importTransactions(file.chunks[i]!, duplicates);
        sum.added += r.added;
        sum.skipped += r.skipped ?? 0;
        sum.months = [...new Set([...sum.months, ...r.months])].sort();
      }
      onImported(sum);
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'import_duplicates' && !duplicates) {
        // Nhiều lô: số trùng máy chủ báo chỉ là của lô đang gửi, nên không nêu số để khỏi hiểu nhầm là cả file.
        const n = Number(e.fields.duplicates ?? 0);
        const message =
          file.chunks.length > 1
            ? `Lô ${i + 1}/${file.chunks.length} có ${n.toLocaleString('vi-VN')} dòng trùng với khoản đã ghi, có thể file này đã được nhập trước đó. Bỏ qua các dòng đã có cho cả file, hay vẫn nhập tất cả?`
            : e.message;
        setDupAsk({ message, count: file.chunks.length > 1 ? 0 : n, from: i, done: sum });
      } else {
        const part = i > 0 ? ` Đã nhập xong ${i}/${file.chunks.length} lô (${sum.added} giao dịch); chọn lại file sẽ được hỏi về các dòng đã có.` : '';
        setFileError(`${(e as Error).message}${part}`);
      }
      setBusy(false);
    }
  }

  const errors = fileError ? [fileError] : (file?.parsed.errors.map((e) => e.message) ?? []);
  const rows = file && errors.length === 0 ? file.parsed.rows : [];
  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div>
      <h2 className="text-[20px] font-bold tracking-[-0.02em]">Nhập từ file CSV</h2>
      <p className="mt-1 text-[14px] leading-snug text-body">Mỗi dòng là một khoản chi, cột theo đúng thứ tự dưới đây. Danh mục ghi bằng tên, ví dụ “Ăn uống”.</p>
      <pre className="no-scrollbar mt-3 overflow-x-auto rounded-well bg-well px-3 py-2.5 text-[12.5px] leading-relaxed text-heading">
        {CSV_COLUMNS.join(',')}
        {'\n'}
        {template.example}
      </pre>
      <a
        href={template.href}
        download="mau-giao-dich.csv"
        className="mt-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-2 text-[14px] font-semibold text-primary hover:bg-blush"
      >
        <Icon name="download" size={16} /> Tải template CSV mẫu
      </a>

      <label className="mt-3 flex min-h-[52px] cursor-pointer items-center gap-3 rounded-well border border-dashed border-primary/40 bg-white px-4 py-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent hover:bg-blush/40">
        <Icon name="upload" size={20} className="text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold text-heading">{file ? file.name : 'Chọn file CSV'}</span>
          <span className="block text-[12.5px] text-body">{file ? 'Bấm để chọn file khác' : `Tối đa ${MAX_FILE_ROWS.toLocaleString('vi-VN')} dòng, lưu dạng CSV UTF-8`}</span>
        </span>
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = ''; // chọn lại đúng file đó vẫn đọc lại
          }}
        />
      </label>

      {errors.length > 0 && (
        <div role="alert" className="mt-3 rounded-well bg-danger/10 p-3 text-[14px] leading-snug text-heading">
          <p className="font-bold">
            {CSV_FORMAT_ERROR}{' '}
            <a href={template.href} download="mau-giao-dich.csv" className="text-primary underline">
              Tải template CSV mẫu tại đây.
            </a>
          </p>
          <ul className="mt-1.5 space-y-0.5 text-[13px] text-body">
            {errors.slice(0, 5).map((m) => (
              <li key={m}>{m}</li>
            ))}
            {errors.length > 5 && <li>và {errors.length - 5} lỗi khác.</li>}
          </ul>
        </div>
      )}

      {rows.length > 0 && (
        <section className="mt-4 rounded-panel bg-white p-4 shadow-panel" aria-label="Xem trước giao dịch">
          <p className="text-[15px] font-bold">Xem trước {Math.min(5, rows.length)} dòng đầu</p>
          <p className="num mt-0.5 text-[13px] text-body">
            Tổng {rows.length.toLocaleString('vi-VN')} giao dịch · {formatVND(total)}
          </p>
          <table className="num mt-3 w-full text-left text-[13px]">
            <thead className="text-body">
              <tr>
                <th className="pb-1.5 font-semibold">Ngày</th>
                <th className="pb-1.5 font-semibold">Danh mục</th>
                <th className="pb-1.5 font-semibold">Nơi chi</th>
                <th className="pb-1.5 text-right font-semibold">Số tiền</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.slice(0, 5).map((r) => (
                <tr key={r.line}>
                  <td className="py-1.5 pr-2">{`${r.date.slice(8, 10)}/${r.date.slice(5, 7)}`}</td>
                  <td className="py-1.5 pr-2 font-semibold text-heading">{labelOf(r.category)}</td>
                  <td className="max-w-[7rem] truncate py-1.5 pr-2 text-body">{r.merchant ?? 'Không có'}</td>
                  <td className="py-1.5 text-right font-semibold text-heading">{formatVND(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {file && file.chunks.length > 1 && (
            <p className="num mt-3 rounded-well bg-well px-3 py-2 text-[13px] leading-snug text-body">
              File có {rows.length.toLocaleString('vi-VN')} dòng, Ví sẽ nhập thành {file.chunks.length} lô, mỗi lô tối đa {CSV_MAX_ROWS} dòng.
            </p>
          )}
          {dupAsk ? (
            <div role="alertdialog" aria-labelledby="dup-h" className="mt-4 rounded-well border border-gold/40 bg-goldsoft p-3">
              <p id="dup-h" className="text-[14px] font-semibold leading-snug text-heading">
                {dupAsk.message}
              </p>
              <div className="mt-2.5 flex flex-col gap-2">
                <button
                  onClick={() => void submit(dupAsk.from, 'skip', dupAsk.done)}
                  className="press min-h-[46px] rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent"
                >
                  Bỏ qua {dupAsk.count > 0 ? `${dupAsk.count} ` : ''}dòng đã có
                </button>
                <button
                  onClick={() => void submit(dupAsk.from, 'keep', dupAsk.done)}
                  className="press min-h-[44px] rounded-well border border-line bg-white text-[14.5px] font-bold text-heading hover:border-primary/40 hover:text-primary"
                >
                  Vẫn nhập tất cả
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => void submit()}
              disabled={busy}
              className="press mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
            >
              {busy ? (file && file.chunks.length > 1 ? `Đang nhập lô ${batch}/${file.chunks.length}…` : 'Đang nhập…') : `Nhập ${rows.length.toLocaleString('vi-VN')} giao dịch`}
            </button>
          )}
        </section>
      )}

      <button
        onClick={onCancel}
        disabled={busy}
        className="mt-3 min-h-[44px] w-full rounded-well border border-line bg-white text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-60"
      >
        {cancelLabel}
      </button>
    </div>
  );
}

/** Template 3 dòng trong tháng này (không quá hôm nay) để tải về là nhập được ngay. BOM giúp Excel đọc đúng dấu. */
function templateCsv(month: string, today: string) {
  const day = (n: number) => {
    const d = `${month}-${String(n).padStart(2, '0')}`;
    return d > today ? today : d;
  };
  const lines = [`${day(1)},45000,Ăn uống,Grab Food,Cơm trưa`, `${day(2)},30000,Di chuyển,Grab,Đi làm`, `${day(3)},250000,Mua sắm,Shopee,Áo thun`];
  const csv = `﻿${[CSV_COLUMNS.join(','), ...lines].join('\r\n')}\r\n`;
  return { example: lines[0]!, href: `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}` };
}

/** Cả file (chia lô trên máy): tối đa 10 lô. Mỗi lô vẫn dưới giới hạn của API (CSV_MAX_ROWS dòng, CSV_MAX_BYTES). */
const MAX_FILE_ROWS = CSV_MAX_ROWS * 10;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Tách CSV thành dòng tiêu đề và từng bản ghi (bản ghi có ô trong ngoặc kép chứa xuống dòng vẫn là một). */
function records(text: string): { header: string; items: { text: string; line: number }[] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: { text: string; line: number }[] = [];
  let cur: string[] = [];
  let start = 0;
  let quotes = 0;
  lines.forEach((l, i) => {
    if (cur.length === 0) start = i + 1;
    cur.push(l);
    quotes += (l.match(/"/g) ?? []).length;
    if (quotes % 2 === 0) {
      out.push({ text: cur.join('\n'), line: start });
      cur = [];
      quotes = 0;
    }
  });
  if (cur.length > 0) out.push({ text: cur.join('\n'), line: start });
  const [header, ...items] = out;
  return { header: header?.text ?? '', items: items.filter((r) => r.text.trim() !== '') };
}

/**
 * Đọc thử cả file theo từng lô (giữ đúng số dòng trong lỗi), rồi xếp các bản ghi theo nội dung để dòng giống hệt nhau
 * nằm cạnh nhau và không bị cắt sang hai lô.
 */
function prepare(text: string, categories: BudgetItemView[], range: { from: string; to: string }): { parsed: CsvParseResult; chunks: string[] } | { error: string } {
  const { header, items } = records(text);
  if (items.length <= CSV_MAX_ROWS) {
    if (new Blob([text]).size > CSV_MAX_BYTES) return { error: `File lớn quá, tối đa ${CSV_MAX_BYTES / 1024} KB cho ${CSV_MAX_ROWS} dòng.` };
    return { parsed: parseTransactionsCsv(text, categories, range), chunks: [text] };
  }
  if (items.length > MAX_FILE_ROWS) return { error: `File có ${items.length.toLocaleString('vi-VN')} dòng, mỗi lần nhập tối đa ${MAX_FILE_ROWS.toLocaleString('vi-VN')} dòng. Tách file theo năm rồi nhập từng phần nhé.` };
  const parsed: CsvParseResult = { rows: [], errors: [] };
  for (let i = 0; i < items.length; i += CSV_MAX_ROWS) {
    const part = items.slice(i, i + CSV_MAX_ROWS);
    // Dòng trống đệm trước để lỗi báo đúng số dòng của file gốc (bộ đọc bỏ qua dòng trống).
    const padded = `${header}\n${'\n'.repeat(Math.max(0, part[0]!.line - 2))}${part.map((r) => r.text).join('\n')}`;
    const r = parseTransactionsCsv(padded, categories, range);
    parsed.rows.push(...r.rows);
    parsed.errors.push(...r.errors);
  }
  if (parsed.errors.length > 0) return { parsed, chunks: [] };
  const keyOf = new Map(parsed.rows.map((r) => [r.line, `${r.date}|${r.amount}|${r.category}|${(r.description ?? '').trim().toLowerCase()}`]));
  const sorted = [...items].sort((a, b) => (keyOf.get(a.line) ?? '').localeCompare(keyOf.get(b.line) ?? ''));
  const chunks: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let end = Math.min(i + CSV_MAX_ROWS, sorted.length);
    // Không cắt giữa một nhóm dòng giống hệt nhau (trừ khi cả nhóm dài hơn một lô).
    if (end < sorted.length) {
      const k = keyOf.get(sorted[end]!.line);
      let cut = end;
      while (cut > i && keyOf.get(sorted[cut - 1]!.line) === k) cut--;
      if (cut > i) end = cut;
    }
    chunks.push(`${header}\n${sorted
      .slice(i, end)
      .map((r) => r.text)
      .join('\n')}`);
    i = end;
  }
  return { parsed, chunks };
}
