import type { CaptureSource } from '../app/voiceLog';
import { useRef, useState } from 'react';
import { formatVND, type CategoryBudgetView, type CategoryKey, type ParsedTransaction, type SimulateSpendResponse } from '@app/shared';
import { api, ApiRequestError } from '../api';
import { Icon } from './Icon';
import { VoucherList } from './VoucherCard';
import { useListen } from '../voice/useSpeech';
import { VoiceOrb } from './VoiceOrb';
import './voice.css';

/**
 * Phần trợ lý trong sheet thêm chi (chỉ app, không có ở /demo):
 * - SimResult: kết quả "Tính thử" trước khi chi (không ghi gì).
 * - QuickCapture: ghi chi bằng lời hoặc ảnh hoá đơn; app chỉ đề xuất, người dùng sửa từng dòng rồi bấm Lưu.
 */

export function SimResult({ r }: { r: SimulateSpendResponse }) {
  const tone = r.status === 'over' ? 'bg-danger/10 text-dangerink' : r.status === 'near' ? 'bg-caution/10 text-cautionink' : 'bg-mintsoft text-mintink';
  return (
    <div role="status" className="mt-4 rounded-well border border-line p-3">
      <p className={`num rounded-[10px] px-3 py-2 text-[14px] font-bold leading-snug ${tone}`}>
        {r.limit === null
          ? `${r.label} chưa đặt ngân sách`
          : r.remainingAfter! < 0
            ? `${r.label} sẽ vượt ${formatVND(-r.remainingAfter!)}`
            : `${r.label} còn ${formatVND(r.remainingAfter!)}`}
      </p>
      <dl className="num mt-2 space-y-1.5 text-[13.5px]">
        {r.perDayAfter !== null && r.perDayBefore !== null && r.streak.affected && (
          <Row label="Mỗi ngày còn chi được" value={`${formatVND(r.perDayAfter)}`} hint={`trước đó ${formatVND(r.perDayBefore)}`} />
        )}
        {r.streak.dailyGoal !== null && r.streak.affected && (
          <Row
            label="Streak"
            value={r.streak.breaks ? (r.streak.count > 0 ? `Gãy chuỗi ${r.streak.count} ngày` : 'Vượt mức chi hôm nay') : 'Vẫn giữ'}
            hint={`mức chi hôm nay ${formatVND(r.streak.dailyGoal)}`}
            bad={r.streak.breaks}
          />
        )}
        {!r.streak.affected && <Row label="Streak" value="Không ảnh hưởng" hint="hóa đơn cố định" />}
      </dl>
      {r.suggestions.length > 0 && (
        <div className="mt-2 border-t border-line pt-2">
          <p className="text-[12.5px] font-semibold text-body">Nếu vẫn chi, có thể lấy bù từ:</p>
          <ul className="mt-1 space-y-1">
            {r.suggestions.map((s) => (
              <li key={s.fromCategory} className="num flex justify-between text-[13.5px]">
                <span className="text-heading">{s.fromLabel}</span>
                <span className="font-bold text-primary">{formatVND(s.transferAmount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.noSource && <p className="mt-2 text-[12.5px] text-body">Các mục chi khác cũng không còn dư để bù.</p>}
      {r.vouchers && r.vouchers.length > 0 && <VoucherList vouchers={r.vouchers} title="Trả bằng MoMo để được giảm" compact />}
    </div>
  );
}

function Row({ label, value, hint, bad = false }: { label: string; value: string; hint?: string; bad?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-body">{label}</dt>
      <dd className="text-right">
        <span className={`font-bold ${bad ? 'text-dangerink' : 'text-heading'}`}>{value}</span>
        {hint && <span className="block text-[12px] text-body">{hint}</span>}
      </dd>
    </div>
  );
}

const field = 'min-h-[40px] w-full rounded-[10px] border border-line bg-canvas px-2 text-[14px] text-heading outline-none focus:border-primary';
const digits = (s: string) => Number(s.replace(/\D/g, '').slice(0, 10)) || 0;

/** Ảnh → JPEG ≤ 1280px để gửi nhẹ (≤ ~400KB). */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error('Không đọc được ảnh'));
      i.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function QuickCapture({
  categories,
  today,
  minDate,
  onSave,
}: {
  categories: Pick<CategoryBudgetView, 'key' | 'label' | 'icon'>[];
  today: string;
  minDate: string;
  /** `source`: khoản tách từ câu nói, chữ gõ hay ảnh (để Lịch sử gắn nhãn "Ghi bằng giọng nói"). */
  onSave: (items: ParsedTransaction[], source: CaptureSource) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [source, setSource] = useState<CaptureSource>('text');
  const [items, setItems] = useState<ParsedTransaction[] | null>(null);
  const [busy, setBusy] = useState<'parse' | 'photo' | 'save' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** Lời giải thích đi kèm kết quả (khoản thu hay nợ bị bỏ qua, ngày kỳ trước đổi về hôm nay). */
  const [note, setNote] = useState<string | null>(null);
  const [visionOff, setVisionOff] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Nói thay vì gõ: chữ nghe được hiện ngay trong ô, nói xong thì tự tách khoản (vẫn phải bấm Lưu mới ghi).
  const listen = useListen({
    onInterim: (t) => setText(t),
    onFinal: (t) => {
      setText(t);
      setSource('voice');
      void run('parse', () => api.parseTransactions(t));
    },
  });

  const run = async (kind: 'parse' | 'photo', fn: () => Promise<{ items: ParsedTransaction[]; message: string | null }>) => {
    setBusy(kind);
    setErr(null);
    setNote(null);
    try {
      const r = await fn();
      setItems(r.items.length ? r.items : null);
      if (r.items.length) setNote(r.message);
      else setErr(r.message);
    } catch (x) {
      if (x instanceof ApiRequestError && x.status === 501) setVisionOff(true);
      setErr((x as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const patch = (i: number, p: Partial<ParsedTransaction>) => setItems((xs) => xs && xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const total = items?.reduce((s, x) => s + x.amount, 0) ?? 0;
  const invalid = items?.some((x) => x.amount <= 0 || x.date < minDate || x.date > today) ?? false;

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="qc" className="text-[13px] font-semibold text-body">
          {listen.listening ? 'Đang nghe, nói các khoản chi…' : 'Gõ hoặc nói như nói chuyện'}
        </label>
        {listen.supported && (
          <span className="relative grid place-items-center">
          {listen.listening && <VoiceOrb state="listening" size={96} />}
          <button
            type="button"
            onClick={() => (listen.listening ? listen.stop() : listen.start())}
            disabled={busy !== null}
            aria-pressed={listen.listening}
            aria-label={listen.listening ? 'Dừng nghe' : 'Nói khoản chi'}
            className={`press inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[13px] font-bold disabled:opacity-50 ${
              listen.listening ? 'relative bg-danger text-white' : 'relative bg-blush text-primary hover:bg-primary hover:text-white'
            }`}
          >
            <Icon name="mic" size={16} duo={false} /> {listen.listening ? 'Dừng' : 'Nói'}
          </button>
          </span>
        )}
      </div>
      <textarea
        id="qc"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={300}
        rows={3}
        placeholder="cà phê 45k sáng nay, trà sữa 30k chiều"
        className="mt-1 w-full resize-none rounded-well border border-line bg-canvas px-3 py-2.5 text-base text-heading outline-none placeholder:text-body/70 focus:border-primary"
      />
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={!text.trim() || busy !== null}
          onClick={() => {
            setSource('text');
            void run('parse', () => api.parseTransactions(text));
          }}
          className="press min-h-[44px] flex-1 rounded-well bg-heading text-[15px] font-bold text-white hover:bg-primary disabled:opacity-50"
        >
          {busy === 'parse' ? 'Đang tách…' : 'Tách khoản chi'}
        </button>
        {!visionOff && (
          <>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => fileRef.current?.click()}
              className="min-h-[44px] rounded-well border border-line px-3 text-[14px] font-bold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-50"
            >
              {busy === 'photo' ? 'Đang đọc…' : 'Chụp hoá đơn'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              aria-label="Chọn ảnh hoá đơn"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) {
                  setSource('photo');
                  void run('photo', async () => api.parseReceipt(await shrink(f)));
                }
              }}
            />
          </>
        )}
      </div>

      {(err || listen.error) && (
        <p role="alert" className="mt-3 text-[14px] font-semibold text-danger">
          {err ?? listen.error}
        </p>
      )}
      {note && <p className="mt-3 rounded-well bg-well p-2.5 text-[14px] leading-snug text-body">{note}</p>}

      {items && (
        <div className="mt-4">
          <p className="text-[13px] font-semibold text-body">Kiểm tra lại trước khi lưu ({items.length} khoản)</p>
          <ul className="mt-2 space-y-2">
            {items.map((x, i) => (
              <li key={i} className="rounded-well border border-line p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    aria-label={`Mô tả khoản ${i + 1}`}
                    value={x.description}
                    maxLength={80}
                    onChange={(e) => patch(i, { description: e.target.value })}
                    className={`${field} flex-1 font-semibold`}
                  />
                  <button type="button" aria-label={`Bỏ khoản ${i + 1}`} onClick={() => setItems((xs) => (xs && xs.length > 1 ? xs.filter((_, j) => j !== i) : null))} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-body hover:bg-well">
                    <Icon name="x" size={18} />
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <input
                    aria-label={`Số tiền khoản ${i + 1}`}
                    inputMode="numeric"
                    value={x.amount ? x.amount.toLocaleString('vi-VN') : ''}
                    onChange={(e) => patch(i, { amount: digits(e.target.value) })}
                    className={`num ${field} font-bold`}
                  />
                  <select aria-label={`Mục chi khoản ${i + 1}`} value={x.category} onChange={(e) => patch(i, { category: e.target.value as CategoryKey, label: categories.find((c) => c.key === e.target.value)?.label ?? x.label })} className={field}>
                    {[...categories, ...(categories.some((c) => c.key === x.category) ? [] : [{ key: x.category, label: x.label }])].map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input aria-label={`Ngày khoản ${i + 1}`} type="date" value={x.date} min={minDate} max={today} onChange={(e) => patch(i, { date: e.target.value })} className={`num ${field}`} />
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy !== null || invalid}
            onClick={async () => {
              setBusy('save');
              setErr(null);
              try {
                await onSave(items, source);
              } catch (x) {
                setErr((x as Error).message);
                setBusy(null);
              }
            }}
            className="press num mt-4 min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
          >
            {busy === 'save' ? 'Đang lưu…' : `Lưu ${items.length} khoản · ${formatVND(total)}`}
          </button>
          <p className="mt-2 text-center text-[12px] text-body">Chưa có gì được ghi cho tới khi bạn bấm Lưu.</p>
        </div>
      )}
    </div>
  );
}
