import { useEffect, useRef, useState } from 'react';
import { formatVND, moodOf, type CategoryBudgetView, type Mood } from '@app/shared';
import { Vi } from '../components/Vi';
import { Icon } from '../components/Icon';
import { APP_NAME, CategoryRow, Wordmark } from '../components/Budget';
import { getSession } from '../session';
import { Link } from '../router';

// ───────── Dữ liệu minh họa cho preview (không phải số liệu người dùng thật) ─────────

const cat = (key: string, label: string, icon: string, priority: 1 | 2 | 3, limit: number, spent: number): CategoryBudgetView => {
  const pct = spent / limit;
  const status = spent > limit ? 'over' : pct >= 0.9 ? 'danger' : pct >= 0.7 ? 'warning' : 'green';
  return { key: key as never, label, icon, priority, limit, spent, remaining: limit - spent, pct, status, hasAlert: status === 'over' };
};

interface Scene {
  id: Mood;
  tab: string;
  cats: CategoryBudgetView[];
  streak: number | null;
  aside: { title: string; body: string };
}

const SCENES: Scene[] = [
  {
    id: 'calm',
    tab: 'Còn xanh',
    cats: [cat('food', 'Ăn uống', 'utensils', 2, 2_000_000, 1_180_000), cat('transport', 'Di chuyển', 'car', 3, 800_000, 310_000), cat('entertainment', 'Giải trí', 'film', 1, 500_000, 120_000)],
    streak: null,
    aside: { title: 'Mọi danh mục đều dưới 90%', body: 'Ví thảnh thơi và chỉ báo số tiền còn lại của tháng. Bạn không cần mở bảng số.' },
  },
  {
    id: 'worried',
    tab: 'Chạm 90%',
    cats: [cat('food', 'Ăn uống', 'utensils', 2, 2_000_000, 1_820_000), cat('transport', 'Di chuyển', 'car', 3, 800_000, 310_000), cat('entertainment', 'Giải trí', 'film', 1, 500_000, 120_000)],
    streak: null,
    aside: { title: 'Ăn uống vừa chạm 91%', body: 'Ví chuyển sang lo lắng và nhắc đúng danh mục sắp hết, kèm số tiền còn lại, để bạn kịp điều chỉnh.' },
  },
  {
    id: 'stressed',
    tab: 'Vượt ngân sách',
    cats: [cat('food', 'Ăn uống', 'utensils', 2, 2_000_000, 2_150_000), cat('transport', 'Di chuyển', 'car', 3, 800_000, 310_000), cat('entertainment', 'Giải trí', 'film', 1, 500_000, 100_000)],
    streak: null,
    aside: { title: 'Ăn uống vượt 150.000đ', body: 'Ví đưa ra cách cân lại: chuyển phần thiếu từ danh mục còn dư và có mức ưu tiên thấp, ví dụ 150.000đ từ Giải trí. Bạn chỉ cần chạm một lần để áp dụng.' },
  },
  {
    id: 'celebrate',
    tab: 'Giữ streak',
    cats: [cat('food', 'Ăn uống', 'utensils', 2, 2_000_000, 640_000), cat('transport', 'Di chuyển', 'car', 3, 800_000, 180_000), cat('entertainment', 'Giải trí', 'film', 1, 500_000, 0)],
    streak: 6,
    aside: { title: '6 ngày liền đạt mục tiêu', body: 'Không danh mục nào chạm 90% và chuỗi ngày chi trong mục tiêu vẫn được giữ. Ví ăn mừng cùng bạn.' },
  },
];

const NAV = [
  { href: '#tinh-nang', label: 'Tính năng' },
  { href: '#cach-hoat-dong', label: 'Cách hoạt động' },
  { href: '#tro-ly', label: 'Trợ lý' },
  { href: '#hoi-dap', label: 'Hỏi đáp' },
];

export function Landing() {
  return (
    <div className="min-h-full bg-canvas text-heading">
      <Header />
      <main>
        <Hero />
        <Features />
        <Steps />
        <Assistant />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}

/** Đã đăng nhập → mở app; chưa → đăng ký (luồng chính của sản phẩm). Demo là lựa chọn phụ. */
const signedIn = () => getSession() !== null;
const startHref = () => (signedIn() ? '/dashboard' : '/auth?tab=register');
const startLabel = () => (signedIn() ? 'Mở ứng dụng' : 'Tạo tài khoản');

function PrimaryCta({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return (
    <Link
      href={startHref()}
      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-well bg-primary px-5 text-[15px] font-bold text-white shadow-cta transition-[transform,background-color] duration-200 hover:-translate-y-px hover:bg-accent active:translate-y-0 ${className}`}
    >
      {children ?? startLabel()}
      <Icon name="arrow-right" size={18} />
    </Link>
  );
}

function DemoLink({ className = '', children = 'Dùng thử demo' }: { className?: string; children?: React.ReactNode }) {
  return (
    <Link
      href="/demo"
      className={`inline-flex min-h-[44px] items-center justify-center rounded-well border border-line bg-white px-5 text-[15px] font-bold text-heading transition-colors hover:border-primary/40 hover:text-primary ${className}`}
    >
      {children}
    </Link>
  );
}

// ───────── Header ─────────

function Header() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [open]);

  return (
    <header
      className={`sticky top-0 z-40 transition-[background-color,border-color] duration-200 ${
        scrolled || open ? 'border-b border-line bg-canvas/90 backdrop-blur-md' : 'border-b border-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 max-w-content items-center justify-between px-5 md:px-8">
        <a href="#" aria-label={`${APP_NAME}, về đầu trang`}>
          <Wordmark className="text-[19px]" />
        </a>
        <nav aria-label="Chính" className="hidden md:block">
          <ul className="flex items-center gap-8 text-[15px] font-semibold text-body">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="transition-colors hover:text-primary">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          {!signedIn() && (
            <Link href="/auth" className="hidden min-h-[40px] items-center rounded-well px-3 text-[14px] font-bold text-heading transition-colors hover:text-primary sm:inline-flex">
              Đăng nhập
            </Link>
          )}
          <PrimaryCta className="hidden !min-h-[40px] !px-4 !text-[14px] sm:inline-flex" />
          <button
            className="grid h-10 w-10 place-items-center rounded-well text-heading hover:bg-well md:hidden"
            aria-label={open ? 'Đóng menu' : 'Mở menu'}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name={open ? 'x' : 'menu'} size={22} />
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Menu" className="fade-in border-t border-line px-5 pb-5 md:hidden">
          <ul className="flex flex-col py-2 text-[16px] font-semibold">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} onClick={() => setOpen(false)} className="block py-3 text-heading">
                  {n.label}
                </a>
              </li>
            ))}
            {!signedIn() && (
              <li>
                <Link href="/auth" className="block py-3 text-heading">
                  Đăng nhập
                </Link>
              </li>
            )}
            <li>
              <Link href="/demo" className="block py-3 text-heading">
                Dùng thử demo
              </Link>
            </li>
          </ul>
          <PrimaryCta className="w-full" />
        </nav>
      )}
    </header>
  );
}

// ───────── Hero + preview ─────────

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="hero-glow pointer-events-none absolute inset-0" />
      <div aria-hidden className="hero-grid pointer-events-none absolute inset-0" />
      <div className="relative mx-auto max-w-content px-5 pb-16 pt-6 text-center md:px-8 md:pb-28 md:pt-20">
        <h1 className="text-balance mx-auto max-w-[17ch] text-[clamp(2.5rem,5.4vw,4.6rem)] font-bold leading-[1.04] tracking-[-0.04em]">
          Nhìn nét mặt là biết <span className="grad-text">hôm nay chi tiêu ổn không</span>
        </h1>
        <p className="mx-auto mt-4 max-w-[56ch] text-[16px] leading-[1.55] text-body sm:mt-6 sm:text-[17px] sm:leading-[1.6] md:text-[18px]">
          {APP_NAME} giúp người trẻ đi làm quản lý chi tiêu theo danh mục. Trợ lý Ví báo tình trạng ngân sách bằng nét mặt và
          một câu ngắn, rồi gợi ý cách cân lại khi bạn lỡ chi quá tay.
        </p>
        <div className="mt-6 grid grid-cols-2 gap-2 sm:mt-8 sm:flex sm:items-center sm:justify-center sm:gap-3">
          <PrimaryCta className="w-full !px-3 sm:w-auto sm:!px-5" />
          <DemoLink className="w-full !px-3 sm:w-auto sm:!px-5" />
        </div>
        <p className="mt-4 text-[14px] text-body">
          {signedIn() ? 'Bạn đang đăng nhập. Mở ứng dụng để xem ngân sách hôm nay.' : 'Đăng ký bằng email, hoặc dùng thử ngay với 2 tài khoản mẫu.'}
        </p>
        <MoodPreview />
      </div>
    </section>
  );
}

function MoodPreview() {
  const [idx, setIdx] = useState(0);
  const [auto, setAuto] = useState(true);
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const scene = SCENES[idx]!;
  const totalLimit = scene.cats.reduce((s, c) => s + (c.limit ?? 0), 0);
  const totalSpent = scene.cats.reduce((s, c) => s + c.spent, 0);
  const m = moodOf({ categories: scene.cats, totalLimit, totalSpent, streakDays: scene.streak });

  useEffect(() => {
    if (!auto || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % SCENES.length), 3600);
    return () => clearInterval(t);
  }, [auto]);

  const pick = (i: number) => {
    setAuto(false);
    setIdx(i);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const n = (idx + (e.key === 'ArrowRight' ? 1 : SCENES.length - 1)) % SCENES.length;
    pick(n);
    tabsRef.current[n]?.focus();
  };

  return (
    <div id="xem-vi" className="mt-8 scroll-mt-24 md:mt-20">
      <div role="tablist" aria-label="Tình huống ngân sách" onKeyDown={onKey} className="mx-auto grid grid-cols-2 gap-1 rounded-[14px] border border-line bg-white p-1 shadow-panel sm:inline-flex">
        {SCENES.map((s, i) => (
          <button
            key={s.id}
            ref={(el) => {
              tabsRef.current[i] = el;
            }}
            role="tab"
            id={`tab-${s.id}`}
            aria-selected={i === idx}
            aria-controls="mood-panel"
            tabIndex={i === idx ? 0 : -1}
            onClick={() => pick(i)}
            className={`min-h-[44px] rounded-[10px] px-4 sm:min-h-[40px] text-[14px] font-bold transition-colors duration-200 ${
              i === idx ? 'bg-primary text-white' : 'text-body hover:bg-well hover:text-heading'
            }`}
          >
            {s.tab}
          </button>
        ))}
      </div>

      <div
        id="mood-panel"
        role="tabpanel"
        aria-labelledby={`tab-${scene.id}`}
        className="relative mx-auto mt-6 max-w-[960px] rounded-[24px] border border-line bg-white p-3 text-left shadow-lift md:p-4"
      >
        <div aria-hidden className="pointer-events-none absolute -inset-x-10 -top-10 -z-10 h-64 rounded-full bg-accent/10 blur-3xl" />
        <div className="grid gap-3 md:grid-cols-[minmax(0,400px)_1fr] md:gap-4">
          {/* màn hình chính của app */}
          <div className="rounded-panel bg-well p-4 md:p-5">
            <div className="flex items-center gap-4 rounded-panel bg-white p-4 shadow-panel">
              <Vi mood={m.mood} size={92} labelled={false} />
              <div className="min-w-0">
                <p key={m.line} className="say-in text-[17px] font-bold leading-snug text-heading" aria-live="polite">
                  {m.line}
                </p>
              </div>
            </div>
            <div className="mt-3 divide-y divide-line rounded-panel bg-white px-4 shadow-panel">
              {scene.cats.map((c) => (
                <CategoryRow key={c.key} c={c} />
              ))}
            </div>
          </div>
          {/* Ví đang nghĩ gì */}
          <div className="flex flex-col justify-between gap-4 rounded-panel p-3 md:p-5">
            <div>
              <h3 className="text-[24px] font-bold leading-tight tracking-[-0.02em]">{scene.aside.title}</h3>
              <p className="mt-2 max-w-[44ch] text-[15px] leading-[1.6] text-body">{scene.aside.body}</p>
              {m.mood === 'stressed' && (
                <ol className="mt-4 space-y-2">
                  {[
                    ['Giải trí', 'Thấp', 400_000],
                    ['Mua sắm', 'Thấp', 250_000],
                    ['Khác', 'Trung bình', 180_000],
                  ].map(([l, p, r]) => (
                    <li key={l as string} className="flex items-center justify-between gap-3 rounded-well bg-well px-3 py-2.5 text-[14px]">
                      <span className="flex items-center gap-2 font-semibold">
                        <Icon name="transfer" size={16} className="text-primary" />
                        {l as string} → Ăn uống
                      </span>
                      <span className="num text-body">
                        dư {formatVND(r as number)} · ưu tiên {p as string}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {m.mood === 'celebrate' && <WeekDots />}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="text-[13px] text-body">Số liệu minh họa. Bản demo tính số trực tiếp trên máy chủ.</p>
              <Link href="/demo" className="inline-flex items-center gap-1.5 text-[14px] font-bold text-primary hover:text-accent">
                Trải nghiệm trong demo <Icon name="arrow-right" size={16} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


function WeekDots({ compact = false }: { compact?: boolean }) {
  const days = ['T5', 'T6', 'T7', 'CN', 'T2', 'T3', 'T4'];
  const kept = [false, true, true, true, true, true, true];
  return (
    <ol className={`flex gap-1.5 ${compact ? '' : 'mt-4'}`} aria-label="6 trên 7 ngày gần nhất đạt mục tiêu">
      {days.map((d, i) => (
        <li key={d} className="flex flex-1 flex-col items-center gap-1">
          <span className={`grid aspect-square w-full max-w-[40px] place-items-center rounded-[10px] ${kept[i] ? 'bg-primary text-white' : 'bg-well text-body'}`}>
            {kept[i] ? <Icon name="check" size={16} /> : <Icon name="x" size={14} />}
          </span>
          <span className="text-[11px] font-semibold text-body">{d}</span>
        </li>
      ))}
    </ol>
  );
}

// ───────── Tính năng (bento 8/4, 6/6, 4/8) ─────────

function Card({ span, title, body, children }: { span: string; title: string; body: string; children: React.ReactNode }) {
  return (
    <article className={`flex flex-col rounded-panel border border-line bg-white p-5 shadow-panel md:p-6 ${span}`}>
      <h3 className="text-[20px] font-bold leading-tight tracking-[-0.02em]">{title}</h3>
      <p className="mt-2 max-w-[52ch] text-[15px] leading-[1.6] text-body">{body}</p>
      <div className="mt-5 flex-1">{children}</div>
    </article>
  );
}

function Features() {
  return (
    <section id="tinh-nang" className="mx-auto max-w-content scroll-mt-20 px-5 py-16 md:px-8 md:py-28">
      <h2 className="text-balance max-w-[20ch] text-[clamp(2rem,3.75vw,3.2rem)] font-bold leading-[1.08] tracking-[-0.035em]">
        Ít bảng số hơn, quyết định dễ hơn
      </h2>
      <p className="mt-4 max-w-[56ch] text-[17px] leading-[1.6] text-body">
        Mọi con số do hệ thống tính từ giao dịch của bạn. Ví diễn đạt lại thành một câu dễ hiểu và gợi ý việc nên làm tiếp theo.
      </p>

      <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-12 md:gap-5">
        <Card
          span="md:col-span-8"
          title="Lỡ vượt ngân sách? Cân lại trong một chạm"
          body="Khi một danh mục vượt hạn mức, Ví đề xuất tối đa 3 danh mục còn dư để bù, ưu tiên mục bạn xếp mức thấp. Áp dụng xong, hạn mức hai bên được cập nhật ngay."
        >
          <div className="rounded-well bg-well p-3">
            <div className="flex items-center gap-2 rounded-[10px] bg-danger/10 px-3 py-2 text-[14px] font-semibold text-danger">
              <Icon name="bell" size={16} /> Ăn uống vượt ngân sách 150.000đ
            </div>
            <ul className="mt-2 space-y-2">
              {[
                ['Giải trí', 'Giải trí còn dư 400.000đ, mức ưu tiên: Thấp. Chuyển 150.000đ sang Ăn uống.'],
                ['Mua sắm', 'Mua sắm còn dư 250.000đ, mức ưu tiên: Thấp. Chuyển 150.000đ sang Ăn uống.'],
                ['Khác', 'Khác còn dư 180.000đ, mức ưu tiên: Trung bình. Chuyển 150.000đ sang Ăn uống.'],
              ].map(([from, why], i) => (
                <li key={from} className="flex items-start gap-3 rounded-[10px] bg-white p-3">
                  <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full ${i === 0 ? 'bg-primary text-white' : 'bg-blush text-primary'}`}>
                    <Icon name="transfer" size={15} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[15px] font-bold">
                      {from} → Ăn uống <span className="num font-semibold text-primary">150.000đ</span>
                    </p>
                    <p className="mt-0.5 text-[13px] leading-snug text-body">{why}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card span="md:col-span-4" title="Một câu thay cho bảng số" body="Bốn nét mặt, mỗi nét ứng với một trạng thái ngân sách do hệ thống tính.">
          <ul className="grid grid-cols-2 gap-2">
            {(
              [
                ['calm', 'Thảnh thơi', 'dưới 90%'],
                ['worried', 'Lo lắng', 'chạm 90%'],
                ['stressed', 'Hoảng', 'vượt 100%'],
                ['celebrate', 'Ăn mừng', 'giữ streak'],
              ] as const
            ).map(([mood, name, rule]) => (
              <li key={mood} className="flex flex-col items-center rounded-well bg-well px-2 pb-3 pt-2 text-center">
                <Vi mood={mood} size={64} labelled={false} />
                <p className="mt-1 text-[14px] font-bold">{name}</p>
                <p className="text-[12px] text-body">{rule}</p>
              </li>
            ))}
          </ul>
        </Card>

        <Card span="md:col-span-6" title="Hỏi trợ lý bằng tiếng Việt" body="Hỏi như nhắn tin với bạn bè. Câu trả lời ngắn gọn, dựa trên số liệu tháng này của chính bạn.">
          <div className="space-y-2 rounded-well bg-well p-3 text-[14px]">
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-white">Ngân sách tháng này?</p>
            <p className="w-fit max-w-[88%] rounded-2xl rounded-bl-md bg-white px-3.5 py-2 leading-snug">
              Tháng này bạn đã chi 4.900.000đ trên 6.300.000đ. Ăn uống đang cao nhất, còn 240.000đ.
            </p>
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-white">Hôm nay ăn gì với 150k?</p>
            <p className="w-fit max-w-[88%] rounded-2xl rounded-bl-md bg-white px-3.5 py-2 leading-snug">Đây là vài món dưới 150.000đ cho bạn chọn.</p>
          </div>
          <p className="mt-3 text-[13px] text-body">Hội thoại minh họa theo tài khoản demo.</p>
        </Card>

        <Card span="md:col-span-6" title="Gợi ý vừa túi tiền" body="Cho biết số tiền bạn muốn chi, nhận gợi ý món ăn hoặc sản phẩm trong mức đó, kèm liên kết tới ứng dụng giao hàng.">
          <ul className="grid grid-cols-3 gap-2">
            {[
              ['Cơm tấm sườn bì', '45.000đ', 'placeholder-food.svg'],
              ['Bún bò tô đặc biệt', '65.000đ', 'placeholder-food.svg'],
              ['Rau củ cho 3 bữa', '98.000đ', 'placeholder-grocery.svg'],
            ].map(([name, price, img]) => (
              <li key={name} className="overflow-hidden rounded-well border border-line bg-white">
                <img src={`/assets/rec/${img}`} alt="" loading="lazy" className="aspect-[4/3] w-full bg-well object-cover" />
                <div className="p-2.5">
                  <p className="line-clamp-2 text-[13px] font-bold leading-tight">{name}</p>
                  <p className="num mt-1 text-[13px] font-bold text-primary">{price}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-body">Dữ liệu mẫu. Giá chỉ để tham khảo và có thể khác trên ứng dụng bên thứ ba.</p>
        </Card>

        <Card span="md:col-span-4" title="Streak theo nhịp của bạn" body="Mỗi ngày chi trong mục tiêu là một ô. Mốc thưởng điều chỉnh theo thói quen chi tiêu của từng người.">
          <WeekDots compact />
          <p className="mt-4 flex items-center gap-2 text-[15px] font-bold">
            <Icon name="flame" size={18} className="text-primary" /> 6 ngày liền
          </p>
        </Card>

        <Card
          span="md:col-span-8"
          title="Trợ lý không tự đưa ra con số"
          body="Số liệu do hệ thống tính, trợ lý chỉ diễn đạt lại. Câu trả lời có số tiền không khớp sẽ bị chặn và thay bằng câu mẫu đúng số."
        >
          <ol className="grid gap-2 sm:grid-cols-3">
            <li className="rounded-well bg-well p-3">
              <p className="text-[13px] font-semibold text-body">Hệ thống tính</p>
              <p className="num mt-1 text-[15px] font-bold">Ăn uống còn 240.000đ</p>
            </li>
            <li className="rounded-well bg-success/10 p-3">
              <p className="flex items-center gap-1 text-[13px] font-semibold text-success">
                <Icon name="check" size={14} /> Khớp số, hiển thị
              </p>
              <p className="mt-1 text-[15px] font-bold">“Bạn còn 240.000đ cho ăn uống.”</p>
            </li>
            <li className="rounded-well bg-danger/10 p-3">
              <p className="flex items-center gap-1 text-[13px] font-semibold text-danger">
                <Icon name="x" size={14} /> Lệch số, bị chặn
              </p>
              <p className="mt-1 text-[15px] font-bold text-heading/60 line-through decoration-danger/70">“Bạn còn 300.000đ…”</p>
            </li>
          </ol>
          <p className="mt-3 flex items-center gap-2 text-[14px] text-body">
            <Icon name="lock" size={16} className="text-primary" /> Trợ lý chỉ nhận số liệu theo danh mục, không nhận tên, email hay nơi bạn mua hàng.
          </p>
        </Card>
      </div>
    </section>
  );
}

// ───────── Cách hoạt động ─────────

function Steps() {
  const steps = [
    ['Đặt ngân sách theo danh mục', 'Mỗi danh mục như Ăn uống, Di chuyển, Mua sắm có một hạn mức và một mức ưu tiên.', 'Ví biết khoản nào bạn sẵn sàng cắt trước.'],
    ['Ghi chi tiêu, Ví đổi nét mặt', 'Mỗi khoản chi được cộng vào danh mục và cập nhật trạng thái ngay khi lưu.', 'Nhìn Ví là biết hôm nay ổn hay không.'],
    ['Cân lại khi lỡ vượt', 'Chọn một gợi ý chuyển hạn mức từ danh mục còn dư.', 'Ngân sách cân bằng lại, Ví yên tâm.'],
  ];
  return (
    <section id="cach-hoat-dong" className="scroll-mt-20 border-y border-line bg-white">
      <div className="mx-auto max-w-content px-5 py-16 md:px-8 md:py-24">
        <h2 className="text-balance max-w-[18ch] text-[clamp(2rem,3.75vw,3.2rem)] font-bold leading-[1.08] tracking-[-0.035em]">Ba bước, không cần đọc báo cáo</h2>
        <ol className="mt-10 grid gap-4 md:grid-cols-3 md:gap-5">
          {steps.map(([title, body, out], i) => (
            <li key={title} className="flex flex-col rounded-panel bg-canvas p-5 md:p-6">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-[15px] font-bold text-white" aria-hidden>
                {i + 1}
              </span>
              <h3 className="mt-4 text-[19px] font-bold leading-tight tracking-[-0.02em]">{title}</h3>
              <p className="mt-2 text-[15px] leading-[1.6] text-body">{body}</p>
              <p className="mt-4 border-t border-line pt-3 text-[14px] font-semibold text-primary">{out}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ───────── Trợ lý làm việc thế nào ─────────

const AGENT_SPECS: [string, string][] = [
  ['14', 'công cụ chuyên biệt'],
  ['100%', 'con số do engine tất định tính'],
  ['≤ 4 giây', 'mỗi lượt, có phương án dự phòng'],
  ['0', 'thao tác ghi không qua người dùng'],
];

const PIPELINE: { icon: string; term: string; body: string }[] = [
  { icon: 'shield', term: 'Input guard', body: 'Lọc prompt injection, câu lệnh đổi vai, truy vấn dữ liệu người khác' },
  { icon: 'chat', term: 'Planner', body: 'Mô hình ngôn ngữ hiểu ý định và chọn công cụ' },
  { icon: 'settings', term: 'Tool calling', body: '14 công cụ chỉ đọc, tham số kiểm bằng schema' },
  { icon: 'receipt', term: 'Deterministic engine', body: 'Code tính mọi con số từ giao dịch thật' },
  { icon: 'check', term: 'Output guard', body: 'Number guard, chặn PII, link, câu nhận đã thao tác' },
];

const MODULES: { icon: string; title: string; term: string; body: string; tools: string }[] = [
  {
    icon: 'receipt',
    title: 'Tra cứu có căn cứ',
    term: 'Grounded retrieval',
    body: 'Trả lời từ dữ liệu ngân sách của chính người dùng, không suy đoán.',
    tools: 'Tổng quan tháng · Từng danh mục · Chi theo kỳ · Giao dịch gần đây',
  },
  {
    icon: 'refresh',
    title: 'Mô phỏng và dự báo',
    term: 'What-if & forecasting',
    body: 'Tính trước tác động của một quyết định chi tiêu trước khi tiền ra khỏi ví.',
    tools: 'Tính thử khoản chi · Tính thử hạn mức · Mức chi an toàn/ngày · Dự báo cuối tháng · So cùng kỳ',
  },
  {
    icon: 'transfer',
    title: 'Cố vấn tái phân bổ',
    term: 'Reallocation advisor',
    body: 'Đề xuất bù phần vượt từ danh mục còn dư, theo mức ưu tiên người dùng đặt.',
    tools: 'Gợi ý cân lại · Lịch sử tái phân bổ',
  },
  {
    icon: 'tag',
    title: 'Gợi ý theo ngân sách',
    term: 'Budget-aware recommendations',
    body: 'Món ăn, combo đi chợ, sản phẩm nằm trong số tiền còn lại, kèm thẻ mở ứng dụng đối tác.',
    tools: 'Ăn uống · Đi chợ · Mua sắm',
  },
  {
    icon: 'lock',
    title: 'Con người quyết định',
    term: 'Human-in-the-loop',
    body: 'Agent chỉ đọc. Yêu cầu thêm, sửa, chuyển được dẫn tới đúng màn hình để người dùng tự xác nhận.',
    tools: 'Thêm/sửa giao dịch · Chuyển hạn mức · Sửa ngân sách · Nhập CSV',
  },
  {
    icon: 'shield',
    title: 'Vận hành bền vững',
    term: 'Resilience by design',
    body: 'Giới hạn bước và thời gian, tự sửa một lần khi bị chặn, lỗi bất kỳ chuyển sang câu trả lời tất định đúng số.',
    tools: 'Deadline 4 giây · Tối đa 6 lần gọi công cụ · Fallback tất định',
  },
];

function Assistant() {
  const ref = useRef<HTMLOListElement>(null);
  const [run, setRun] = useState(false);
  const [instant, setInstant] = useState(false);

  // Dòng xử lý sáng lần lượt một lần khi lọt vào màn hình; nội dung luôn hiển thị sẵn.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      setInstant(true);
      setRun(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setRun(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <section id="tro-ly" className="mx-auto max-w-content scroll-mt-20 px-5 py-16 md:px-8 md:py-28">
      <h2 className="text-balance max-w-[20ch] text-[clamp(2rem,3.75vw,3.2rem)] font-bold leading-[1.08] tracking-[-0.035em]">
        Agent tài chính trả lời bằng số liệu có căn cứ
      </h2>
      <p className="mt-4 max-w-[60ch] text-[17px] leading-[1.6] text-body">
        Tool-calling agent chạy trên dữ liệu ngân sách của từng người dùng. Mô hình ngôn ngữ chỉ lập kế hoạch và diễn đạt; mọi phép tính do engine tất định đảm nhiệm, mọi câu trả lời được kiểm trước khi gửi.
      </p>

      <dl className="mt-10 grid grid-cols-2 border-y border-line md:grid-cols-4">
        {AGENT_SPECS.map(([v, k], i) => (
          <div key={k} className={`py-5 pr-4 md:py-6 ${i % 2 ? 'pl-4 md:pl-6' : ''} ${i >= 2 ? 'border-t border-line md:border-t-0' : ''} ${i > 0 ? 'md:border-l md:border-line md:pl-6' : ''} ${i === 1 ? 'border-l border-line' : ''} ${i === 3 ? 'border-l border-line' : ''}`}>
            <dt className="sr-only">{k}</dt>
            <dd>
              <span className="num block text-[clamp(1.75rem,3vw,2.5rem)] font-bold leading-none tracking-[-0.03em] text-primary">{v}</span>
              <span className="mt-2 block text-[14px] leading-snug text-body">{k}</span>
            </dd>
          </div>
        ))}
      </dl>

      <figure className="mt-10 rounded-[24px] border border-line bg-white p-5 shadow-lift md:p-7">
        <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="text-[17px] font-bold">Mỗi câu hỏi đi qua 5 lớp</span>
          <span className="text-[13px] text-body">Lớp nào không đạt, người dùng nhận câu trả lời tất định đúng số</span>
        </figcaption>
        <ol ref={ref} className="relative mt-5 grid gap-3 md:grid-cols-5 md:gap-0">
          {/* Desktop: một đường ngang nối tâm 5 biểu tượng (mỗi cột 20%) */}
          <span aria-hidden className="absolute left-5 top-[19px] hidden h-0.5 w-[80%] bg-line md:block">
            <span
              className={`block h-full w-full origin-left bg-primary ${instant ? '' : 'transition-transform duration-[1100ms] ease-[cubic-bezier(0.16,1,0.3,1)]'} ${run ? 'scale-x-100' : 'scale-x-0'}`}
            />
          </span>
          {PIPELINE.map((p, i) => (
            <li key={p.term} className="relative flex gap-3 md:flex-col md:gap-0">
              {/* Mobile: đoạn dọc nối tới lớp kế tiếp */}
              {i < PIPELINE.length - 1 && (
                <span aria-hidden className="absolute left-[19px] top-10 h-[calc(100%-28px)] w-0.5 bg-line md:hidden">
                  <span
                    className={`block h-full w-full origin-top bg-primary ${instant ? '' : 'transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]'} ${run ? 'scale-y-100' : 'scale-y-0'}`}
                    style={instant ? undefined : { transitionDelay: `${i * 220 + 120}ms` }}
                  />
                </span>
              )}
              <span
                className={`relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full ${instant ? '' : 'transition-colors duration-300'} ${run ? 'bg-primary text-white' : 'bg-blush text-primary'}`}
                style={instant ? undefined : { transitionDelay: `${i * 220}ms` }}
              >
                <Icon name={p.icon} size={18} />
              </span>
              <div className="min-w-0 pb-1 md:mt-3 md:pr-4">
                <p className="text-[15px] font-bold leading-tight">{p.term}</p>
                <p className="mt-1 text-[13.5px] leading-snug text-body">{p.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </figure>

      <ul className="mt-12 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((m) => (
          <li key={m.term} className="border-t border-line pt-5">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blush text-primary">
                <Icon name={m.icon} size={17} />
              </span>
              <div>
                <h3 className="text-[18px] font-bold leading-tight tracking-[-0.015em]">{m.title}</h3>
                <p className="mt-0.5 text-[13.5px] font-semibold text-primary">{m.term}</p>
              </div>
            </div>
            <p className="mt-3 text-[15px] leading-[1.55] text-body">{m.body}</p>
            <p className="mt-3 text-[13px] font-semibold leading-snug text-heading">{m.tools}</p>
          </li>
        ))}
      </ul>

      <p className="mt-10 max-w-[70ch] text-[13.5px] leading-snug text-body">
        Không phụ thuộc nhà cung cấp mô hình (OpenAI, Anthropic hoặc tự host). Chất lượng được đo bằng bộ đánh giá tự động, gồm 26 kịch bản tấn công red-team. Trợ lý chỉ nhận số liệu theo danh mục, không nhận tên, email hay nơi mua hàng.
      </p>
    </section>
  );
}

// ───────── Hỏi đáp ─────────

const FAQ = [
  ['Ví lấy số liệu từ đâu?', 'Từ các khoản chi và hạn mức bạn đã đặt. Hệ thống tính trạng thái từng danh mục (còn xanh, gần hết, đã vượt); Ví chỉ dựa vào trạng thái đó để chọn nét mặt và câu nói.'],
  ['Nếu trợ lý trả lời sai số thì sao?', 'Mọi câu trả lời có số tiền đều được đối chiếu với số liệu hệ thống. Nếu không khớp, câu đó bị chặn và thay bằng câu mẫu đúng số. Khi trợ lý gặp sự cố, ứng dụng vẫn trả lời bằng câu mẫu.'],
  ['Dữ liệu của tôi có được gửi cho bên thứ ba không?', 'Trợ lý chỉ nhận số liệu tổng hợp theo danh mục để diễn đạt câu trả lời, không nhận tên, email hay nơi bạn mua hàng.'],
  [`${APP_NAME} có giữ hay chuyển tiền thật không?`, `Không. ${APP_NAME} chỉ ghi nhận và phân tích chi tiêu. "Chuyển" trong gợi ý là chuyển hạn mức giữa các danh mục, không phải chuyển tiền.`],
  ['Quán ăn và sản phẩm gợi ý có thật không?', 'Trong bản demo, danh sách gợi ý là dữ liệu mẫu để minh họa cách lọc theo ngân sách. Giá chỉ để tham khảo.'],
  ['Có cần tạo tài khoản để thử không?', 'Không. Bản demo có sẵn 2 tài khoản mẫu: Minh Anh (cảnh vượt ngân sách) và Quang Huy (cảnh giữ streak). Mỗi lần mở là một bản sao riêng, bạn thao tác thoải mái mà không ảnh hưởng người khác.'],
];

function Faq() {
  return (
    <section id="hoi-dap" className="mx-auto max-w-content scroll-mt-20 px-5 py-16 md:px-8 md:py-28">
      <div className="grid gap-8 md:grid-cols-[1fr_1.4fr] md:gap-12">
        <h2 className="text-balance text-[clamp(2rem,3.75vw,3.2rem)] font-bold leading-[1.08] tracking-[-0.035em]">Câu hỏi thường gặp</h2>
        <div className="divide-y divide-line border-y border-line">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-1">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-3 text-[17px] font-bold [&::-webkit-details-marker]:hidden">
                {q}
                <Icon name="chevron-down" size={20} className="text-body transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <p className="max-w-[60ch] pb-5 text-[15px] leading-[1.6] text-body">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ───────── CTA cuối + footer ─────────

function FinalCta() {
  return (
    <section className="mx-auto max-w-content px-5 pb-16 md:px-8 md:pb-24">
      <div className="relative overflow-hidden rounded-[28px] bg-primary px-6 py-12 text-white md:px-14 md:py-16">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-accent/60 blur-3xl" />
        <div className="relative flex flex-col items-start gap-8 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-balance max-w-[16ch] text-[clamp(2rem,3.75vw,3.2rem)] font-bold leading-[1.08] tracking-[-0.035em]">Để Ví canh ngân sách cùng bạn</h2>
            <p className="mt-3 max-w-[46ch] text-[17px] leading-[1.6] text-white/85">
              Đặt hạn mức cho từng danh mục, ghi khoản chi mỗi ngày, và để Ví báo trước khi bạn sắp chi quá tay.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
              <Link
                href={startHref()}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-well bg-white px-6 text-[16px] font-bold text-primary shadow-lift transition-transform duration-200 hover:-translate-y-px"
              >
                {startLabel()} <Icon name="arrow-right" size={18} />
              </Link>
              <Link href="/demo" className="inline-flex min-h-[44px] items-center text-[15px] font-bold text-white underline decoration-white/40 underline-offset-4 hover:decoration-white">
                Hoặc thử demo trong 30 giây
              </Link>
            </div>
          </div>
          <Vi mood="celebrate" size={168} className="self-center" />
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-content flex-col gap-4 px-5 py-8 text-[14px] text-body md:flex-row md:items-center md:justify-between md:px-8">
        <div className="flex items-center gap-3">
          <Wordmark className="text-[16px]" />
          <span>Bài dự thi MoMo Tech Contest 2026</span>
        </div>
        <nav aria-label="Chân trang">
          <ul className="flex flex-wrap gap-5 font-semibold">
            <li>
              <Link href={startHref()} className="hover:text-primary">
                {startLabel()}
              </Link>
            </li>
            <li>
              <Link href="/demo" className="hover:text-primary">
                Dùng thử demo
              </Link>
            </li>
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="hover:text-primary">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
