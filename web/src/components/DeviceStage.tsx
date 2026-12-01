import type { ReactNode } from 'react';
import { Link } from '../router';
import { Wordmark } from './Budget';
import { Icon } from './Icon';

export interface StageTip {
  icon: string;
  title: string;
  body: string;
}

export interface StageCopy {
  title: string;
  caption: string;
  tips: StageTip[];
}

/**
 * Sân khấu desktop cho app điện thoại (app sau đăng nhập và /demo).
 * - Dưới md: app toàn màn hình như trên điện thoại, không có khung.
 * - Từ md: máy có viền đặt giữa, quầng sáng orchid và vàng khoá phía sau.
 * - Từ lg: thêm hai cột chú thích, co theo bề ngang còn lại (tối đa 300px) để không tràn mép ở 1024px. Bên trái là màn đang xem làm gì, bên phải là vài việc nên thử.
 * `frameClassName` thêm class cho khung máy (ví dụ flex-col của AppShell).
 */
export function DeviceStage({ copy, children, frameClassName = '' }: { copy: StageCopy; children: ReactNode; frameClassName?: string }) {
  return (
    <div className="min-h-full bg-canvas md:grid md:min-h-[100dvh] md:place-items-center md:px-8 md:py-8 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-10 xl:gap-14">
      <aside className="hidden min-w-0 lg:block" aria-label="Giới thiệu màn hình">
        <div key={copy.title} className="stage-copy ml-auto w-full max-w-[300px]">
          <Link href="/" className="-ml-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-2 text-[14px] font-semibold text-body hover:text-primary">
            <Icon name="arrow-left" size={16} /> Về trang giới thiệu
          </Link>
          <div className="mt-6">
            <Wordmark className="text-[22px]" />
          </div>
          <h1 className="mt-5 text-balance text-[26px] font-extrabold xl:text-[30px] leading-[1.15] tracking-[-0.03em]">{copy.title}</h1>
          <p className="mt-3 text-pretty text-[15px] leading-[1.6] text-body">{copy.caption}</p>
        </div>
      </aside>

      <div className="relative md:justify-self-center">
        <div aria-hidden className="device-glow pointer-events-none absolute -inset-x-28 -inset-y-20 hidden md:block" />
        <div
          className={`device-screen relative mx-auto h-[100dvh] w-full overflow-hidden bg-canvas md:h-[min(844px,calc(100dvh-64px))] md:w-[390px] md:rounded-[46px] md:border-[10px] md:border-heading md:shadow-phone ${frameClassName}`}
        >
          {children}
        </div>
      </div>

      <aside className="hidden min-w-0 lg:block" aria-label="Gợi ý thử">
        <ul key={copy.title} className="stage-copy w-full max-w-[290px] space-y-5">
          {copy.tips.map((t) => (
            <li key={t.title} className="flex gap-3">
              <span className="tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-primary shadow-panel">
                <Icon name={t.icon} size={18} />
              </span>
              <span className="min-w-0 pt-0.5">
                <span className="block text-[15px] font-bold leading-snug text-heading">{t.title}</span>
                <span className="mt-0.5 block text-pretty text-[14px] leading-[1.55] text-body">{t.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
