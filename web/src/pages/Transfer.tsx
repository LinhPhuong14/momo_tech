import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ACCOUNT_MAX,
  ACCOUNT_RE,
  cleanAccount,
  formatVND,
  type BankInfo,
  type LabelSignalKind,
  type ScamPurpose,
  type TransferCheckRequest,
  type TransferCheckResponse,
  type TransferRisk,
  type TransferCreateResponse,
  type TransferDirection,
  type TransferLabelKey,
  type TransfersRecentResponse,
  type TransferSuggestResponse,
} from '@app/shared';
import { api, ApiRequestError } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { goBack, navigate } from '../router';
import { HOME_ROUTE } from '../app/routes';

/**
 * /transfer: chuyển / nhận tiền MÔ PHỎNG để xem một khoản thu chi mới được ghi và xếp nhãn ra sao. Trong lúc nhập, Ví gợi
 * ý nhãn và nói rõ vì sao (đã từng gán cho người này, nội dung, khung giờ, khoản lặp hằng tháng, ngày lương…). Người dùng
 * đổi nhãn thì lần sau Ví gợi ý theo lựa chọn đó. Không có tiền thật nào được chuyển.
 * Khoản chuyển lệch hẳn thói quen (tài khoản mới, lớn bất thường, giữa đêm…) thì Ví hỏi nhanh vài câu trước khi xác nhận;
 * thấy dấu hiệu lừa thì đưa cảnh báo đúng kịch bản và chờ 30 giây mới cho "Vẫn chuyển" (ADR-026).
 */

const TIMES = [
  { at: '', label: 'Bây giờ' },
  { at: '07:30', label: '7:30 sáng' },
  { at: '12:15', label: '12:15 trưa' },
  { at: '15:00', label: '15:00 chiều' },
  { at: '19:30', label: '19:30 tối' },
  { at: '22:30', label: '22:30 đêm' },
];
/** Tình huống mẫu: một khoản chuyển giống các vụ giả danh công an, để xem Ví hỏi chuyện. */
const SUSPICIOUS = { name: 'NGUYEN VAN HUNG', bankCode: 'MB', account: '0912345678', amount: '15000000', note: 'nop tien xac minh', at: '22:30' };
const PURPOSES: { key: ScamPurpose; text: string }[] = [
  { key: 'family', text: 'Người thân, bạn bè nhờ' },
  { key: 'shopping', text: 'Mua hàng, đặt cọc' },
  { key: 'invest', text: 'Đầu tư, kiếm thêm' },
  { key: 'job', text: 'Việc làm, làm nhiệm vụ' },
  { key: 'authority', text: 'Cơ quan nhà nước yêu cầu' },
  { key: 'account', text: 'Hoàn tiền, mở khoá tài khoản' },
  { key: 'other', text: 'Việc khác' },
];
const QUICK = [50_000, 100_000, 200_000, 500_000];
const KIND_ICON: Record<LabelSignalKind, string> = {
  counterparty: 'users',
  note: 'edit',
  name: 'tag',
  time: 'clock',
  recurring: 'refresh',
  payday: 'calendar',
  split: 'transfer',
  llm: 'star',
  default: 'more-horizontal',
};
const CONF = {
  high: { text: 'Chắc chắn', cls: 'bg-success/10 text-successink' },
  medium: { text: 'Khá chắc', cls: 'bg-gold/25 text-goldink' },
  low: { text: 'Chưa chắc', cls: 'bg-well text-body' },
} as const;

/** Khoản nhận mẫu để xem Ví xếp nhãn khoản thu. */
const INCOMING = [
  { title: 'Lương về', name: 'CONG TY TNHH SAO VIET', bankCode: 'ACB', account: '0071002468', amount: 15_000_000, note: 'Luong thang 11' },
  { title: 'Bạn trả tiền cơm', name: 'TRAN THI MAI', bankCode: 'VCB', account: '1903001234', amount: 45_000, note: 'tra tien com' },
  { title: 'Sàn hoàn tiền', name: 'SHOPEE', bankCode: 'VCB', account: '0491000000', amount: 129_000, note: '' },
  { title: 'Mẹ lì xì', name: 'NGUYEN THI HOA', bankCode: 'VBA', account: '1507007788', amount: 500_000, note: 'li xi' },
];

const upperNoMark = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase();

interface Form {
  name: string;
  bankCode: string;
  account: string;
  amount: string;
  note: string;
  at: string;
}
const SAVED_ACCOUNTS = 'vi.transfer.accounts';
const accountKey = (bankCode: string, last4: string, name: string) => `${bankCode}|${last4}|${name.toUpperCase()}`;
/** Số tài khoản đủ chỉ lưu trên máy này (máy chủ chỉ giữ 4 số cuối), để chọn lại người nhận gần đây khỏi gõ lại. */
function rememberAccount(bankCode: string, account: string, name: string) {
  try {
    const m = JSON.parse(localStorage.getItem(SAVED_ACCOUNTS) ?? '{}') as Record<string, string>;
    m[accountKey(bankCode, account.slice(-4), name)] = cleanAccount(account);
    localStorage.setItem(SAVED_ACCOUNTS, JSON.stringify(m));
  } catch {
    /* bộ nhớ trình duyệt đầy hoặc bị chặn: bỏ qua */
  }
}
function rememberedAccount(bankCode: string, last4: string, name: string): string | null {
  try {
    const v = (JSON.parse(localStorage.getItem(SAVED_ACCOUNTS) ?? '{}') as Record<string, string>)[accountKey(bankCode, last4, name)];
    return v && ACCOUNT_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

const EMPTY: Form = { name: '', bankCode: 'VCB', account: '', amount: '', note: '', at: '' };

export function Transfer() {
  const { refresh } = useApp();
  const [dir, setDir] = useState<TransferDirection>('out');
  const [banks, setBanks] = useState<BankInfo[]>([]);
  const [recent, setRecent] = useState<TransfersRecentResponse | null>(null);
  const [f, setF] = useState<Form>(EMPTY);
  const [sug, setSug] = useState<TransferSuggestResponse | null>(null);
  const [label, setLabel] = useState<TransferLabelKey | null>(null);
  const [step, setStep] = useState<'form' | 'review' | 'done' | 'kept'>('form');
  /** Kết quả bước Ví hỏi nhanh (khoản lệch thói quen). */
  const [check, setCheck] = useState<TransferCheckResponse | null>(null);
  const [purpose, setPurpose] = useState<ScamPurpose | null>(null);
  /** Đếm ngược trước khi bấm được "Vẫn chuyển". */
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Server hỏi lại vì vừa có lệnh giống hệt (409 possible_duplicate). */
  const [dup, setDup] = useState<string | null>(null);
  const [done, setDone] = useState<TransferCreateResponse | null>(null);
  /** Khoản này trả cho cả nhóm: xong thì mở bước chia tiền. */
  const [forGroup, setForGroup] = useState(false);
  const reqId = useRef(0);
  /** Chọn người nhận gần đây mà máy này chưa nhớ đủ số: nhắc nhập đủ, kèm 4 số cuối để đối chiếu. */
  const [needTail, setNeedTail] = useState<string | null>(null);
  const accountRef = useRef<HTMLInputElement>(null);

  const loadRecent = () => void api.transfersRecent().then(setRecent).catch(() => setRecent(null));
  useEffect(() => {
    void api.banks().then((b) => setBanks(b.banks)).catch(() => setBanks([]));
    loadRecent();
  }, []);

  const amount = Number(f.amount || 0);
  const ready = f.name.trim().length > 0 && ACCOUNT_RE.test(f.account) && amount > 0;
  const body = useMemo(
    () => ({ direction: dir, counterparty: { name: f.name.trim(), bankCode: f.bankCode, account: f.account }, amount, note: f.note.trim(), ...(f.at ? { at: f.at } : {}) }),
    [dir, f, amount],
  );

  // Đổi thông tin lệnh thì câu trả lời cũ không còn đúng.
  useEffect(() => {
    setCheck(null);
    setWait(0);
  }, [body]);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // Gợi ý nhãn cập nhật khi nhập (chờ 350 ms sau lần gõ cuối).
  useEffect(() => {
    if (!ready) {
      setSug(null);
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(() => {
      api
        .transferSuggest(body)
        .then((r) => {
          if (id !== reqId.current) return;
          setSug(r);
          setLabel(r.suggestion.label);
        })
        .catch(() => id === reqId.current && setSug(null));
    }, 350);
    return () => clearTimeout(t);
  }, [body, ready]);

  const switchDir = (d: TransferDirection) => {
    setDir(d);
    setF(EMPTY);
    setNeedTail(null);
    setSug(null);
    setLabel(null);
    setError(null);
  };

  const submit = async (confirmDuplicate = false) => {
    if (!sug || !label || busy) return;
    setBusy(true);
    setError(null);
    setDup(null);
    try {
      const r = await api.transfer({
        ...body,
        label,
        suggested_label: sug.suggestion.label,
        ...(confirmDuplicate ? { confirm_duplicate: true } : {}),
        ...(check ? { risk_checked: true } : {}),
      });
      if (dir === 'out') rememberAccount(f.bankCode, f.account, f.name.trim());
      setDone(r);
      setStep('done');
      loadRecent();
      void refresh();
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 409 && !check && sug.risk.level === 'hold') setError(e.message);
      else if (e instanceof ApiRequestError && e.status === 409 && !confirmDuplicate) setDup(e.message);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setStep('form');
    setF(EMPTY);
    setNeedTail(null);
    setSug(null);
    setLabel(null);
    setDone(null);
    setForGroup(false);
    setCheck(null);
    setPurpose(null);
    setWait(0);
  };

  const ask = async (answers: TransferCheckRequest['answers']) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.transferCheck({ ...body, answers });
      setCheck(r);
      setPurpose(answers.purpose);
      setWait(r.holdSeconds);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'kept') {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Đã dừng lệnh" onBack={reset} />
        <div className="flex flex-1 flex-col items-center overflow-y-auto px-5 pb-10 pt-8 text-center">
          <Vi mood="calm" size={112} />
          <p className="mt-4 text-[14px] font-semibold text-body">Bạn đã giữ lại</p>
          <p className="num mt-1 text-[30px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(amount)}</p>
          <p className="mt-3 max-w-[300px] text-[14px] leading-relaxed text-body">
            Lệnh chưa được ghi. Nếu đã lỡ chuyển ở nơi khác, báo ngay cho ngân hàng hoặc ví của bạn để được hỗ trợ chặn tiền càng sớm càng tốt.
          </p>
          <button onClick={reset} className="press mt-6 min-h-[48px] w-full max-w-[320px] rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent">
            Về trang chuyển tiền
          </button>
        </div>
      </div>
    );
  }

  if (step === 'done' && done) {
    const t = done.transfer;
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={t.direction === 'out' ? 'Đã chuyển' : 'Đã ghi khoản nhận'} onBack={reset} />
        <div className="flex flex-1 flex-col items-center overflow-y-auto px-5 pb-10 pt-8 text-center">
          <span className="ico-pop grid h-16 w-16 place-items-center rounded-full bg-mintsoft text-mintink">
            <Icon name="check" size={32} duo={false} />
          </span>
          <p className="num mt-4 text-[28px] font-extrabold tracking-[-0.02em] text-heading">
            {t.direction === 'out' ? '−' : '+'}
            {formatVND(t.amount)}
          </p>
          <p className="mt-1 text-[14px] text-body">
            {t.direction === 'out' ? 'tới' : 'từ'} {t.counterpartyKey}
          </p>
          <div className="mt-5 w-full max-w-[320px] rounded-panel bg-white p-4 text-left shadow-panel">
            <p className="text-[12.5px] font-semibold text-body">Đã ghi vào sổ với nhãn</p>
            <p className="mt-1 inline-flex rounded-full bg-blush px-3 py-1 text-[15px] font-bold text-primary">{t.labelText}</p>
            {done.remembered && (
              <p className="mt-3 flex gap-2 text-[13.5px] leading-snug text-heading">
                <Icon name="star" size={16} className="mt-0.5 text-primary" duo={false} /> {done.remembered}
              </p>
            )}
            {done.splitMatch && done.splitMatch.decision !== 'none' && (
              <p className="mt-3 rounded-well bg-mintsoft px-3 py-2 text-[13px] font-semibold leading-snug text-mintink">
                {done.splitMatch.decision === 'auto'
                  ? `Đã đánh dấu ${done.splitMatch.memberName} ${done.splitMatch.status === 'paid' ? 'trả đủ' : 'trả một phần'} cho "${done.splitMatch.splitTitle}".`
                  : `Có thể là ${done.splitMatch.memberName} trả cho "${done.splitMatch.splitTitle}": vào Chia tiền nhóm để xác nhận.`}
              </p>
            )}
            {done.alert && (
              <p role="status" className="num mt-3 rounded-well bg-warning/15 px-3 py-2 text-[13px] font-semibold leading-snug text-warnink">
                {done.alert.message}
              </p>
            )}
          </div>
          <div className="mt-6 flex w-full max-w-[320px] flex-col gap-2">
            {t.direction === 'out' && (
              <button
                onClick={() => navigate(`/splits?new=1&tx=${t.id}&total=${t.amount}&title=${encodeURIComponent(t.note || t.counterpartyKey.split(' · ')[0] || '')}`)}
                className={`press inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-well text-[15px] font-bold ${
                  forGroup ? 'bg-primary text-white shadow-cta hover:bg-accent' : 'border border-line bg-white text-heading hover:border-primary/40 hover:text-primary'
                }`}
              >
                <Icon name="users" size={18} duo={false} /> Chia khoản này cho nhóm
              </button>
            )}
            <button onClick={reset} className="press min-h-[48px] rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent">
              Giao dịch mới
            </button>
            {t.direction === 'out' && (
              <button onClick={() => navigate('/transactions')} className="min-h-[44px] rounded-well border border-line bg-white text-[14.5px] font-bold text-heading hover:border-primary/40 hover:text-primary">
                Xem lịch sử giao dịch
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (step === 'review' && sug && label) {
    const chosen = sug.options.find((o) => o.label === label)?.labelText ?? label;
    const guard = dir === 'out' && sug.risk.level !== 'none';
    const stop = guard && check?.verdict === 'stop';
    const locked = guard && (!check || wait > 0);
    const purposeText = PURPOSES.find((p) => p.key === purpose)?.text.toLowerCase() ?? 'chưa rõ';
    const sms = check
      ? `sms:?&body=${encodeURIComponent(`Mình sắp chuyển ${formatVND(amount)} cho một tài khoản mới, lý do: ${purposeText}. Ví nhắc là "${check.title}". Bạn gọi lại cho mình trước khi mình chuyển được không?`)}`
      : '';
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Xác nhận" onBack={() => setStep('form')} />
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
          <div className="rounded-panel bg-white p-4 shadow-panel">
            <p className="num text-center text-[30px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(amount)}</p>
            <dl className="mt-3 divide-y divide-line text-[14px]">
              <Row k={dir === 'out' ? 'Tới' : 'Từ'} v={sug.counterpartyKey} />
              {f.note.trim() && <Row k="Nội dung" v={f.note.trim()} />}
              <Row k="Giờ" v={f.at || 'Bây giờ'} />
              <Row k="Nhãn" v={chosen} strong />
            </dl>
          </div>
          {guard && !check && <GuardAsk risk={sug.risk} busy={busy} onSubmit={(a) => void ask(a)} />}
          {guard && check && <GuardResult check={check} sms={sms} onKeep={() => setStep('kept')} />}
          {dir === 'out' && !stop && (
            <label className="flex cursor-pointer items-center gap-3 rounded-panel bg-white p-4 shadow-panel">
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-bold text-heading">Đây là khoản trả cho cả nhóm</span>
                <span className="block text-[12.5px] text-body">Xong sẽ mở bước chia tiền: dán tin nhắn chốt đơn, tạo QR cho từng người.</span>
              </span>
              <input type="checkbox" role="switch" checked={forGroup} onChange={(e) => setForGroup(e.target.checked)} className="h-6 w-6 shrink-0 accent-[#A50064]" />
            </label>
          )}
          {error && (
            <p role="alert" className="rounded-well bg-danger/5 px-3 py-2 text-[13.5px] font-semibold text-dangerink">
              {error}
            </p>
          )}
          {dup && (
            <div role="alertdialog" aria-labelledby="dup-msg" className="rounded-well border border-gold/40 bg-goldsoft px-3 py-3">
              <p id="dup-msg" className="text-[13.5px] font-semibold text-heading">
                {dup}
              </p>
              <div className="mt-2.5 flex gap-2">
                <button onClick={() => setDup(null)} className="press min-h-[44px] flex-1 rounded-well bg-white text-[14px] font-semibold text-body">
                  Không chuyển nữa
                </button>
                <button onClick={() => void submit(true)} disabled={busy} className="press min-h-[44px] flex-1 rounded-well bg-primary text-[14px] font-bold text-white disabled:opacity-50">
                  Vẫn chuyển
                </button>
              </div>
            </div>
          )}
          {!(guard && !check) && (
            <button
              onClick={() => void submit()}
              disabled={busy || !!dup || locked}
              className={`press min-h-[50px] w-full rounded-well text-[16px] font-bold disabled:opacity-50 ${
                stop ? 'border border-line bg-white text-heading hover:border-primary/40' : 'bg-primary text-white shadow-cta hover:bg-accent'
              }`}
            >
              {busy ? 'Đang xử lý…' : stop ? (wait > 0 ? `Vẫn chuyển (chờ ${wait} giây)` : 'Vẫn chuyển') : dir === 'out' ? 'Xác nhận chuyển (mô phỏng)' : 'Ghi khoản nhận'}
            </button>
          )}
          <p className="text-center text-[12px] text-body">Không có tiền thật được chuyển. Khoản này được ghi vào sổ để xem cách Ví xếp nhãn.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Chuyển tiền" onBack={() => goBack(HOME_ROUTE)} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        <p className="flex items-start gap-2 rounded-well bg-well px-3 py-2.5 text-[13.5px] leading-snug text-body">
          <Icon name="shield" size={16} className="mt-0.5 shrink-0 text-primary" />
          <span>
            <span className="font-semibold text-heading">Bản thử, không chuyển tiền thật.</span> Ví chỉ ghi lại khoản này vào sổ chi tiêu để bạn xem Ví gợi ý mục chi.
          </span>
        </p>
        <div role="radiogroup" aria-label="Chuyển đi hay nhận về" className="grid grid-cols-2 gap-1 rounded-well bg-well p-1">
          {(['out', 'in'] as const).map((d) => (
            <button
              key={d}
              role="radio"
              aria-checked={dir === d}
              onClick={() => switchDir(d)}
              className={`min-h-[38px] rounded-[9px] text-[14px] font-bold transition-colors ${dir === d ? 'bg-white text-primary shadow-panel' : 'text-body hover:text-heading'}`}
            >
              {d === 'out' ? 'Chuyển đi' : 'Nhận tiền (ví dụ để thử)'}
            </button>
          ))}
        </div>

        {dir === 'out' && recent && recent.recipients.length > 0 && (
          <section aria-labelledby="rcp-h">
            <h2 id="rcp-h" className="px-1 text-[13px] font-bold text-body">
              Người nhận quen
            </h2>
            <div className="scroll-fade-x no-scrollbar -mx-4 mt-1.5 flex gap-2 overflow-x-auto px-4 pb-1">
              {recent.recipients.map((r) => (
                <button
                  key={r.counterpartyKey}
                  onClick={() => {
                    // Máy chủ chỉ giữ 4 số cuối; số đủ chỉ có khi chính máy này đã chuyển cho người đó
                    const full = rememberedAccount(r.bankCode, r.last4, r.name);
                    setF((x) => ({ ...x, name: r.name, bankCode: r.bankCode, account: full ?? '' }));
                    setNeedTail(full ? null : r.last4);
                    if (!full) setTimeout(() => accountRef.current?.focus(), 0);
                  }}
                  className="press flex min-w-[148px] flex-col items-start rounded-panel bg-white px-3 py-2.5 text-left shadow-panel hover:border-primary/40"
                >
                  <span className="max-w-[140px] truncate text-[13.5px] font-bold text-heading">{r.name}</span>
                  <span className="num whitespace-nowrap text-[12px] text-body">
                    {r.bankShort} ··{r.last4}
                  </span>
                  <span className="mt-1 rounded-full bg-blush px-2 py-0.5 text-[12px] font-bold text-primary">{r.lastLabelText}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {dir === 'out' && (
          <button
            type="button"
            onClick={() => setF(SUSPICIOUS)}
            className="press flex w-full items-center gap-3 rounded-panel border border-gold/40 bg-goldsoft px-4 py-3 text-left"
          >
            <Icon name="shield" size={20} className="shrink-0 text-goldink" duo={false} />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold text-heading">Thử một khoản chuyển đáng ngờ</span>
              <span className="block text-[12.5px] leading-snug text-body">15 triệu tới tài khoản lạ lúc 22:30, xem Ví hỏi chuyện ra sao.</span>
            </span>
            <Icon name="chevron-right" size={18} className="shrink-0 text-body" duo={false} />
          </button>
        )}

        {dir === 'in' && (
          <section aria-labelledby="in-h">
            <h2 id="in-h" className="px-1 text-[13px] font-bold text-body">
              Chọn một khoản nhận mẫu
            </h2>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {INCOMING.map((x) => (
                <button
                  key={x.title}
                  onClick={() => {
                    setF({ name: x.name, bankCode: x.bankCode, account: x.account, amount: String(x.amount), note: x.note, at: '' });
                    setNeedTail(null);
                  }}
                  className="press rounded-panel bg-white p-3 text-left shadow-panel hover:border-primary/40"
                >
                  <span className="block text-[13.5px] font-bold text-heading">{x.title}</span>
                  <span className="num block text-[12.5px] text-body">+{formatVND(x.amount)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-3 rounded-panel bg-white p-4 shadow-panel" aria-label={dir === 'out' ? 'Thông tin người nhận' : 'Thông tin người gửi'}>
          <div className="grid grid-cols-[1fr_1.2fr] gap-2">
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Ngân hàng</span>
              <select
                value={f.bankCode}
                onChange={(e) => setF((x) => ({ ...x, bankCode: e.target.value }))}
                className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-2 text-[14.5px] text-heading focus:border-primary focus:outline-none"
              >
                {banks.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.shortName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[12.5px] font-semibold text-body">Số tài khoản</span>
              <input
                ref={accountRef}
                inputMode="numeric"
                autoComplete="off"
                value={f.account}
                onChange={(e) => setF((x) => ({ ...x, account: e.target.value.replace(/\D/g, '').slice(0, ACCOUNT_MAX) }))}
                placeholder={needTail ? `Nhập đủ số, đuôi ${needTail}` : '8 đến 18 chữ số'}
                className="num mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">{dir === 'out' ? 'Tên người nhận' : 'Tên người gửi'}</span>
            <input
              value={f.name}
              onChange={(e) => setF((x) => ({ ...x, name: upperNoMark(e.target.value).slice(0, 60) }))}
              placeholder="VD: TRAN THI MAI"
              className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] font-semibold tracking-wide text-heading focus:border-primary focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">Số tiền</span>
            <input
              inputMode="numeric"
              value={f.amount ? Number(f.amount).toLocaleString('vi-VN') : ''}
              onChange={(e) => setF((x) => ({ ...x, amount: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
              placeholder="0"
              className="num mt-1 min-h-[48px] w-full rounded-well border border-line bg-white px-3 text-[20px] font-extrabold text-heading focus:border-primary focus:outline-none"
            />
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setF((x) => ({ ...x, amount: String(q) }))}
                  className="num min-h-[36px] rounded-full bg-well px-3 py-1 text-[13px] font-semibold text-heading hover:bg-blush hover:text-primary"
                >
                  {formatVND(q)}
                </button>
              ))}
            </span>
          </label>
          <label className="block">
            <span className="text-[12.5px] font-semibold text-body">Nội dung (không bắt buộc)</span>
            <input
              value={f.note}
              onChange={(e) => setF((x) => ({ ...x, note: e.target.value.slice(0, 120) }))}
              placeholder={dir === 'out' ? 'VD: tien phong, gop com trua' : 'VD: tra tien com'}
              className="mt-1 min-h-[44px] w-full rounded-well border border-line bg-white px-3 text-[15px] text-heading focus:border-primary focus:outline-none"
            />
          </label>
          {dir === 'out' && (
            <div>
              <span className="text-[12.5px] font-semibold text-body">Giờ chuyển (để thử gợi ý theo buổi trong ngày)</span>
              <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Giờ chuyển">
                {TIMES.map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    role="radio"
                    aria-checked={f.at === t.at}
                    onClick={() => setF((x) => ({ ...x, at: t.at }))}
                    className={`min-h-[36px] rounded-full px-3 py-1 text-[13px] font-semibold ${f.at === t.at ? 'bg-primary text-white' : 'bg-well text-heading hover:bg-blush hover:text-primary'}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {sug && label && <SuggestionCard sug={sug} label={label} onPick={setLabel} dir={dir} />}

        <button
          onClick={() => setStep('review')}
          disabled={!sug || !label}
          className="press min-h-[50px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
        >
          {amount > 0 ? `${dir === 'out' ? 'Chuyển' : 'Ghi khoản nhận'} ${formatVND(amount)}` : 'Tiếp tục'}
        </button>

        {recent && recent.recent.length > 0 && (
          <section aria-labelledby="hist-h">
            <h2 id="hist-h" className="px-1 text-[13px] font-bold text-body">
              Chuyển, nhận mới nhất
            </h2>
            <ul className="mt-1.5 divide-y divide-line rounded-panel bg-white shadow-panel">
              {recent.recent.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1">
                    {/* Tên một dòng, ngân hàng + số tài khoản xuống dòng dưới để không bị cắt cạnh số tiền */}
                    <span className="block truncate text-[13.5px] font-semibold text-heading">{t.counterpartyKey.split(' · ')[0]}</span>
                    <span className="num block truncate text-[12px] text-body">
                      {t.counterpartyKey.split(' · ').slice(1).join(' · ').replace(/(?:\s*•){2,}\s*/g, ' ··')}
                      {t.counterpartyKey.includes(' · ') ? ' · ' : ''}
                      {t.date.slice(8, 10)}/{t.date.slice(5, 7)} · {t.labelText}
                    </span>
                  </span>
                  <span className={`num shrink-0 text-[14px] font-bold ${t.direction === 'in' ? 'text-successink' : 'text-heading'}`}>
                    {t.direction === 'in' ? '+' : '−'}
                    {formatVND(t.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="px-1 text-[12px] leading-relaxed text-body">
          Bản mô phỏng: không có tiền thật được chuyển. Khoản xác nhận được ghi vào sổ (chỉ lưu 4 số cuối tài khoản) để xem cách Ví xếp nhãn và nhớ lựa chọn
          của bạn.
        </p>
      </div>
    </div>
  );
}

function Row({ k, v, strong = false }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-body">{k}</dt>
      <dd className={`min-w-0 text-right ${strong ? 'font-bold text-primary' : 'font-semibold text-heading'}`}>{v}</dd>
    </div>
  );
}

function SuggestionCard({ sug, label, onPick, dir }: { sug: TransferSuggestResponse; label: TransferLabelKey; onPick: (l: TransferLabelKey) => void; dir: TransferDirection }) {
  const s = sug.suggestion;
  const conf = CONF[s.confidence];
  const changed = label !== s.label;
  return (
    <section className="rise-in rounded-panel bg-white p-4 shadow-panel" style={{ '--i': 0 } as CSSProperties} aria-labelledby="sug-h" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <h2 id="sug-h" className="text-[13px] font-bold text-body">
          Ví gợi ý nhãn
        </h2>
        <span className={`rounded-full px-2 py-0.5 text-[12px] font-bold ${conf.cls}`}>{conf.text}</span>
      </div>
      <p className="mt-1 text-[20px] font-extrabold text-heading">{s.labelText}</p>
      <ul className="mt-2 space-y-1.5">
        {s.signals.map((x, i) => (
          <li key={i} className={`flex gap-2 text-[13px] leading-snug ${x.label === s.label ? 'text-heading' : 'text-body'}`}>
            <Icon name={KIND_ICON[x.kind]} size={16} className={`mt-0.5 ${x.label === s.label ? 'text-primary' : 'text-body'}`} duo={false} />
            <span className="num">
              {x.reason}
              {x.label !== s.label && <span className="font-semibold"> → {x.labelText}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] font-semibold text-body">{dir === 'out' ? 'Mục chi' : 'Nhãn khoản thu'}</p>
      <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Chọn nhãn">
        {sug.options.map((o) => (
          <button
            key={o.label}
            role="radio"
            aria-checked={label === o.label}
            onClick={() => onPick(o.label)}
            className={`min-h-[36px] rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors ${
              label === o.label ? 'bg-primary text-white' : o.label === s.label ? 'bg-blush text-primary' : 'bg-well text-heading hover:bg-blush hover:text-primary'
            }`}
          >
            {o.labelText}
          </button>
        ))}
      </div>
      {changed && <p className="mt-2 text-[12.5px] text-body">Bạn chọn khác gợi ý: Ví sẽ nhớ cho lần sau với người này.</p>}
      {sug.history && (
        <p className="num mt-2 text-[12px] text-body">
          Lần gần nhất: {sug.history.lastDate.slice(8, 10)}/{sug.history.lastDate.slice(5, 7)} · {sug.history.lastLabel} · {sug.history.count} lần
        </p>
      )}
    </section>
  );
}

/** Ví hỏi nhanh: lý do lệch thói quen (code tính) và 3 câu hỏi. */
function GuardAsk({ risk, busy, onSubmit }: { risk: TransferRisk; busy: boolean; onSubmit: (a: TransferCheckRequest['answers']) => void }) {
  const [purpose, setPurpose] = useState<ScamPurpose | null>(null);
  const [guided, setGuided] = useState<boolean | null>(null);
  const [secret, setSecret] = useState<boolean | null>(null);
  const [text, setText] = useState('');
  const ready = purpose !== null && guided !== null && secret !== null;
  return (
    <section className="rise-in rounded-panel border border-gold/40 bg-goldsoft p-4" style={{ '--i': 0 } as CSSProperties} aria-labelledby="guard-h">
      <div className="flex items-center gap-3">
        <Vi mood="worried" size={64} />
        <div className="min-w-0">
          <h2 id="guard-h" className="text-[16px] font-extrabold leading-snug text-heading">
            Khoản này khác hẳn cách bạn thường chuyển
          </h2>
          <p className="mt-0.5 text-[13px] text-body">Trả lời nhanh 3 câu để Ví xem giúp nhé.</p>
        </div>
      </div>
      <ul className="mt-3 space-y-1.5">
        {risk.reasons.map((r) => (
          <li key={r.kind} className="num flex gap-2 text-[13px] leading-snug text-heading">
            <Icon name={r.kind === 'late' ? 'clock' : r.kind === 'note' ? 'edit' : r.kind === 'new_recipient' ? 'users' : 'trend'} size={16} className="mt-0.5 shrink-0 text-goldink" duo={false} />
            {r.text}
          </li>
        ))}
      </ul>
      <fieldset className="mt-4">
        <legend className="text-[13.5px] font-bold text-heading">Khoản này để làm gì?</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {PURPOSES.map((p) => (
            <Chip key={p.key} on={purpose === p.key} onClick={() => setPurpose(p.key)}>
              {p.text}
            </Chip>
          ))}
        </div>
      </fieldset>
      <YesNo label="Có ai đang hướng dẫn bạn chuyển qua điện thoại hay tin nhắn không?" value={guided} onChange={setGuided} />
      <YesNo label="Họ có dặn bạn đừng kể với ai không?" value={secret} onChange={setSecret} />
      <label className="mt-4 block">
        <span className="text-[13.5px] font-bold text-heading">Kể thêm (không bắt buộc)</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 300))}
          rows={2}
          placeholder="VD: bên công an gọi bảo nộp tiền để xác minh"
          className="mt-1.5 w-full resize-none rounded-well border border-line bg-white px-3 py-2 text-[14.5px] text-heading focus:border-primary focus:outline-none"
        />
      </label>
      <button
        onClick={() => ready && onSubmit({ purpose: purpose!, guided: guided!, secret: secret!, ...(text.trim() ? { text: text.trim() } : {}) })}
        disabled={!ready || busy}
        className="press mt-3 min-h-[48px] w-full rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
      >
        {busy ? 'Ví đang xem…' : 'Gửi câu trả lời'}
      </button>
    </section>
  );
}

/** Kết quả: cảnh báo đúng kịch bản, việc nên làm ngay, nút dừng lệnh là nút chính. */
function GuardResult({ check, sms, onKeep }: { check: TransferCheckResponse; sms: string; onKeep: () => void }) {
  const stop = check.verdict === 'stop';
  return (
    <section
      role={stop ? 'alert' : 'status'}
      className={`rise-in rounded-panel p-4 ${stop ? 'border border-danger/30 bg-danger/5' : 'bg-mintsoft'}`}
      style={{ '--i': 0 } as CSSProperties}
    >
      <div className="flex items-center gap-3">
        <Vi mood={stop ? 'stressed' : 'calm'} size={64} />
        <h2 className={`min-w-0 text-[17px] font-extrabold leading-snug ${stop ? 'text-dangerink' : 'text-mintink'}`}>{check.title}</h2>
      </div>
      <p className="mt-3 text-[14px] leading-relaxed text-heading">{check.why}</p>
      <p className="mt-2 flex gap-2 rounded-well bg-white px-3 py-2.5 text-[14px] font-semibold leading-snug text-heading">
        <Icon name="shield" size={18} className="mt-0.5 shrink-0 text-primary" duo={false} />
        {check.action}
      </p>
      {stop && (
        <div className="mt-3 flex flex-col gap-2">
          <button onClick={onKeep} className="press min-h-[50px] rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent">
            Không chuyển nữa
          </button>
          <a
            href={sms}
            className="press inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-well border border-line bg-white text-[14.5px] font-bold text-heading hover:border-primary/40 hover:text-primary"
          >
            <Icon name="send" size={17} duo={false} /> Nhắn người thân xem giúp
          </a>
          <p className="text-center text-[12px] text-body">Tin nhắn chỉ có số tiền và lý do, không kèm lịch sử chi tiêu của bạn.</p>
        </div>
      )}
    </section>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-[36px] rounded-full px-3 text-[13px] font-semibold transition-colors ${on ? 'bg-primary text-white' : 'bg-white text-heading hover:bg-blush hover:text-primary'}`}
    >
      {children}
    </button>
  );
}

function YesNo({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <fieldset className="mt-4">
      <legend className="text-[13.5px] font-bold leading-snug text-heading">{label}</legend>
      <div className="mt-1.5 flex gap-1.5">
        <Chip on={value === true} onClick={() => onChange(true)}>
          Có
        </Chip>
        <Chip on={value === false} onClick={() => onChange(false)}>
          Không
        </Chip>
      </div>
    </fieldset>
  );
}
