import type { ReactNode } from 'react';
import { Link } from '../router';
import { Icon } from './Icon';

/**
 * Đầu màn: nút quay lại, tiêu đề, phần phụ bên phải.
 * `large`: màn gốc của một tab (Streak, Gợi ý) — tiêu đề lớn nằm trên nền canvas, không kẻ viền, như tiêu đề trang.
 */
export function PageHeader({ title, back, onBack, aside, large = false }: { title: string; back?: string; onBack?: () => void; aside?: ReactNode; large?: boolean }) {
  const cls = 'press grid h-10 w-10 place-items-center rounded-full text-heading hover:bg-well';
  if (large) {
    return (
      <header className="flex min-h-[64px] items-end gap-1 bg-canvas px-4 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {(back || onBack) && (
          <span className="-ml-2 mb-0.5">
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
        <h1 className="min-w-0 flex-1 text-balance text-[26px] font-extrabold leading-tight tracking-[-0.03em]">{title}</h1>
        {aside}
      </header>
    );
  }
  return (
    <header className="flex min-h-[56px] items-center gap-1 border-b border-line bg-white px-2 pt-[env(safe-area-inset-top)]">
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
      <h1 className="min-w-0 flex-1 truncate text-[17px] font-bold">{title}</h1>
      {aside}
    </header>
  );
}
