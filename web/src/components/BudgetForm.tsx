import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  CUSTOM_CATEGORY_ICONS,
  formatVND,
  isDefaultCategory,
  isFixedCost,
  type BudgetItemView,
  type BudgetUpsertItem,
  type CategoryKey,
  type CustomCategoryIcon,
  type Priority,
} from '@app/shared';
import { Icon } from './Icon';

interface Row {
  key: CategoryKey;
  label: string;
  icon: string;
  priority: Priority;
  /** Chuỗi người dùng gõ; chỉ đổi sang số lúc lưu. */
  raw: string;
  /** Danh mục vừa thêm trong lần sửa này (chưa lưu) thì bỏ được. */
  isNew: boolean;
}

const MAX_LIMIT = 10_000_000_000;
const INVALID = 'Vui lòng nhập số tiền hợp lệ.';

/**
 * '' → null (không đặt ngân sách, US-02 rule 5); số nguyên dương → number; còn lại → 'invalid'.
 * Nhận 2000000, 2.000.000, 2,000,000, 2 000 000, có thể kèm "đ". "-500000", "abc", "0" là không hợp lệ.
 */
export function parseAmount(raw: string): number | null | 'invalid' {
  const t = raw.trim().replace(/\s*đ$/i, '');
  if (t === '') return null;
  if (!/^\d+$/.test(t) && !/^\d{1,3}(?:[.,\s]\d{3})+$/.test(t)) return 'invalid';
  const n = Number(t.replace(/[.,\s]/g, ''));
  return n > 0 && n <= MAX_LIMIT ? n : 'invalid';
}

const show = (n: number | null) => (n === null ? '' : n.toLocaleString('vi-VN'));

/** Khoảng hạn mức hợp lệ, khớp API (QC vòng 4 và 5). */
export const LIMIT_MIN = 10_000;
export const LIMIT_MAX = 1_000_000_000;

/** Chữ số Ả Rập/Ba Tư → 0-9, bỏ mọi ký tự không phải chữ số (QC vòng 5, R5-1034..1038). */
export function digitsOf(raw: string): string {
  return raw.replace(/[٠-٩۰-۹]/g, (c) => String((c.charCodeAt(0) & 0xf) % 10)).replace(/\D/g, '');
}

/** Câu lỗi dưới ô số tiền; null là hợp lệ (để trống = không theo dõi danh mục này). */
export function amountError(raw: string): string | null {
  const p = parseAmount(raw);
  if (p === null) return null;
  if (p === 'invalid') {
    const d = digitsOf(raw);
    return d.length > 10 || Number(d) > LIMIT_MAX ? `Tối đa ${formatVND(LIMIT_MAX)} mỗi danh mục.` : INVALID;
  }
  if (p < LIMIT_MIN) return `Tối thiểu ${formatVND(LIMIT_MIN)}. Để trống nếu không theo dõi mục này.`;
  if (p > LIMIT_MAX) return `Tối đa ${formatVND(LIMIT_MAX)} mỗi danh mục.`;
  return null;
}

/** 'Thú cưng' → 'custom_thu-cung' (khớp regex key của API), thêm -2, -3 nếu trùng. */
function customKey(label: string, taken: Set<string>): CategoryKey {
  const slug =
    label
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'muc';
  let key = `custom_${slug}`;
  for (let i = 2; taken.has(key); i++) key = `custom_${slug}-${i}`;
  return key as CategoryKey;
}

interface Props {
  items: BudgetItemView[];
  submitLabel: string;
  busy: boolean;
  onSubmit: (items: BudgetUpsertItem[]) => void;
  onCancel?: () => void;
  /** Nội dung phía trên danh sách (tiêu đề bước, ghi chú chép từ tháng trước). */
  intro?: ReactNode;
  /** Có thì lưu nháp số đang nhập vào sessionStorage dưới khoá này, tải lại trang vẫn còn (QC vòng 5, R5-1067). */
  draftKey?: string;
}

function readDraft(key: string | undefined): Record<string, { raw: string; priority: Priority }> | null {
  if (!key) return null;
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as Record<string, { raw: string; priority: Priority }> | null;
  } catch {
    return null;
  }
}

/** Form ngân sách theo danh mục (US-02): dùng ở onboarding bước 2 và /budget/setup. Tự cuộn, nút lưu dính đáy. */
export function BudgetForm({ items, submitLabel, busy, onSubmit, onCancel, intro, draftKey }: Props) {
  const [rows, setRows] = useState<Row[]>(() => {
    const draft = readDraft(draftKey);
    return items.map((i) => {
      const d = draft?.[i.key];
      return { key: i.key, label: i.label, icon: i.icon, priority: d?.priority ?? i.priority, raw: d ? d.raw : show(i.limit), isNew: false };
    });
  });
  useEffect(() => {
    if (!draftKey) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(rows.filter((r) => !r.isNew).map((r) => [r.key, { raw: r.raw, priority: r.priority }]))));
    } catch {
      /* hết chỗ lưu hay chế độ riêng tư: bỏ qua nháp */
    }
  }, [draftKey, rows]);
  const [adding, setAdding] = useState(false);

  const parsed = rows.map((r) => parseAmount(r.raw));
  const errors = rows.map((r) => amountError(r.raw));
  const invalid = errors.some((e) => e !== null);
  const [hint, setHint] = useState<{ i: number; text: string } | null>(null);
  const total = parsed.reduce<number>((s, p) => s + (typeof p === 'number' ? p : 0), 0);
  const empty = total === 0;

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || invalid || empty) return;
    onSubmit(
      rows.map((r, i) => {
        const custom = !isDefaultCategory(r.key);
        return {
          key: r.key,
          label: custom ? r.label : undefined,
          icon: custom ? r.icon : undefined,
          limit: parsed[i] as number | null,
          priority: r.priority,
        };
      }),
    );
  }

  return (
    <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4">
        {intro}
        <p className="flex items-start gap-2 rounded-well bg-well px-3 py-2.5 text-[13px] leading-snug text-body">
          <Icon name="settings" size={16} className="mt-0.5 text-primary" />
          Điền số tiền định chi cho từng mục. Mục nào không cần theo dõi thì cứ để trống.
        </p>

        <ul className="mt-3 divide-y divide-line rounded-panel bg-white px-4 shadow-panel">
          {rows.map((r, i) => {
            const err = errors[i];
            const bad = err !== null;
            const id = `amt-${r.key}`;
            return (
              <li key={r.key} className="py-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-well bg-blush text-primary">
                    <Icon name={r.icon} size={20} />
                  </span>
                  <label htmlFor={id} className="min-w-0 flex-1 text-[15px] font-semibold leading-tight text-heading">
                    {r.label}
                  </label>
                  <div
                    className={`flex w-[46%] max-w-[190px] shrink-0 items-baseline gap-1 rounded-well border bg-canvas px-3 transition-colors ${
                      bad ? 'border-danger' : 'border-line focus-within:border-primary'
                    }`}
                  >
                    <input
                      id={id}
                      inputMode="numeric"
                      autoComplete="off"
                      value={r.raw}
                      placeholder="0"
                      onChange={(e) => {
                        // Chỉ giữ chữ số và tự thêm dấu chấm ngăn cách khi gõ (QC vòng 5, R5-1060)
                        const el = e.target;
                        const typed = el.value;
                        const digits = digitsOf(typed).replace(/^0+(?=\d)/, '').slice(0, 11);
                        const caretDigits = digitsOf(typed.slice(0, el.selectionStart ?? typed.length)).length;
                        const next = digits === '' ? '' : Number(digits).toLocaleString('vi-VN');
                        setHint(/[^\d.,\s٠-٩۰-۹đ]/i.test(typed) ? { i, text: 'Chỉ nhập chữ số, ví dụ 2000000.' } : null);
                        update(i, { raw: next });
                        requestAnimationFrame(() => {
                          let pos = 0;
                          for (let seen = 0; pos < next.length && seen < caretDigits; pos++) if (/\d/.test(next[pos]!)) seen++;
                          if (document.activeElement === el) el.setSelectionRange(pos, pos);
                        });
                      }}
                      onBlur={() => setHint(null)}
                      aria-invalid={bad || undefined}
                      aria-describedby={bad ? `${id}-err` : undefined}
                      className="num min-h-[44px] w-full min-w-0 flex-1 bg-transparent text-right text-[17px] font-bold text-heading outline-none placeholder:text-body/50"
                    />
                    <span className="text-[15px] font-bold text-body">đ</span>
                  </div>
                  {r.isNew && (
                    <button
                      type="button"
                      onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                      aria-label={`Bỏ danh mục ${r.label}`}
                      className="grid h-9 w-9 place-items-center rounded-full text-body hover:bg-well"
                    >
                      <Icon name="x" size={18} />
                    </button>
                  )}
                </div>
                {bad && (
                  <p id={`${id}-err`} role="alert" className="mt-1 text-[13px] font-semibold text-danger">
                    {err}
                  </p>
                )}
                {!bad && hint?.i === i && (
                  <p className="mt-1 text-[13px] text-body" role="status">
                    {hint.text}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        {adding ? (
          <AddCategory
            labels={rows.map((r) => r.label)}
            onCancel={() => setAdding(false)}
            onAdd={(label, icon) => {
              const key = customKey(label, new Set(rows.map((r) => r.key)));
              setRows((rs) => [...rs, { key, label, icon, priority: 2, raw: '', isNew: true }]);
              setAdding(false);
              requestAnimationFrame(() => document.getElementById(`amt-${key}`)?.focus());
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well border border-dashed border-primary/40 bg-white text-[15px] font-bold text-primary hover:bg-blush"
          >
            <Icon name="plus" size={18} /> Thêm danh mục
          </button>
        )}

        <PrioritySection rows={rows} onChange={(i, priority) => update(i, { priority })} />
      </div>

      <div className="border-t border-line bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[13px] font-semibold text-body">Tổng ngân sách tháng này:</p>
          <p className="num text-[20px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(total)}</p>
        </div>
        {/* Nói rõ vì sao nút lưu đang khoá */}
        {invalid ? (
          <p className="text-[12.5px] font-semibold text-dangerink">Sửa số tiền được đánh dấu đỏ để tiếp tục.</p>
        ) : (
          empty && <p className="text-[12.5px] text-body">Nhập số tiền cho ít nhất 1 mục thì mới bấm tiếp được.</p>
        )}
        <div className="mt-3 flex gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[48px] rounded-well border border-line bg-white px-5 text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary"
            >
              Hủy
            </button>
          )}
          <button
            disabled={busy || invalid || empty}
            className="press inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta transition-colors hover:bg-accent disabled:opacity-50 disabled:shadow-none"
          >
            {busy ? 'Đang lưu…' : submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Thêm danh mục tự tạo: tên + icon từ preset (US-02 rule 2). */
function AddCategory({ labels, onAdd, onCancel }: { labels: string[]; onAdd: (label: string, icon: CustomCategoryIcon) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<CustomCategoryIcon>('tag');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const label = name.trim();
    if (!label) return setError('Vui lòng nhập tên danh mục');
    if (label.length > 40) return setError('Tên danh mục tối đa 40 ký tự');
    if (labels.some((l) => l.toLocaleLowerCase('vi') === label.toLocaleLowerCase('vi'))) return setError('Đã có danh mục này');
    onAdd(label, icon);
  };

  return (
    <div className="sheet-in mt-3 rounded-panel bg-white p-4 shadow-panel">
      <label htmlFor="new-cat" className="text-[13px] font-semibold text-body">
        Tên danh mục
      </label>
      <input
        id="new-cat"
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault(); // không gửi cả form ngân sách
            add();
          }
        }}
        placeholder="Ví dụ: Thú cưng"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'new-cat-err' : undefined}
        className={`mt-1 block min-h-[44px] w-full rounded-well border bg-canvas px-3 text-base text-heading outline-none focus:border-primary ${error ? 'border-danger' : 'border-line'}`}
      />
      {error && (
        <p id="new-cat-err" className="mt-1 text-[13px] font-semibold text-danger">
          {error}
        </p>
      )}
      <fieldset className="mt-3">
        <legend className="text-[13px] font-semibold text-body">Biểu tượng</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {CUSTOM_CATEGORY_ICONS.map((ic) => (
            <label
              key={ic}
              className={`grid h-11 w-11 cursor-pointer place-items-center rounded-well border has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                icon === ic ? 'border-primary bg-blush text-primary' : 'border-line text-heading hover:border-primary/40'
              }`}
            >
              <input type="radio" name="new-cat-icon" value={ic} checked={icon === ic} onChange={() => setIcon(ic)} className="sr-only" aria-label={ic} />
              <Icon name={ic} size={20} />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-[44px] rounded-well px-4 text-[15px] font-bold text-body hover:bg-well">
          Hủy
        </button>
        <button type="button" onClick={add} className="press min-h-[44px] flex-1 rounded-well bg-primary text-[15px] font-bold text-white hover:bg-accent">
          Thêm
        </button>
      </div>
    </div>
  );
}

/**
 * Mục dự phòng: khi một mục chi quá, Ví gợi ý trích hạn mức từ các mục được đánh dấu dự phòng trước (ưu tiên 1), rồi
 * mới tới mục khác (ưu tiên 2). Một công tắc có/không dễ hiểu hơn ba mức ưu tiên (Linh duyệt 01/12); dữ liệu và API
 * giữ nguyên. Hóa đơn là chi cố định, không bao giờ bị trích nên không hiện. Mặc định đóng, dòng tóm tắt nói đang chọn gì.
 */
function PrioritySection({ rows, onChange }: { rows: Row[]; onChange: (i: number, p: Priority) => void }) {
  const list = rows.map((r, i) => ({ r, i })).filter(({ r }) => !isFixedCost(r.key));
  const reserves = list.filter(({ r }) => r.priority === 1).map(({ r }) => r.label);
  return (
    <details className="group mt-4 rounded-panel bg-white shadow-panel">
      <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blush text-primary">
          <Icon name="transfer" size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-semibold text-heading">Mục dự phòng</span>
          <span className="block truncate text-[12.5px] text-body">
            {reserves.length ? `Đang chọn: ${reserves.join(', ')}` : 'Không bắt buộc. Chọn mục có thể trích ra khi mục khác chi quá.'}
          </span>
        </span>
        <Icon name="chevron-down" size={18} className="shrink-0 text-body transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className="border-t border-line px-4 pb-2 pt-3">
        <p className="text-[13px] leading-snug text-body">
          Khi một mục chi quá, Ví gợi ý trích tiền từ mục dự phòng trước để bù. Chưa chọn mục nào thì Ví lấy từ mục còn dư nhiều nhất.
        </p>
        <ul className="mt-2 divide-y divide-line">
          {list.map(({ r, i }) => (
            <li key={r.key}>
              <label className="flex min-h-[52px] cursor-pointer items-center gap-3 py-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-well bg-blush text-primary">
                  <Icon name={r.icon} size={16} />
                </span>
                <span className="min-w-0 flex-1 text-[14px] font-semibold leading-tight text-heading">{r.label}</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={r.priority === 1}
                  onChange={(e) => onChange(i, e.target.checked ? 1 : 2)}
                  aria-label={`Dùng ${r.label} làm dự phòng`}
                />
              </label>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
