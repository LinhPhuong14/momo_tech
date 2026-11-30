import type { ReactNode } from 'react';
import { Link } from '../router';
import { Icon } from './Icon';

/**
 * Đầu màn: nút quay lại, tiêu đề, phần phụ bên phải.
 * `large`: màn gốc của một tab (Streak, Gợi ý): tiêu đề lớn nằm trên nền canvas, không kẻ viền, như tiêu đề trang.
 */
export function PageHeader({ title, back, onBack, aside, large = false }: { title: string; back?: string; onBack?: () => void; aside?: ReactNode; large?: boolean }) {
  // nút tròn trắng nổi trên nền pastel, như nút quay lại của tham chiếu
  const cls = 'press grid h-11 w-11 place-items-center rounded-full bg-white text-heading shadow-[0_6px_16px_-8px_rgba(165,0,100,0.35)] hover:bg-white/80';
  if (large) {
    return (
      <header className="flex min-h-[64px] items-end gap-2 px-5 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {(back || onBack) && (
          <span className="mb-0.5">
            {onBack ? (
              <button onClick={onBack} aria-label="Quay lại" className={cls}>
                <Icon name="arrow-left" size={20} />
              </button>
            ) : (
              <Link href={back!} aria-label="Quay lại" className={cls}>
                <Icon name="arrow-left" size={20} />
              </Link>
            )}
          </span>
        )}
        <h1 className="min-w-0 flex-1 text-balance text-[27px] font-bold leading-tight tracking-[-0.035em]">{title}</h1>
        {aside}
      </header>
    );
  }
  return (
    <header className="flex min-h-[64px] items-center gap-3 px-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
      {onBack ? (
        <button onClick={onBack} aria-label="Quay lại" className={cls}>
          <Icon name="arrow-left" size={20} />
        </button>
      ) : back ? (
        <Link href={back} aria-label="Quay lại" className={cls}>
          <Icon name="arrow-left" size={20} />
        </Link>
      ) : (
        <span className="w-2" aria-hidden />
      )}
      <h1 className="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[-0.01em]">{title}</h1>
      {aside}
    </header>
  );
}
