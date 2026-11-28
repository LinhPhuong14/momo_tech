import { useState } from 'react';
import { api, NetworkError } from '../api';
import { HOME_ROUTE } from '../app/routes';
import { APP_NAME } from '../components/Budget';
import { Icon } from '../components/Icon';
import { Vi } from '../components/Vi';
import { DEMO_USERS } from '../demo/snapshot';
import { Link, navigate, Redirect, safeRedirect, useLocation } from '../router';
import { getSession } from '../session';

type DemoAccount = keyof typeof DEMO_USERS;

/**
 * /auth — FLOW 1. Bước này mới có đăng nhập một chạm bằng tài khoản demo (bản sao riêng, lưu localStorage);
 * form email/mật khẩu và đăng ký thêm ở bước 2.
 */
export function AuthPage() {
  const { query } = useLocation();
  const redirect = safeRedirect(query.get('redirect'), HOME_ROUTE);
  const [busy, setBusy] = useState<DemoAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (getSession()) return <Redirect to={redirect} />;

  async function pick(account: DemoAccount) {
    setBusy(account);
    setError(null);
    try {
      // Bản sao riêng để giám khảo không phá dữ liệu của nhau; DEMO_MODE tắt clone thì dùng tài khoản chung.
      await api.demoClone(account, true).catch((e) => {
        if (e instanceof NetworkError) throw e;
        return api.demoLogin(account, true);
      });
      navigate(redirect, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-canvas px-5 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <Link href="/" className="inline-flex w-fit items-center gap-1.5 text-[14px] font-semibold text-body hover:text-primary">
        <Icon name="arrow-left" size={16} /> Giới thiệu
      </Link>
      <div className="mt-8 flex flex-col items-center text-center">
        <Vi mood={error ? 'worried' : 'calm'} size={112} />
        <h1 className="mt-4 text-[26px] font-bold leading-tight tracking-[-0.03em]">Đăng nhập {APP_NAME}</h1>
        <p className="mt-2 max-w-[32ch] text-[15px] leading-[1.6] text-body">Chọn một tài khoản demo, mỗi lần chọn là một bản sao dữ liệu riêng của bạn.</p>
      </div>

      <ul className="mt-8 space-y-3">
        {(Object.keys(DEMO_USERS) as DemoAccount[]).map((a) => (
          <li key={a}>
            <button
              onClick={() => void pick(a)}
              disabled={busy !== null}
              className="flex w-full items-center gap-4 rounded-panel border border-line bg-white p-4 text-left shadow-panel transition-[border-color,transform] duration-200 enabled:hover:-translate-y-px enabled:hover:border-primary/40 disabled:opacity-60"
            >
              <Vi mood={a === 'demo2' ? 'celebrate' : 'worried'} size={52} labelled={false} />
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-bold text-heading">{DEMO_USERS[a].name}</span>
                <span className="block text-[13px] font-semibold text-primary">{busy === a ? 'Đang mở sổ…' : DEMO_USERS[a].scene}</span>
              </span>
              <Icon name="arrow-right" size={20} className="text-body" />
            </button>
          </li>
        ))}
      </ul>

      {error && (
        <p role="alert" className="mt-4 rounded-well bg-danger/10 px-4 py-3 text-[14px] font-semibold text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
