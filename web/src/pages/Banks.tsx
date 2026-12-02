import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ACCOUNT_MAX, ACCOUNT_RE, formatVND, type BankInfo, type BankLinkStartResponse, type BanksResponse, type LinkedBank } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { goBack, navigate } from '../router';
import { HOME_ROUTE } from '../app/routes';

/**
 * /banks: liên kết tài khoản ngân hàng (BẢN MÔ PHỎNG). Luồng như thật: chọn ngân hàng → số tài khoản + tên chủ tài khoản →
 * OTP → hiện số dư. Không kết nối ngân hàng nào: OTP và số dư do máy chủ mô phỏng, chỉ lưu 4 số cuối tài khoản.
 */

type Step = { kind: 'list' } | { kind: 'pick' } | { kind: 'form'; bank: BankInfo } | { kind: 'otp'; bank: BankInfo; pending: BankLinkStartResponse; last4: string } | { kind: 'done'; linked: LinkedBank };

/** Tên in trên tài khoản ngân hàng: viết hoa, không dấu. */
const bankName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
    .trim();

/** Ô chữ viết tắt thay cho logo (không dùng logo ngân hàng). */
function BankTile({ name, size = 40 }: { name: string; size?: number }) {
  const text = name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  return (
    <span className="grid shrink-0 place-items-center rounded-well bg-well text-[12px] font-extrabold tracking-wide text-heading ring-1 ring-line" style={{ width: size, height: size }} aria-hidden>
      {text}
    </span>
  );
}

export function Banks() {
  const { user, toast } = useApp();
  const [data, setData] = useState<BanksResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [hidden, setHidden] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.banks());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Rời màn: về nơi vừa đến (tab Ngân hàng, Cài đặt, Tổng quan…), mở thẳng thì về trang chủ
  const leave = () => goBack(HOME_ROUTE);
  const back = () => {
    if (step.kind === 'form') setStep({ kind: 'pick' });
    else if (step.kind === 'otp') setStep({ kind: 'form', bank: step.bank });
    else setStep({ kind: 'list' });
  };

  if (!data)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Liên kết ngân hàng" onBack={leave} />
        <LoadState error={error} onRetry={() => void load()} what="tài khoản liên kết" />
      </div>
    );

  if (step.kind === 'pick')
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Chọn ngân hàng" onBack={back} />
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto bg-white">
          {data.banks.map((b) => (
            <li key={b.code}>
              <button onClick={() => setStep({ kind: 'form', bank: b })} className="press flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-well/70">
                <BankTile name={b.shortName} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-heading">{b.shortName}</span>
                  <span className="block truncate text-[12.5px] text-body">{b.name}</span>
                </span>
                <Icon name="chevron-right" size={18} className="text-body" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  if (step.kind === 'form')
    return (
      <LinkForm
        bank={step.bank}
        defaultHolder={bankName(user?.name ?? '')}
        onBack={back}
        onStarted={(pending, last4) => setStep({ kind: 'otp', bank: step.bank, pending, last4 })}
      />
    );

  if (step.kind === 'otp')
    return (
      <OtpStep
        bank={step.bank}
        pending={step.pending}
        last4={step.last4}
        onBack={back}
        onLinked={async (linked) => {
          await load();
          setStep({ kind: 'done', linked });
        }}
      />
    );

  if (step.kind === 'done')
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Liên kết thành công" onBack={() => setStep({ kind: 'list' })} />
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <span className="ico-pop grid h-16 w-16 place-items-center rounded-full bg-mintsoft text-mintink">
            <Icon name="check" size={32} duo={false} />
          </span>
          <p className="mt-4 text-[18px] font-extrabold text-heading">Đã liên kết {step.linked.shortName}</p>
          <p className="num mt-1 text-[14px] text-body">Tài khoản {step.linked.accountMask}</p>
          <div className="mt-5 w-full max-w-[300px] rounded-panel bg-white p-4 shadow-panel">
            <p className="text-[12.5px] font-semibold text-body">Số dư khả dụng (mô phỏng)</p>
            <p className="num mt-0.5 text-[26px] font-extrabold tracking-[-0.02em] text-heading">{formatVND(step.linked.balance)}</p>
          </div>
          <button onClick={() => setStep({ kind: 'list' })} className="press mt-6 min-h-[48px] w-full max-w-[300px] rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent">
            Xong
          </button>
        </div>
      </div>
    );

  const full = data.linked.length >= data.maxLinks;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Liên kết ngân hàng" onBack={leave} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        <section className="band rise-in rounded-panel p-4 text-white shadow-lift" style={{ '--i': 0 } as CSSProperties} aria-labelledby="total-h">
          <div className="flex items-center justify-between">
            <h2 id="total-h" className="text-[13px] font-semibold text-white/85">
              Tổng số dư ngân hàng đã liên kết
            </h2>
            <button
              onClick={() => setHidden((h) => !h)}
              aria-pressed={hidden}
              className="-my-1 min-h-[36px] rounded-full px-3 py-1 text-[13px] font-semibold text-white/85 hover:bg-white/15"
            >
              {hidden ? 'Hiện số dư' : 'Ẩn số dư'}
            </button>
          </div>
          <p className="num mt-1 text-[28px] font-extrabold tracking-[-0.02em]">{hidden ? '••••••' : formatVND(data.total)}</p>
          <p className="mt-0.5 text-[12.5px] text-white/80">
            {data.linked.length === 0 ? 'Chưa liên kết tài khoản nào' : `${data.linked.length} tài khoản · cập nhật lúc ${new Date(data.linked[0]!.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`}
          </p>
        </section>

        {data.linked.length > 0 && (
          <ul className="rise-in divide-y divide-line rounded-panel bg-white shadow-panel" style={{ '--i': 1 } as CSSProperties} aria-label="Tài khoản đã liên kết">
            {data.linked.map((b) => (
              <LinkedRow
                key={b.id}
                b={b}
                hidden={hidden}
                onUnlink={async () => {
                  try {
                    await api.bankUnlink(b.id);
                    await load();
                    toast(`Đã huỷ liên kết ${b.shortName}`, 'ok');
                  } catch (e) {
                    toast((e as Error).message, 'warn');
                  }
                }}
              />
            ))}
          </ul>
        )}

        <div className="flex gap-2">
          <button
            onClick={() => setStep({ kind: 'pick' })}
            disabled={full}
            className="press inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
          >
            <Icon name="plus" size={18} duo={false} /> Liên kết tài khoản
          </button>
          {data.linked.length > 0 && (
            <button
              onClick={() => void load().then(() => toast('Đã cập nhật số dư', 'ok'))}
              aria-label="Cập nhật số dư"
              className="press grid min-h-[48px] w-12 place-items-center rounded-well border border-line bg-white text-heading hover:border-primary/40 hover:text-primary"
            >
              <Icon name="refresh" size={18} />
            </button>
          )}
        </div>
        <button
          onClick={() => navigate('/transfer')}
          className="press inline-flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-well border border-line bg-white text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary"
        >
          <Icon name="transfer" size={18} /> Chuyển tiền (mô phỏng)
        </button>
        {full && <p className="text-[12.5px] text-body">Đã đủ {data.maxLinks} tài khoản. Huỷ một liên kết để thêm tài khoản khác.</p>}

        <section className="rounded-panel bg-well p-4" aria-labelledby="sim-note">
          <h2 id="sim-note" className="flex items-center gap-2 text-[14px] font-bold text-heading">
            <Icon name="shield" size={18} /> Đây là bản mô phỏng
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-body">
            Đây là bản thử. Ví chưa nối với ngân hàng thật, mã xác nhận và số dư đều là dữ liệu giả. Ví chỉ lưu 4 số cuối tài khoản, không lưu số
            đầy đủ hay mật khẩu. Đừng nhập mật khẩu hay mã xác nhận của ngân hàng thật vào đây.
          </p>
        </section>
      </div>
    </div>
  );
}

function LinkedRow({ b, hidden, onUnlink }: { b: LinkedBank; hidden: boolean; onUnlink: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <BankTile name={b.shortName} size={42} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-heading">{b.shortName}</span>
          <span className="num block text-[12.5px] text-body">{b.accountMask}</span>
        </span>
        <span className="text-right">
          <span className="num block text-[15.5px] font-extrabold text-heading">{hidden ? '••••••' : formatVND(b.balance)}</span>
          <button onClick={() => setConfirm((c) => !c)} className="text-[12px] font-semibold text-body hover:text-dangerink">
            Huỷ liên kết
          </button>
        </span>
      </div>
      {confirm && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-well bg-danger/5 px-3 py-2">
          <span className="text-[13px] text-heading">Huỷ liên kết {b.shortName}?</span>
          <span className="flex gap-1">
            <button onClick={() => setConfirm(false)} className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-body hover:bg-white">
              Không
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onUnlink();
                setBusy(false);
              }}
              className="rounded-full bg-danger px-3 py-1.5 text-[13px] font-bold text-white disabled:opacity-50"
            >
              Huỷ liên kết
            </button>
          </span>
        </div>
      )}
    </li>
  );
}

function LinkForm({ bank, defaultHolder, onBack, onStarted }: { bank: BankInfo; defaultHolder: string; onBack: () => void; onStarted: (p: BankLinkStartResponse, last4: string) => void }) {
  const [account, setAccount] = useState('');
  const [holder, setHolder] = useState(defaultHolder);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = ACCOUNT_RE.test(account) && holder.trim().length > 0 && agree;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`Liên kết ${bank.shortName}`} onBack={onBack} />
      <form
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setBusy(true);
          setError(null);
          try {
            onStarted(await api.bankLinkStart({ bankCode: bank.code, accountNumber: account, holderName: holder }), account.slice(-4));
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="flex items-center gap-3 rounded-panel bg-white p-3 shadow-panel">
          <BankTile name={bank.shortName} size={44} />
          <span className="min-w-0">
            <span className="block text-[15px] font-bold text-heading">{bank.shortName}</span>
            <span className="block truncate text-[12.5px] text-body">{bank.name}</span>
          </span>
        </div>
        <label className="block">
          <span className="text-[13px] font-semibold text-body">Số tài khoản</span>
          <input
            inputMode="numeric"
            autoComplete="off"
            value={account}
            onChange={(e) => setAccount(e.target.value.replace(/\D/g, '').slice(0, ACCOUNT_MAX))}
            placeholder="8 đến 18 chữ số"
            className="num mt-1 min-h-[48px] w-full rounded-well border border-line bg-white px-3 text-[16px] tracking-wide text-heading focus:border-primary focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-[13px] font-semibold text-body">Tên chủ tài khoản</span>
          <input
            value={holder}
            onChange={(e) => setHolder(bankName(e.target.value))}
            className="mt-1 min-h-[48px] w-full rounded-well border border-line bg-white px-3 text-[16px] font-semibold tracking-wide text-heading focus:border-primary focus:outline-none"
          />
          <span className="mt-1 block text-[12px] text-body">Phải trùng tên tài khoản của bạn trong ứng dụng.</span>
        </label>
        <label className="flex items-start gap-2.5 text-[13.5px] leading-snug text-heading">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#A50064]" />
          <span>Tôi hiểu đây là bản mô phỏng: không có ngân hàng thật nào được kết nối, số dư hiển thị là số mô phỏng.</span>
        </label>
        {error && (
          <p role="alert" className="rounded-well bg-danger/5 px-3 py-2 text-[13.5px] font-semibold text-dangerink">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={!valid || busy}
          className="press min-h-[48px] w-full rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
        >
          {busy ? 'Đang gửi mã…' : 'Tiếp tục'}
        </button>
      </form>
    </div>
  );
}

function OtpStep({ bank, pending, last4, onBack, onLinked }: { bank: BankInfo; pending: BankLinkStartResponse; last4: string; onBack: () => void; onLinked: (l: LinkedBank) => Promise<void> }) {
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(pending.expiresInSec);
  const [sms, setSms] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const show = setTimeout(() => setSms(true), 900); // "tin nhắn" mô phỏng tới sau một nhịp
    const tick = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    input.current?.focus();
    return () => {
      clearTimeout(show);
      clearInterval(tick);
    };
  }, []);

  const submit = async (code: string) => {
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onLinked(await api.bankLinkConfirm({ pendingId: pending.pendingId, otp: code }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Nhập mã xác nhận (6 số)" onBack={onBack} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-4">
        {sms && (
          <button
            onClick={() => {
              setOtp(pending.demoOtp);
              void submit(pending.demoOtp);
            }}
            className="rise-in flex w-full items-start gap-3 rounded-panel bg-white p-3 text-left shadow-lift"
            aria-label={`Tin nhắn mô phỏng: mã xác nhận ${pending.demoOtp.split('').join(' ')}. Chạm để điền`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-mintsoft text-mintink">
              <Icon name="chat" size={18} />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-semibold text-body">Tin nhắn mô phỏng · {bank.shortName}</span>
              <span className="num block text-[14px] leading-snug text-heading">
                Mã xác nhận liên kết tài khoản •••• {last4} là <b className="tracking-[0.2em]">{pending.demoOtp}</b>. Chạm để điền.
              </span>
            </span>
          </button>
        )}
        <p className="text-[14px] leading-snug text-heading">
          Nhập mã 6 số {bank.shortName} gửi tới số điện thoại đăng ký tài khoản •••• {last4}.
        </p>
        <input
          ref={input}
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="Mã xác nhận 6 số"
          value={otp}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 6);
            setOtp(v);
            if (v.length === 6) void submit(v);
          }}
          className="num min-h-[56px] w-full rounded-well border border-line bg-white text-center text-[26px] font-extrabold tracking-[0.5em] text-heading focus:border-primary focus:outline-none"
        />
        <p className="num text-center text-[13px] text-body">
          {left > 0 ? `Mã hết hạn sau ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Mã đã hết hạn, quay lại để gửi mã mới.'}
        </p>
        {error && (
          <p role="alert" className="rounded-well bg-danger/5 px-3 py-2 text-[13.5px] font-semibold text-dangerink">
            {error}
          </p>
        )}
        <button
          onClick={() => void submit(otp)}
          disabled={otp.length !== 6 || busy || left === 0}
          className="press min-h-[48px] w-full rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-40 disabled:shadow-none"
        >
          {busy ? 'Đang xác nhận…' : 'Xác nhận'}
        </button>
      </div>
    </div>
  );
}
