import { HOME_ROUTE } from '../app/routes';
import { Icon } from '../components/Icon';
import { Vi } from '../components/Vi';
import { Link } from '../router';

/** Chỗ giữ route cho các màn chưa làm (budget setup, onboarding, suggestions, streak, reallocation). */
export function ComingSoon({ title, back }: { title: string; back: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-line bg-white px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        {back && (
          <Link href={HOME_ROUTE} aria-label="Về Tổng quan" className="grid h-10 w-10 place-items-center rounded-full text-heading hover:bg-well">
            <Icon name="arrow-left" size={20} />
          </Link>
        )}
        <h1 className={`text-[17px] font-bold ${back ? '' : 'px-2'}`}>{title}</h1>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <Vi mood="calm" size={96} labelled={false} />
        <p className="mt-4 text-[17px] font-bold">Màn hình này sắp có</p>
        <Link href={HOME_ROUTE} className="mt-4 inline-flex min-h-[44px] items-center rounded-well border border-line bg-white px-5 text-[15px] font-bold text-heading hover:border-primary/40 hover:text-primary">
          Về Tổng quan
        </Link>
      </div>
    </div>
  );
}
