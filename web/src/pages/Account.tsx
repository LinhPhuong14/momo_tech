import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { MeResponse } from '@app/shared';
import { api, ApiRequestError } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { navigate } from '../router';
import { clearSession } from '../session';

const field =
  'mt-1 block min-h-[48px] w-full rounded-well border border-line bg-canvas px-4 text-base text-heading outline-none transition-colors placeholder:text-body/60 focus:border-primary aria-[invalid=true]:border-danger';
const label = 'block text-[13px] font-semibold text-body';
const primaryBtn =
  'press inline-flex min-h-[48px] w-full items-center justify-center rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:bg-well disabled:text-body/70 disabled:shadow-none';

/** /settings/account: hồ sơ, đổi mật khẩu, xoá tài khoản. Tài khoản bản thử chỉ đổi tên và khôi phục dữ liệu mẫu. */
export function Account() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setMe(await api.me());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Tài khoản" back="/settings" />
      {!me ? (
        <LoadState error={error} onRetry={() => void load()} what="tài khoản" />
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-10 pt-4">
          <Profile me={me} onSaved={setMe} />
          {me.demo ? <DemoNote /> : <Password />}
          {!me.demo && <DeleteAccount />}
        </div>
      )}
    </div>
  );
}

function Card({ title, id, children, tone = 'plain' }: { title: string; id: string; children: ReactNode; tone?: 'plain' | 'danger' }) {
  return (
    <section
      aria-labelledby={id}
      className={`rise-in rounded-panel border bg-white p-4 shadow-panel ${tone === 'danger' ? 'border-danger/30' : 'border-line'}`}
    >
      <h2 id={id} className={`text-[16px] font-bold ${tone === 'danger' ? 'text-dangerink' : ''}`}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Profile({ me, onSaved }: { me: MeResponse; onSaved: (m: MeResponse) => void }) {
  const { updateUser, toast } = useApp();
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = name.trim() !== me.name;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setErr('Vui lòng nhập tên');
    setBusy(true);
    setErr(null);
    try {
      const m = await api.updateMe(name.trim());
      onSaved(m);
      setName(m.name);
      updateUser({ id: m.id, name: m.name, email: m.email });
      toast('Đã lưu tên mới', 'ok');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Hồ sơ" id="profile-h">
      <form onSubmit={save} className="mt-3 space-y-3" noValidate>
        <label className={label}>
          Tên hiển thị
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" aria-invalid={!!err} className={field} />
        </label>
        <div>
          <p className={label}>Email</p>
          <p className="mt-1 flex min-h-[48px] items-center rounded-well bg-well px-4 text-base text-heading">{me.email}</p>
        </div>
        {err && (
          <p role="alert" className="text-[14px] font-semibold text-danger">
            {err}
          </p>
        )}
        <button disabled={!dirty || busy} className={primaryBtn}>
          {busy ? 'Đang lưu…' : 'Lưu tên'}
        </button>
      </form>
    </Card>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, invalid }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        className={`${field} pr-20`}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        className="absolute right-1.5 top-1/2 min-h-[40px] -translate-y-1/2 rounded-[10px] px-3 text-[13px] font-bold text-primary hover:bg-blush"
      >
        {show ? 'Ẩn' : 'Hiện'}
      </button>
    </div>
  );
}

function Password() {
  const { toast } = useApp();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field: 'cur' | 'next' | null; msg: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!cur) return setErr({ field: 'cur', msg: 'Nhập mật khẩu hiện tại' });
    if (next.length < 6) return setErr({ field: 'next', msg: 'Mật khẩu mới tối thiểu 6 ký tự' });
    if (next === cur) return setErr({ field: 'next', msg: 'Mật khẩu mới phải khác mật khẩu hiện tại' });
    setBusy(true);
    setErr(null);
    try {
      await api.changePassword({ current_password: cur, new_password: next });
      setCur('');
      setNext('');
      toast('Đã đổi mật khẩu', 'ok');
    } catch (x) {
      const wrong = x instanceof ApiRequestError && x.message === 'Mật khẩu hiện tại không đúng';
      setErr({ field: wrong ? 'cur' : null, msg: (x as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Đổi mật khẩu" id="pw-h">
      <form onSubmit={submit} className="mt-3 space-y-3" noValidate>
        <div>
          <label htmlFor="pw-cur" className={label}>
            Mật khẩu hiện tại
          </label>
          <PasswordInput id="pw-cur" value={cur} onChange={setCur} autoComplete="current-password" invalid={err?.field === 'cur'} />
        </div>
        <div>
          <label htmlFor="pw-new" className={label}>
            Mật khẩu mới <span className="font-normal">(tối thiểu 6 ký tự)</span>
          </label>
          <PasswordInput id="pw-new" value={next} onChange={setNext} autoComplete="new-password" invalid={err?.field === 'next'} />
        </div>
        {err && (
          <p role="alert" className="text-[14px] font-semibold text-danger">
            {err.msg}
          </p>
        )}
        <button disabled={busy || !cur || !next} className={primaryBtn}>
          {busy ? 'Đang đổi…' : 'Đổi mật khẩu'}
        </button>
      </form>
    </Card>
  );
}

function DemoNote() {
  const { refresh, toast } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Tài khoản bản thử" id="demo-h">
      <p className="mt-1.5 text-[14px] leading-relaxed text-body">
        Đây là bản sao riêng của dữ liệu mẫu, không có mật khẩu riêng nên không đổi mật khẩu hay xoá được. Muốn lưu dữ liệu của chính bạn, hãy đăng xuất rồi tạo tài khoản mới.
      </p>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api.reset();
            await refresh();
            toast('Đã đặt lại dữ liệu mẫu, các thay đổi vừa rồi đã được xoá', 'ok');
          } catch (e) {
            toast((e as Error).message, 'warn');
          } finally {
            setBusy(false);
          }
        }}
        className="press mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-well border border-line bg-white text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-60"
      >
        <Icon name="refresh" size={18} /> {busy ? 'Đang đặt lại…' : 'Đặt lại dữ liệu mẫu (xoá thay đổi của bạn)'}
      </button>
    </Card>
  );
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pw) return setErr('Nhập mật khẩu để xác nhận');
    setBusy(true);
    setErr(null);
    try {
      await api.deleteMe(pw);
      clearSession();
      navigate('/', { replace: true });
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card title="Xoá tài khoản" id="del-h" tone="danger">
      <p className="mt-1.5 text-[14px] leading-relaxed text-body">
        Xoá vĩnh viễn tài khoản cùng toàn bộ ngân sách, khoản chi, lịch sử bù phần vượt và huy hiệu chuỗi ngày. Không khôi phục lại được.
      </p>
      {open ? (
        <form onSubmit={submit} className="mt-3 space-y-3" noValidate>
          <div>
            <label htmlFor="del-pw" className={label}>
              Nhập mật khẩu để xác nhận
            </label>
            <PasswordInput id="del-pw" value={pw} onChange={setPw} autoComplete="current-password" invalid={!!err} />
          </div>
          {err && (
            <p role="alert" className="text-[14px] font-semibold text-danger">
              {err}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="min-h-[48px] rounded-well px-4 text-[15px] font-bold text-body hover:bg-well">
              Huỷ
            </button>
            <button disabled={busy || !pw} className="press min-h-[48px] flex-1 rounded-well bg-danger text-[15px] font-bold text-white hover:bg-dangerink disabled:opacity-50">
              {busy ? 'Đang xoá…' : 'Xoá vĩnh viễn'}
            </button>
          </div>
        </form>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="press mt-3 min-h-[44px] w-full rounded-well border border-danger/30 bg-white text-[15px] font-bold text-dangerink hover:bg-danger/5"
        >
          Xoá tài khoản…
        </button>
      )}
    </Card>
  );
}
