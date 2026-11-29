import { APP_NAME, Wordmark } from '../components/Budget';
import { Icon } from '../components/Icon';
import { Vi } from '../components/Vi';
import { Link } from '../router';
import { getSession } from '../session';

/** Đường dẫn không có trong app: Ví lo lắng, đưa về màn chính hoặc trang giới thiệu. */
export function NotFound() {
  const signedIn = getSession() !== null;
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-canvas px-6 text-center">
      <Link href="/" aria-label={`${APP_NAME}, trang chủ`} className="absolute left-5 top-5">
        <Wordmark />
      </Link>
      <span className="vi-halo">
        <Vi mood="worried" size={128} labelled={false} />
      </span>
      <h1 className="mt-4 text-balance text-[26px] font-extrabold tracking-[-0.03em]">Ví không tìm thấy trang này</h1>
      <p className="mt-2 max-w-[34ch] text-[15px] leading-relaxed text-body">Đường dẫn có thể đã đổi hoặc gõ nhầm. Số liệu của bạn vẫn an toàn.</p>
      <div className="mt-6 flex w-full max-w-[320px] flex-col gap-2">
        <Link
          href={signedIn ? '/dashboard' : '/'}
          className="press inline-flex min-h-[48px] items-center justify-center gap-2 rounded-well bg-primary text-[15px] font-bold text-white shadow-cta hover:bg-accent"
        >
          {signedIn ? 'Về Tổng quan' : 'Về trang chủ'} <Icon name="arrow-right" size={18} />
        </Link>
        {!signedIn && (
          <Link href="/auth" className="inline-flex min-h-[48px] items-center justify-center rounded-well border border-line bg-white text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary">
            Đăng nhập
          </Link>
        )}
      </div>
    </main>
  );
}
