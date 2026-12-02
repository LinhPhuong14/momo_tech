import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { api, ApiRequestError, NetworkError } from '../api';
import { HOME_ROUTE } from '../app/routes';
import { AUTH_STAGE_COPY } from '../app/stageCopy';
import { APP_NAME } from '../components/Budget';
import { DeviceStage } from '../components/DeviceStage';
import { Icon } from '../components/Icon';
import { ToastStack, useToasts } from '../components/Toasts';
import { Vi } from '../components/Vi';
import { DEMO_USERS } from '../demo/snapshot';
import { Link, navigate, Redirect, safeRedirect, useLocation } from '../router';
import { getSession } from '../session';

type DemoAccount = keyof typeof DEMO_USERS;
type Mode = 'login' | 'register';
type FieldName = 'name' | 'email' | 'password';
type Errors = Partial<Record<FieldName, string>>;

const FIELDS: FieldName[] = ['name', 'email', 'password'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SERVER_DOWN = 'Có lỗi xảy ra. Thử lại nhé!';

/**
 * /auth: FLOW 1.1–1.3. Tab Đăng nhập / Đăng ký (?tab=register mở thẳng tab đăng ký),
 * bên dưới là tài khoản demo một chạm. Câu chữ lỗi theo bảng Error cases của FLOW.
 */
export function AuthPage() {
  const { query } = useLocation();
  const redirect = safeRedirect(query.get('redirect'), HOME_ROUTE);
  const [mode, setMode] = useState<Mode>(query.get('tab') === 'register' ? 'register' : 'login');
  useEffect(() => {
    document.title = `${mode === 'register' ? 'Đăng ký' : 'Đăng nhập'} | ${APP_NAME}`;
  }, [mode]);
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'form' | DemoAccount | null>(null);
  const { toasts, toast, clear } = useToasts();
  const refs: Record<FieldName, RefObject<HTMLInputElement>> = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };

  if (getSession()) return <Redirect to={redirect} />;

  const showErrors = (e: Errors) => {
    setErrors(e);
    const first = FIELDS.find((f) => e[f]);
    if (first) refs[first].current?.focus();
    return first !== undefined;
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setErrors({});
    clear();
  };

  function validate(): Errors {
    const e: Errors = {};
    if (mode === 'register' && !values.name.trim()) e.name = 'Vui lòng nhập tên';
    if (!EMAIL_RE.test(values.email.trim())) e.email = 'Email không hợp lệ';
    if (mode === 'register' && values.password.length < 6) e.password = 'Mật khẩu tối thiểu 6 ký tự';
    else if (mode === 'register' && new TextEncoder().encode(values.password).length > 72) e.password = 'Mật khẩu quá dài, tối đa 72 ký tự không dấu';
    if (mode === 'login' && !values.password) e.password = 'Vui lòng nhập mật khẩu';
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy || showErrors(validate())) return;
    setBusy('form');
    clear();
    const email = values.email.trim();
    try {
      if (mode === 'register') {
        await api.register({ name: values.name.trim(), email, password: values.password });
        navigate('/onboarding', { replace: true }); // người dùng mới chưa có ngân sách
      } else {
        const r = await api.login({ email, password: values.password });
        navigate(r.has_budget === false ? '/onboarding' : redirect, { replace: true });
      }
    } catch (x) {
      setBusy(null);
      if (!(x instanceof ApiRequestError)) return toast(x instanceof NetworkError ? SERVER_DOWN : (x as Error).message, 'warn');
      if (x.status === 400 && showErrors(x.fields as Errors)) return;
      if (x.status === 409) return toast(x.message, 'warn', { label: 'Đăng nhập', onClick: () => switchMode('login') });
      // 401: máy chủ không nói email có hay chưa (chống dò email), nên gợi ý cả hai hướng
      if (x.status === 401 && mode === 'login') return toast(x.message, 'warn', { label: 'Tạo tài khoản', onClick: () => switchMode('register') });
      toast(x.message, 'warn'); // 429 thử quá nhiều lần
    }
  }

  async function pickDemo(account: DemoAccount) {
    if (busy) return;
    setBusy(account);
    clear();
    try {
      // Bản sao riêng để giám khảo không phá dữ liệu của nhau; DEMO_MODE tắt clone thì dùng tài khoản chung.
      await api.demoClone(account, true).catch((e) => {
        if (e instanceof NetworkError) throw e;
        return api.demoLogin(account, true);
      });
      navigate(redirect, { replace: true });
    } catch (e) {
      setBusy(null);
      toast(e instanceof NetworkError ? SERVER_DOWN : (e as Error).message, 'warn');
    }
  }

  const set = (f: FieldName) => (v: string) => {
    setValues((s) => ({ ...s, [f]: v }));
    if (errors[f]) setErrors((e) => ({ ...e, [f]: undefined }));
  };
  const isRegister = mode === 'register';

  return (
    <DeviceStage copy={AUTH_STAGE_COPY[mode]}>
      <ToastStack toasts={toasts} onDismiss={clear} />
      <div className="h-full overflow-y-auto px-5 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
        <Link href="/" className="inline-flex w-fit items-center gap-1.5 text-[14px] font-semibold text-body hover:text-primary lg:hidden">
          <Icon name="arrow-left" size={16} /> Giới thiệu
        </Link>

        <div className={`flex flex-col items-center text-center ${isRegister ? 'mt-5' : 'mt-2'}`}>
          <Vi mood={Object.values(errors).some(Boolean) ? 'worried' : 'calm'} size={isRegister ? 88 : 64} />
          <h1 className="mt-3 text-[26px] font-bold leading-tight tracking-[-0.03em]">{isRegister ? 'Tạo tài khoản' : `Đăng nhập ${APP_NAME}`}</h1>
          <p className="mt-1.5 max-w-[34ch] text-[15px] leading-[1.6] text-body">
            {isRegister ? 'Chưa tới một phút, rồi mình cùng đặt ngân sách tháng này.' : 'Ví đang giữ sổ chi tiêu tháng này của bạn.'}
          </p>
        </div>

        {query.get('expired') === '1' && (
          <p role="status" className="mt-5 flex items-start gap-2 rounded-well bg-goldsoft px-3 py-2.5 text-[14px] leading-snug text-heading">
            <Icon name="clock" size={18} className="mt-0.5 shrink-0 text-goldink" duo={false} />
            <span>
              <span className="font-semibold">Phiên đăng nhập đã hết hạn.</span> Đăng nhập lại nhé, Ví sẽ mở đúng màn bạn đang xem.
            </span>
          </p>
        )}

        {/* Đăng nhập: hai tài khoản bản thử lên trước form, giám khảo vào được ngay (QC UX 02/12, U9) */}
        {!isRegister && (
          <>
        <section aria-labelledby="demo-h" className="mt-5">
              <h2 id="demo-h" className="text-[15px] font-bold text-heading">
                Thử ngay bằng tài khoản bản thử
              </h2>
              <ul className="mt-2 space-y-2">
                {(Object.keys(DEMO_USERS) as DemoAccount[]).map((a) => (
                  <li key={a}>
                    <button
                      onClick={() => void pickDemo(a)}
                      disabled={busy !== null}
                      className="flex min-h-[56px] w-full items-center gap-3 rounded-well border border-line bg-white px-3 py-2 text-left transition-colors enabled:hover:border-primary/40 disabled:opacity-60"
                    >
                      <Vi mood={a === 'demo2' ? 'celebrate' : 'worried'} size={40} labelled={false} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold text-heading">{DEMO_USERS[a].name}</span>
                        <span className="block text-[13px] font-semibold text-primary">{busy === a ? 'Đang mở sổ…' : DEMO_USERS[a].scene}</span>
                      </span>
                      <Icon name="arrow-right" size={18} className="text-body" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-center text-[13px] leading-[1.5] text-body">
                Hoặc đăng nhập bằng <span className="font-semibold text-heading">demo1@test.com</span> / <span className="font-semibold text-heading">demo2@test.com</span>, mật khẩu{' '}
                <span className="font-semibold text-heading">demo123</span>. Mỗi lần vào là một bản sao dữ liệu riêng.
              </p>
            </section>
        <div className="mt-6 flex items-center gap-3">
              <span className="h-px flex-1 bg-line" aria-hidden />
              <p className="text-[13px] font-semibold text-body">hoặc dùng tài khoản của bạn</p>
              <span className="h-px flex-1 bg-line" aria-hidden />
            </div>
          </>
        )}
        <div role="tablist" aria-label="Chọn cách vào" className="mt-3 grid grid-cols-2 gap-1 rounded-[14px] border border-line bg-white p-1 shadow-panel">
          {(['login', 'register'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              id={`tab-${m}`}
              aria-selected={mode === m}
              aria-controls="auth-form"
              onClick={() => switchMode(m)}
              className={`min-h-[40px] rounded-[10px] text-[15px] font-bold transition-colors ${mode === m ? 'bg-primary text-white' : 'text-body hover:text-heading'}`}
            >
              {m === 'login' ? 'Đăng nhập' : 'Đăng ký'}
            </button>
          ))}
        </div>

        <form
          id="auth-form"
          role="tabpanel"
          aria-labelledby={`tab-${mode}`}
          noValidate
          onSubmit={submit}
          className="mt-3 space-y-4 rounded-panel bg-white p-4 shadow-panel"
        >
          {isRegister && (
            <Field id="name" label="Tên" value={values.name} onChange={set('name')} error={errors.name} inputRef={refs.name} autoComplete="name" placeholder="Nguyễn Minh Anh" />
          )}
          <Field
            id="email"
            label="Email"
            type="email"
            inputMode="email"
            value={values.email}
            onChange={set('email')}
            error={errors.email}
            inputRef={refs.email}
            autoComplete="email"
            placeholder="ban@example.com"
          />
          <Field
            id="password"
            label="Mật khẩu"
            type="password"
            value={values.password}
            onChange={set('password')}
            error={errors.password}
            inputRef={refs.password}
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            placeholder={isRegister ? 'Tối thiểu 6 ký tự' : ''}
            reveal
          />
          {!isRegister && <Forgot />}
          <button
            disabled={busy !== null}
            className="press inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary text-[16px] font-bold text-white shadow-cta transition-colors hover:bg-accent disabled:opacity-60"
          >
            {busy === 'form' ? (isRegister ? 'Đang tạo tài khoản…' : 'Đang đăng nhập…') : isRegister ? 'Đăng ký' : 'Đăng nhập'}
            {busy !== 'form' && <Icon name="arrow-right" size={18} />}
          </button>
        </form>

        {isRegister && (
          <>
        <section aria-labelledby="demo-h" className="mt-8">
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-line" aria-hidden />
                <h2 id="demo-h" className="text-[13px] font-semibold text-body">
                  hoặc dùng tài khoản bản thử
                </h2>
                <span className="h-px flex-1 bg-line" aria-hidden />
              </div>
              <ul className="mt-3 space-y-2">
                {(Object.keys(DEMO_USERS) as DemoAccount[]).map((a) => (
                  <li key={a}>
                    <button
                      onClick={() => void pickDemo(a)}
                      disabled={busy !== null}
                      className="flex min-h-[56px] w-full items-center gap-3 rounded-well border border-line bg-white px-3 py-2 text-left transition-colors enabled:hover:border-primary/40 disabled:opacity-60"
                    >
                      <Vi mood={a === 'demo2' ? 'celebrate' : 'worried'} size={40} labelled={false} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold text-heading">{DEMO_USERS[a].name}</span>
                        <span className="block text-[13px] font-semibold text-primary">{busy === a ? 'Đang mở sổ…' : DEMO_USERS[a].scene}</span>
                      </span>
                      <Icon name="arrow-right" size={18} className="text-body" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-center text-[13px] leading-[1.5] text-body">
                Hoặc đăng nhập bằng <span className="font-semibold text-heading">demo1@test.com</span> / <span className="font-semibold text-heading">demo2@test.com</span>, mật khẩu{' '}
                <span className="font-semibold text-heading">demo123</span>. Mỗi lần vào là một bản sao dữ liệu riêng.
              </p>
            </section>
          </>
        )}

      </div>
    </DeviceStage>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  error,
  inputRef,
  type = 'text',
  inputMode,
  autoComplete,
  placeholder,
  reveal = false,
}: {
  id: FieldName;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  inputRef: RefObject<HTMLInputElement>;
  type?: string;
  inputMode?: 'email' | 'text';
  autoComplete?: string;
  placeholder?: string;
  /** Ô mật khẩu: nút Hiện/Ẩn như màn Tài khoản (QC bắt bẻ 01/12, NT-020). */
  reveal?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-semibold text-body">
        {label}
      </label>
      <div className="relative">
      <input
        id={id}
        ref={inputRef}
        type={reveal && show ? 'text' : type}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoCapitalize={type === 'text' ? 'words' : 'none'}
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        className={`mt-1 block min-h-[48px] w-full rounded-well border bg-canvas px-4 text-base text-heading outline-none transition-colors placeholder:text-body/60 focus:border-primary ${
          error ? 'border-danger' : 'border-line'
        } ${reveal ? 'pr-20' : ''}`}
      />
      {reveal && (
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-pressed={show}
          aria-label={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          className="absolute right-1.5 top-1/2 min-h-[40px] -translate-y-1/2 rounded-[10px] px-3 text-[13px] font-bold text-primary hover:bg-blush"
        >
          {show ? 'Ẩn' : 'Hiện'}
        </button>
      )}
      </div>
      {error && (
        <p id={`${id}-err`} className="mt-1 text-[13px] font-semibold text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Bản thử chưa gửi email nên chưa đặt lại mật khẩu được: nói thật và chỉ lối khác, không giả vờ đã gửi (NT-020). */
function Forgot() {
  const [open, setOpen] = useState(false);
  return (
    <div className="-mt-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="forgot-note" className="min-h-[40px] text-[14px] font-semibold text-primary hover:underline">
        Quên mật khẩu?
      </button>
      {open && (
        <p id="forgot-note" className="rounded-well bg-well px-3 py-2 text-[13.5px] leading-snug text-body">
          Bản thử chưa gửi được email đặt lại mật khẩu. Bạn tạo tài khoản mới ở thẻ Đăng ký, hoặc dùng tài khoản bản thử bên dưới nhé.
        </p>
      )}
    </div>
  );
}
