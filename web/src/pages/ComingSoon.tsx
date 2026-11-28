import { HOME_ROUTE } from '../app/routes';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { Link } from '../router';

/** Chỗ giữ route cho các màn chưa làm (suggestions, streak, reallocation). */
export function ComingSoon({ title, back }: { title: string; back: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={title} back={back ? HOME_ROUTE : undefined} />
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
