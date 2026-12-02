import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import {
  ACCOUNT_MAX,
  ACCOUNT_RE,
  formatVND,
  type BankInfo,
  type SplitIncomingResponse,
  type SplitMemberInput,
  type SplitMemberView,
  type SplitParseResponse,
  type SplitPeopleResponse,
  type SplitsResponse,
  type SplitView,
  type ReminderTone,
} from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { SplitQr } from '../components/SplitQr';
import { splitDraftMembers } from '../app/links';
import { navigate, useLocation } from '../router';

/**
 * /splits: chia tiền nhóm.
 * - Tạo: dán tin nhắn chốt đơn / chụp ảnh / nhập tay → sửa lại danh sách → tạo; mỗi người có VietQR đúng số tiền và nội dung.
 * - Theo dõi: tiền về được đối chiếu tên người gửi + số tiền + nội dung để tự đánh dấu; ai chưa trả thì hiện lời nhắc.
 * - Demo: nút "Mô phỏng X quét QR" để xem Ví đối chiếu (không có tiền thật).
 * /splits?new=1&total=&title=&tx= mở thẳng bước tạo (từ luồng chuyển tiền).
 */

const PAYEE_KEY = 'vi.split.payee';
const SAMPLE = `Chốt đơn trà sữa chiều nay nha
1. Mai - trà sữa trân châu L 45k
2. Nam: 2 ly lục trà 70k
@Hùng hồng trà 35k + topping 10k
Tú 1 bánh mì 25.000
ship 20k
Tổng 205k`;

const STATUS = {
  paid: { text: 'Đã trả', cls: 'bg-success/10 text-successink' },
  partial: { text: 'Trả một phần', cls: 'bg-gold/25 text-goldink' },
  unpaid: { text: 'Chưa trả', cls: 'bg-well text-body' },
} as const;

const upperNoMark = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase();

async function share(text: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return 'shared';
    }
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export function Splits() {
  const { query } = useLocation();
  const { toast } = useApp();
  const [data, setData] = useState<SplitsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(query.get('new') === '1');

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.splits());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (creating)
    return (
      <CreateSplit
        initialTotal={Number(query.get('total') || 0)}
        initialTitle={query.get('title') ?? ''}
        initialRows={splitDraftMembers(query.get('m'))}
        transactionId={query.get('tx') ?? undefined}
        onCancel={() => setCreating(false)}
        onCreated={async (s) => {
          await load();
          setCreating(false);
          setOpenId(s.id);
          navigate('/splits', { replace: true });
          toast(`Đã tạo khoản chia, mã ${s.code}`, 'ok');
        }}
      />
    );

  const open = data?.splits.find((s) => s.id === openId) ?? null;
  if (open)
    return (
      <SplitDetail
        split={open}
        onBack={() => setOpenId(null)}
        onChanged={load}
        onDeleted={async () => {
          await load();
          setOpenId(null);
          toast('Đã xoá khoản chia', 'ok');
        }}
      />
    );

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Chia tiền nhóm" back="/settings" />
      {!data ? (
        <LoadState error={error} onRetry={() => void load()} what="khoản chia" />
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
          {data.reminders.length > 0 && <Reminders reminders={data.reminders} />}

          <button
            onClick={() => setCreating(true)}
            className="press inline-flex min-h-[50px] w-full items-center justify-center gap-1.5 rounded-well bg-primary text-[15.5px] font-bold text-white shadow-cta hover:bg-accent"
          >
            <Icon name="plus" size={18} duo={false} /> Tạo khoản chia mới
          </button>

          {data.splits.length === 0 ? (
            <div className="rounded-panel bg-well p-4 text-[14px] leading-relaxed text-body">
              Trả tiền cho cả nhóm (trà sữa, lẩu, quà sinh nhật…) rồi dán tin nhắn chốt đơn vào đây. Ví đọc ra ai nợ bao nhiêu, tạo mã QR cho từng người và tự đánh dấu khi
              tiền về.
            </div>
          ) : (
            <ul className="space-y-3" aria-label="Các khoản chia">
              {data.splits.map((s, i) => (
                <li key={s.id}>
                  <button
                    onClick={() => setOpenId(s.id)}
                    className="press rise-in w-full rounded-panel bg-white p-4 text-left shadow-panel hover:border-primary/40"
                    style={{ '--i': i } as CSSProperties}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[16px] font-bold text-heading">{s.title}</span>
                      <span className="num shrink-0 text-[12.5px] font-semibold text-body">{s.code}</span>
                    </span>
                    <span className="num mt-0.5 block text-[13px] text-body">
                      Đã thu {formatVND(s.collected)} / {formatVND(s.collected + s.outstanding)}
                    </span>
                    <Progress value={s.collected} max={s.collected + s.outstanding} />
                    <span className="mt-2 flex flex-wrap gap-1">
                      {s.members.map((m) => (
                        <span key={m.id} className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${STATUS[m.status].cls}`}>
                          {m.name}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Progress({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span className="mt-2 block h-2 overflow-hidden rounded-full bg-well" aria-hidden>
      <span className="bar-in block h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
    </span>
  );
}

function Reminders({ reminders }: { reminders: SplitsResponse['reminders'] }) {
  const [open, setOpen] = useState<string | null>(null);
  const total = reminders.reduce((s, r) => s + r.owed, 0);
  return (
    <section className="rounded-panel bg-goldsoft p-4" aria-labelledby="rem-h" role="status">
      <h2 id="rem-h" className="flex items-center gap-2 text-[14.5px] font-semibold text-goldink">
        <Icon name="bell" size={18} /> {reminders.length} người chưa trả · {formatVND(total)}
      </h2>
      <ul className="mt-2 space-y-1.5">
        {reminders.slice(0, 6).map((r) => (
          <li key={r.memberId}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-[13.5px] text-heading">
                <b>{r.name}</b> · {formatVND(r.owed)}{' '}
                <span className="text-body">
                  · {r.title}
                  {r.overdue ? ` · ${r.days} ngày` : ''}
                </span>
              </span>
              <button
                onClick={() => setOpen((o) => (o === r.memberId ? null : r.memberId))}
                aria-expanded={open === r.memberId}
                className="shrink-0 rounded-full bg-white px-3 py-1 text-[12.5px] font-semibold text-goldink hover:bg-gold/30"
              >
                Nhắc
              </button>
            </div>
            {open === r.memberId && <RemindComposer splitId={r.splitId} memberId={r.memberId} name={r.name} fallback={r.message} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

const TONES: { key: ReminderTone; label: string }[] = [
  { key: 'polite', label: 'Lịch sự' },
  { key: 'friendly', label: 'Thân thiện' },
  { key: 'funny', label: 'Vui vẻ' },
];

/** Soạn lời nhắc theo giọng: Ví viết khung câu (không thấy tên, số tiền, tài khoản), app điền vào; lỗi thì câu mẫu. */
function RemindComposer({ splitId, memberId, name, fallback }: { splitId: string; memberId: string; name: string; fallback: string }) {
  const { toast } = useApp();
  const [tone, setTone] = useState<ReminderTone>('friendly');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    api
      .splitReminder(splitId, memberId, tone)
      .then((r) => alive && setMsg(r.message))
      .catch(() => alive && setMsg(fallback))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [splitId, memberId, tone, fallback]);
  return (
    <div className="mt-2 rounded-well bg-white p-3">
      <div role="radiogroup" aria-label="Giọng nhắc" className="flex gap-1.5">
        {TONES.map((t) => (
          <button
            key={t.key}
            role="radio"
            aria-checked={tone === t.key}
            onClick={() => setTone(t.key)}
            className={`rounded-full px-3 py-1 text-[12.5px] font-semibold ${tone === t.key ? 'bg-primary text-white' : 'bg-well text-heading hover:bg-blush hover:text-primary'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {busy && !msg ? (
        <p className="shimmer-text mt-2 text-[13.5px] font-semibold">Ví đang soạn lời nhắc…</p>
      ) : (
        <p className={`num mt-2 text-[13.5px] leading-snug text-heading transition-opacity ${busy ? 'opacity-60' : ''}`}>{msg}</p>
      )}
      <button
        disabled={!msg || busy}
        onClick={async () => {
          const how = await share(msg ?? fallback);
          toast(how === 'copied' ? `Đã chép lời nhắc cho ${name}` : how === 'shared' ? 'Đã mở chia sẻ' : 'Chưa chép được, thử lại nhé', how === 'failed' ? 'warn' : 'ok');
        }}
        className="press mt-2 min-h-[40px] w-full rounded-well bg-primary text-[13.5px] font-semibold text-white hover:bg-accent disabled:opacity-40"
      >
        Gửi cho {name}
      </button>
    </div>
  );
}

function SplitDetail({ split, onBack, onChanged, onDeleted }: { split: SplitView; onBack: () => void; onChanged: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [qrFor, setQrFor] = useState<SplitMemberView | null>(null);
  const [simFor, setSimFor] = useState<SplitMemberView | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  if (qrFor) return <QrView split={split} m={qrFor} onBack={() => setQrFor(null)} />;
  if (simFor)
    return (
      <SimulatePay
        split={split}
        m={simFor}
        onBack={async () => {
          setSimFor(null);
          await onChanged();
        }}
      />
    );

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={split.title} onBack={onBack} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        <section className="rounded-panel bg-white p-4 shadow-panel">
          <div className="flex items-baseline justify-between">
            <p className="text-[12.5px] font-semibold text-body">Đã thu</p>
            <p className="num text-[12.5px] text-body">Mã {split.code}</p>
          </div>
          <p className="num text-[24px] font-extrabold tracking-[-0.02em] text-heading">
            {formatVND(split.collected)} <span className="text-[15px] font-semibold text-body">/ {formatVND(split.collected + split.outstanding)}</span>
          </p>
          <Progress value={split.collected} max={split.collected + split.outstanding} />
          <p className="num mt-2 text-[13px] text-body">
            Bạn đã trả {formatVND(split.total)} · phần của bạn {formatVND(split.ownShare)} · nhận về {split.payee.bankShort} {split.payee.accountMask}
          </p>
        </section>

        <ul className="space-y-2.5" aria-label="Thành viên">
          {split.members.map((m) => (
            <li key={m.id} className="rounded-panel bg-white p-3.5 shadow-panel">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-bold text-heading">{m.name}</p>
                  {m.items && <p className="truncate text-[12.5px] text-body">{m.items}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className="num text-[15px] font-extrabold text-heading">{formatVND(m.amount)}</p>
                  <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[12px] font-bold ${STATUS[m.status].cls}`}>
                    {STATUS[m.status].text}
                    {m.status === 'partial' && ` ${formatVND(m.paid)}`}
                  </span>
                </div>
              </div>
              {m.note && <p className="num mt-2 rounded-well bg-well px-2.5 py-1.5 text-[12.5px] leading-snug text-body">{m.note}</p>}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {m.qr && (
                  <button onClick={() => setQrFor(m)} className="inline-flex items-center gap-1 rounded-full bg-blush px-3 py-1.5 text-[13px] font-bold text-primary hover:bg-primary hover:text-white">
                    Mã QR trả tiền
                  </button>
                )}
                {m.status !== 'paid' && (
                  <button onClick={() => setSimFor(m)} className="rounded-full bg-well px-3 py-1.5 text-[13px] font-semibold text-heading hover:bg-mintsoft hover:text-mintink">
                    Mô phỏng {m.name} quét QR
                  </button>
                )}
                <button
                  onClick={async () => {
                    await api.splitMark(split.id, m.id, m.status !== 'paid');
                    await onChanged();
                  }}
                  className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-body hover:bg-well"
                >
                  {m.status === 'paid' ? 'Bỏ đánh dấu' : 'Đánh dấu đã trả'}
                </button>
              </div>
            </li>
          ))}
        </ul>

        {confirmDel ? (
          <div className="flex items-center justify-between gap-2 rounded-well bg-danger/5 px-3 py-2">
            <span className="text-[13.5px] text-heading">Xoá khoản chia này?</span>
            <span className="flex gap-1">
              <button onClick={() => setConfirmDel(false)} className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-body hover:bg-white">
                Không
              </button>
              <button
                onClick={async () => {
                  await api.splitDelete(split.id);
                  await onDeleted();
                }}
                className="rounded-full bg-danger px-3 py-1.5 text-[13px] font-bold text-white"
              >
                Xoá
              </button>
            </span>
          </div>
        ) : (
          <button onClick={() => setConfirmDel(true)} className="w-full py-2 text-[13.5px] font-semibold text-body hover:text-dangerink">
            Xoá khoản chia
          </button>
        )}
      </div>
    </div>
  );
}

function QrView({ split, m, onBack }: { split: SplitView; m: SplitMemberView; onBack: () => void }) {
  const { toast } = useApp();
  const owed = m.amount - m.paid;
  const text = `${m.name} ơi, phần "${split.title}" của bạn là ${formatVND(owed)}. Quét QR hoặc chuyển ${split.payee.bankShort} (${split.payee.name}), nội dung "${m.memo}" nhé.`;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`QR cho ${m.name}`} onBack={onBack} />
      <div className="flex flex-1 flex-col items-center overflow-y-auto px-5 pb-10 pt-6 text-center">
        <div className="rounded-panel bg-white p-5 shadow-lift">
          <p className="text-[12.5px] font-bold tracking-wide text-primary">VietQR · {split.payee.bankShort}</p>
          <div className="mt-3">
            <SplitQr payload={m.qr!} size={232} label={`Mã VietQR chuyển ${formatVND(owed)} tới ${split.payee.name}, nội dung ${m.memo}`} />
          </div>
          <p className="num mt-3 text-[26px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(owed)}</p>
          <p className="text-[13.5px] font-semibold text-heading">{split.payee.name}</p>
          <p className="num text-[12.5px] text-body">
            {split.payee.bankShort} {split.payee.accountMask} · nội dung <b className="text-heading">{m.memo}</b>
          </p>
        </div>
        <p className="mt-4 max-w-[320px] text-[13px] leading-snug text-body">
          Mã theo chuẩn VietQR: ứng dụng ngân hàng nào cũng quét được, tự điền số tiền và nội dung. Tiền về đúng nội dung thì Ví tự đánh dấu {m.name} đã trả.
        </p>
        <button
          onClick={async () => {
            const how = await share(text);
            toast(how === 'copied' ? 'Đã chép tin nhắn' : how === 'shared' ? 'Đã mở chia sẻ' : 'Chưa chép được', how === 'failed' ? 'warn' : 'ok');
          }}
          className="press mt-5 min-h-[48px] w-full max-w-[320px] rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent"
        >
          Gửi tin nhắn kèm hướng dẫn
        </button>
      </div>
    </div>
  );
}

/** Demo: giả lập người đó quét QR và chuyển (có thể sửa tên ngân hàng hiển thị, số tiền, nội dung để thử đối chiếu). */
function SimulatePay({ split, m, onBack }: { split: SplitView; m: SplitMemberView; onBack: () => void }) {
  const owed = m.amount - m.paid;
  const [sender, setSender] = useState(() => upperNoMark(m.name.split(' ').length > 1 ? m.name : `Nguyen Van ${m.name}`));
  const [amount, setAmount] = useState(String(owed));
  const [memo, setMemo] = useState(m.memo);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SplitIncomingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tone = res?.match.decision === 'auto' ? 'border-success/40 bg-success/5' : res?.match.decision === 'confirm' ? 'border-gold/60 bg-goldsoft' : 'border-line bg-well';
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mô phỏng tiền về" onBack={onBack} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        <p className="text-[13.5px] leading-snug text-body">
          Giả lập {m.name} quét mã QR của "{split.title}" và chuyển tiền. Sửa tên, số tiền hoặc nội dung để xem Ví đối chiếu ra sao. Không có tiền thật.
        </p>
        <section className="space-y-3 rounded-panel bg-white p-4 shadow-panel">
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">Tên người gửi (như ngân hàng hiển thị)</span>
            <input
              value={sender}
              onChange={(e) => setSender(upperNoMark(e.target.value).slice(0, 60))}
              className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] font-semibold tracking-wide text-heading focus:border-primary focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">Số tiền</span>
            <input
              inputMode="numeric"
              value={amount ? Number(amount).toLocaleString('vi-VN') : ''}
              onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className="num mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[16px] font-bold text-heading focus:border-primary focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">Nội dung chuyển khoản</span>
            <input
              value={memo}
              onChange={(e) => setMemo(e.target.value.slice(0, 60))}
              className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
            />
          </label>
          <button
            disabled={busy || !sender.trim() || !Number(amount)}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                setRes(await api.splitIncoming({ senderName: sender, amount: Number(amount), memo }));
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
            className="press min-h-[48px] w-full rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40"
          >
            {busy ? 'Đang đối chiếu…' : `Chuyển ${amount ? formatVND(Number(amount)) : ''} (mô phỏng)`}
          </button>
          {error && <p className="text-[13px] font-semibold text-dangerink">{error}</p>}
        </section>

        {res && (
          <section className={`rise-in rounded-panel border p-4 ${tone}`} aria-live="polite">
            <p className="text-[15px] font-bold text-heading">
              {res.match.decision === 'auto'
                ? `Đã đánh dấu ${res.match.memberName} ${res.match.status === 'paid' ? 'đã trả' : 'trả một phần'}`
                : res.match.decision === 'confirm'
                  ? `Có thể là ${res.match.memberName}, cần bạn xác nhận`
                  : 'Không khớp ai đang nợ'}
            </p>
            <ul className="mt-2 space-y-1">
              {res.match.reasons.map((r) => (
                <li key={r} className="num flex gap-2 text-[13px] leading-snug text-heading">
                  <Icon name="check" size={14} className="mt-0.5 text-primary" duo={false} /> {r}
                </li>
              ))}
            </ul>
            {res.match.decision === 'confirm' && res.match.splitId && res.match.memberId && (
              <button
                onClick={async () => {
                  await api.splitMark(res.match.splitId!, res.match.memberId!, true);
                  onBack();
                }}
                className="press mt-3 min-h-[42px] w-full rounded-well bg-primary text-[14px] font-bold text-white hover:bg-accent"
              >
                Đúng, đánh dấu {res.match.memberName} đã trả
              </button>
            )}
            <p className="mt-2 text-[12px] text-body">Khoản này cũng được ghi vào sổ là khoản thu "Được trả lại / chia tiền".</p>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * Hàng tên người hay chia cùng, mới và nhiều lần nhất trước: chạm để điền vào dòng tên trống đầu tiên (hết dòng trống thì
 * thêm dòng). Hai tên trong khoản này có thể là một người ("Tùng", "Xuân Tùng") thì hỏi lại; không tự gộp.
 */
function PeopleChips({ people, rows, setRows }: { people: SplitPeopleResponse; rows: SplitMemberInput[]; setRows: (f: (x: SplitMemberInput[]) => SplitMemberInput[]) => void }) {
  const used = new Set(rows.map((r) => r.name.trim().toLocaleLowerCase('vi')));
  const chips = people.people.filter((p) => !used.has(p.name.toLocaleLowerCase('vi'))).slice(0, 8);
  const dup = people.maybe_same.find((g) => g.filter((n) => used.has(n.toLocaleLowerCase('vi'))).length >= 2);
  const add = (name: string) =>
    setRows((x) => {
      // Dòng trống hoặc tên tạm "Người 3" (bản nháp từ chat) đều là chỗ để điền
      const at = x.findIndex((r) => !r.name.trim() || /^Người \d+$/.test(r.name.trim()));
      return at >= 0 ? x.map((r, i) => (i === at ? { ...r, name } : r)) : [...x, { name, amount: 0 }];
    });
  return (
    <div className="mb-3">
      {chips.length > 0 && (
        <>
          <p className="text-[12.5px] font-semibold text-body">Người hay chia cùng</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {chips.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => add(p.name)}
                className="num inline-flex min-h-[36px] items-center gap-1 rounded-full bg-well px-3 text-[13px] font-semibold text-heading hover:bg-blush hover:text-primary"
              >
                <Icon name="plus" size={12} duo={false} /> {p.name}
                {p.owed > 0 && <span className="text-[11.5px] font-normal text-cautionink">· còn nợ {formatVND(p.owed)}</span>}
              </button>
            ))}
          </div>
        </>
      )}
      {dup && (
        <p role="status" className="mt-2 rounded-well bg-goldsoft px-3 py-2 text-[12.5px] leading-snug text-goldink">
          {dup.filter((n) => used.has(n.toLocaleLowerCase('vi'))).join(' và ')} có phải cùng một người? Nếu đúng thì bỏ bớt một dòng để không đòi hai lần.
        </p>
      )}
    </div>
  );
}

function CreateSplit({
  initialTotal,
  initialTitle,
  initialRows = [],
  transactionId,
  onCancel,
  onCreated,
}: {
  initialTotal: number;
  initialTitle: string;
  /** Bản nháp từ chat ("chia tiền lẩu 4 người 1tr2"): mở thẳng chế độ nhập tay với từng người điền sẵn. */
  initialRows?: SplitMemberInput[];
  transactionId?: string;
  onCancel: () => void;
  onCreated: (s: SplitView) => Promise<void>;
}) {
  const { user } = useApp();
  const [mode, setMode] = useState<'text' | 'image' | 'manual'>(initialRows.length > 0 ? 'manual' : 'text');
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<SplitParseResponse | null>(null);
  const [rows, setRows] = useState<SplitMemberInput[]>(initialRows);
  // Người hay chia cùng (#14): gợi ý tên; lỗi thì thôi, không chặn việc tạo khoản chia
  const [people, setPeople] = useState<SplitPeopleResponse | null>(null);
  useEffect(() => {
    api.splitPeople().then(setPeople, () => setPeople(null));
  }, []);
  const [title, setTitle] = useState(initialTitle);
  const [total, setTotal] = useState(initialTotal ? String(initialTotal) : '');
  const [banks, setBanks] = useState<BankInfo[]>([]);
  const [payee, setPayee] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(PAYEE_KEY) ?? '') as { bankCode: string; account: string; name: string };
    } catch {
      return { bankCode: 'VCB', account: '', name: upperNoMark(user?.name ?? '') };
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.banks().then((b) => setBanks(b.banks)).catch(() => setBanks([]));
  }, []);

  const read = async (fn: () => Promise<SplitParseResponse>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      setParsed(r);
      setRows(r.members);
      if (!total) setTotal(String(r.statedTotal ?? r.members.reduce((s, m) => s + m.amount, 0)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sum = rows.reduce((s, m) => s + (m.amount || 0), 0);
  const totalN = Number(total || 0);
  const ownShare = totalN - sum;
  const valid = title.trim() && rows.length > 0 && rows.every((r) => r.name.trim() && r.amount > 0) && totalN >= sum && ACCOUNT_RE.test(payee.account) && payee.name.trim();

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Tạo khoản chia" onBack={onCancel} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        <div role="radiogroup" aria-label="Cách nhập" className="grid grid-cols-3 gap-1 rounded-well bg-well p-1">
          {(
            [
              ['text', 'Dán tin nhắn'],
              ['image', 'Ảnh chụp'],
              ['manual', 'Nhập tay'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="radio"
              aria-checked={mode === k}
              onClick={() => {
                setMode(k);
                if (k === 'manual' && rows.length === 0) setRows([{ name: '', amount: 0 }]);
              }}
              className={`min-h-[38px] rounded-[9px] text-[13.5px] font-bold transition-colors ${mode === k ? 'bg-white text-primary shadow-panel' : 'text-body hover:text-heading'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'text' && (
          <section className="space-y-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              placeholder={'Dán tin nhắn chốt đơn, vd:\nMai - trà sữa 45k\nNam: lục trà 35k\nship 15k'}
              className="w-full rounded-well border border-line bg-white px-3 py-2.5 text-[14.5px] leading-snug text-heading focus:border-primary focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                onClick={() => void read(() => api.splitParse(text))}
                disabled={busy || !text.trim()}
                className="press min-h-[44px] flex-1 rounded-well bg-primary text-[14.5px] font-bold text-white hover:bg-accent disabled:opacity-40"
              >
                {busy ? 'Đang đọc…' : 'Đọc ai nợ bao nhiêu'}
              </button>
              <button onClick={() => setText(SAMPLE)} className="min-h-[44px] rounded-well border border-line bg-white px-3 text-[13.5px] font-semibold text-heading hover:border-primary/40">
                Tin nhắn mẫu
              </button>
            </div>
            <p className="text-[12px] text-body">Ví đọc tin nhắn ngay trên máy chủ của ứng dụng, không gửi tên bạn bè ra ngoài.</p>
          </section>
        )}

        {mode === 'image' && (
          <section className="space-y-2">
            <label className="press flex min-h-[96px] cursor-pointer flex-col items-center justify-center gap-1 rounded-panel border-2 border-dashed border-line bg-white text-center hover:border-primary/40">
              <Icon name="upload" size={22} className="text-primary" />
              <span className="text-[14px] font-bold text-heading">{busy ? 'Đang đọc ảnh…' : 'Chọn ảnh chụp tin nhắn chốt đơn'}</span>
              <span className="text-[12px] text-body">JPG, PNG, tối đa 4MB</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const fr = new FileReader();
                  fr.onload = () => void read(() => api.splitParseImage(String(fr.result)));
                  fr.readAsDataURL(f);
                }}
              />
            </label>
            <p className="text-[12px] text-body">Ảnh được gửi tới mô hình đọc ảnh để tách tên và số tiền, chỉ khi bạn chọn ảnh. Kiểm tra lại trước khi tạo.</p>
          </section>
        )}

        {error && (
          <p role="alert" className="rounded-well bg-danger/5 px-3 py-2 text-[13.5px] font-semibold text-dangerink">
            {error}
          </p>
        )}
        {parsed && parsed.warnings.length > 0 && (
          <ul className="space-y-1 rounded-well bg-goldsoft px-3 py-2">
            {parsed.warnings.map((w) => (
              <li key={w} className="num text-[12.5px] text-goldink">
                {w}
              </li>
            ))}
          </ul>
        )}
        {parsed && (parsed.sharedFee > 0 || parsed.sharedDiscount > 0) && (
          <p className="num text-[12.5px] text-body">
            Đã chia đều {parsed.sharedFee > 0 && `phí ${formatVND(parsed.sharedFee)}`}
            {parsed.sharedFee > 0 && parsed.sharedDiscount > 0 && ', '}
            {parsed.sharedDiscount > 0 && `giảm ${formatVND(parsed.sharedDiscount)}`} cho {rows.length} người.
          </p>
        )}

        {(rows.length > 0 || mode === 'manual') && (
          <section className="rounded-panel bg-white p-3 shadow-panel" aria-label="Ai nợ bao nhiêu">
            {people && people.people.length > 0 && <PeopleChips people={people} rows={rows} setRows={setRows} />}
            <datalist id="split-people">
              {(people?.people ?? []).map((p) => (
                <option key={p.name} value={p.name} />
              ))}
            </datalist>
            <ul className="space-y-2">
              {rows.map((r, i) => (
                <li key={i} className="grid grid-cols-[1fr_7.5rem_2rem] items-center gap-1.5">
                  <input
                    value={r.name}
                    aria-label={`Tên người ${i + 1}`}
                    onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value.slice(0, 40) } : y)))}
                    placeholder="Tên"
                    list="split-people"
                    autoComplete="off"
                    className="min-h-[40px] w-full min-w-0 rounded-well border border-line px-2.5 text-[14.5px] font-semibold text-heading focus:border-primary focus:outline-none"
                  />
                  <input
                    inputMode="numeric"
                    aria-label={`Số tiền của ${r.name || `người ${i + 1}`}`}
                    value={r.amount ? r.amount.toLocaleString('vi-VN') : ''}
                    onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, amount: Number(e.target.value.replace(/\D/g, '').slice(0, 10)) } : y)))}
                    placeholder="0"
                    className="num min-h-[40px] w-full min-w-0 rounded-well border border-line px-2.5 text-right text-[14.5px] font-bold text-heading focus:border-primary focus:outline-none"
                  />
                  <button aria-label={`Bỏ ${r.name || 'dòng này'}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className="grid h-9 w-8 place-items-center rounded-full text-body hover:bg-well">
                    <Icon name="x" size={16} duo={false} />
                  </button>
                  {r.items && <span className="col-span-3 -mt-1 truncate px-1 text-[12px] text-body">{r.items}</span>}
                </li>
              ))}
            </ul>
            <button onClick={() => setRows((x) => [...x, { name: '', amount: 0 }])} className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[13px] font-bold text-primary hover:bg-blush">
              <Icon name="plus" size={14} duo={false} /> Thêm người
            </button>
          </section>
        )}

        {rows.length > 0 && (
          <section className="space-y-3 rounded-panel bg-white p-4 shadow-panel" aria-label="Thông tin khoản chia">
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Tên khoản</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value.slice(0, 80))}
                placeholder="VD: Trà sữa chiều thứ 6"
                className="mt-1 min-h-[44px] w-full rounded-well border border-line px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Tổng bạn đã trả</span>
              <input
                inputMode="numeric"
                value={total ? Number(total).toLocaleString('vi-VN') : ''}
                onChange={(e) => setTotal(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className="num mt-1 min-h-[44px] w-full rounded-well border border-line px-3 text-[16px] font-bold text-heading focus:border-primary focus:outline-none"
              />
              <span className={`num mt-1 block text-[12.5px] ${ownShare < 0 ? 'font-semibold text-dangerink' : 'text-body'}`}>
                {ownShare < 0 ? `Phần mọi người (${formatVND(sum)}) lớn hơn tổng đã trả.` : `Mọi người nợ ${formatVND(sum)} · phần của bạn ${formatVND(ownShare)}`}
              </span>
            </label>
            <div>
              <span className="text-[12.5px] font-semibold text-body">Tài khoản nhận tiền của bạn (để tạo QR)</span>
              <div className="mt-1 grid grid-cols-[1fr_1.4fr] gap-2">
                <select
                  value={payee.bankCode}
                  onChange={(e) => setPayee((p) => ({ ...p, bankCode: e.target.value }))}
                  aria-label="Ngân hàng nhận"
                  className="min-h-[44px] w-full min-w-0 rounded-well border border-line bg-white px-2 text-[14.5px] text-heading focus:border-primary focus:outline-none"
                >
                  {banks.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.shortName}
                    </option>
                  ))}
                </select>
                <input
                  inputMode="numeric"
                  aria-label="Số tài khoản nhận"
                  value={payee.account}
                  onChange={(e) => setPayee((p) => ({ ...p, account: e.target.value.replace(/\D/g, '').slice(0, ACCOUNT_MAX) }))}
                  placeholder="Số tài khoản (8 đến 18 chữ số)"
                  className="num min-h-[44px] w-full min-w-0 rounded-well border border-line px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
                />
              </div>
              <input
                aria-label="Tên chủ tài khoản nhận"
                value={payee.name}
                onChange={(e) => setPayee((p) => ({ ...p, name: upperNoMark(e.target.value).slice(0, 60) }))}
                placeholder="TÊN CHỦ TÀI KHOẢN"
                className="mt-2 min-h-[44px] w-full rounded-well border border-line px-3 text-[14.5px] font-semibold tracking-wide text-heading focus:border-primary focus:outline-none"
              />
              <span className="mt-1 block text-[12px] text-body">Lưu trong khoản chia này để tạo QR; máy này nhớ để lần sau điền sẵn.</span>
            </div>
            <button
              disabled={!valid || busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  localStorage.setItem(PAYEE_KEY, JSON.stringify(payee));
                  const s = await api.splitCreate({
                    title: title.trim(),
                    total: totalN,
                    payee,
                    members: rows.map((r) => ({ name: r.name.trim(), amount: r.amount, items: r.items })),
                    ...(transactionId ? { transactionId } : {}),
                  });
                  await onCreated(s);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
              className="press min-h-[50px] w-full rounded-well bg-primary text-[15.5px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
            >
              {busy ? 'Đang tạo…' : `Tạo khoản chia và mã QR cho ${rows.length} người`}
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
