import type { ReactNode } from 'react';
import { Link } from '../router';
import { Icon } from './Icon';

/** Đầu màn của các màn tập trung (route `bare`): nút quay lại, tiêu đề, phần phụ bên phải. */
export function PageHeader({ title, back, onBack, aside }: { title: string; back?: string; onBack?: () => void; aside?: ReactNode }) {
  const cls = 'grid h-10 w-10 place-items-center rounded-full text-heading hover:bg-well';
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
