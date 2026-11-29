import { useMemo, useState } from 'react';
import {
  CSV_COLUMNS,
  CSV_FORMAT_ERROR,
  CSV_MAX_BYTES,
  formatVND,
  parseTransactionsCsv,
  type BudgetItemView,
  type CsvParseResult,
  type ImportTransactionsResponse,
} from '@app/shared';
import { api } from '../api';
import { MONTHS_BACK, shiftMonth } from '../app/month';
import { todayVN } from '../demo/time';
import { Icon } from './Icon';

/**
 * Onboarding bước 3A (FLOW 1.4): chọn file CSV → xem trước 5 dòng đầu → nhập.
 * Bản xem trước và API dùng chung `parseTransactionsCsv`, nên lỗi báo ở đây cũng là lỗi server sẽ báo.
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
  const [file, setFile] = useState<{ name: string; text: string; parsed: CsvParseResult } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const template = useMemo(() => templateCsv(month, today), [month, today]);
  const labelOf = (key: string) => categories.find((c) => c.key === key)?.label ?? key;

  async function pick(f: File | undefined) {
    setFile(null);
    setFileError(null);
    if (!f) return;
    if (f.size > CSV_MAX_BYTES) return setFileError(`File lớn quá, tối đa ${CSV_MAX_BYTES / 1024} KB.`);
    const text = await f.text();
    const parsed = parseTransactionsCsv(text, categories, { from: `${shiftMonth(month, -MONTHS_BACK)}-01`, to: today });
    setFile({ name: f.name, text, parsed });
  }

  async function submit() {
    if (!file) return;
    setBusy(true);
    setFileError(null);
    try {
      onImported(await api.importTransactions(file.text));
    } catch (e) {
      setFileError((e as Error).message);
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
          <span className="block text-[12.5px] text-body">{file ? 'Bấm để chọn file khác' : `Tối đa ${CSV_MAX_BYTES / 1024} KB, lưu dạng CSV UTF-8`}</span>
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
        <section className="mt-4 rounded-panel border border-line bg-white p-4 shadow-panel" aria-label="Xem trước giao dịch">
          <p className="text-[15px] font-bold">Xem trước {Math.min(5, rows.length)} dòng đầu</p>
          <p className="num mt-0.5 text-[13px] text-body">
            Tổng {rows.length} giao dịch · {formatVND(total)}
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
          <button
            onClick={() => void submit()}
            disabled={busy}
            className="press mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
          >
            {busy ? 'Đang nhập…' : `Nhập ${rows.length} giao dịch`}
          </button>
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
