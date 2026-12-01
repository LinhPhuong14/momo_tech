import { useState, type ReactNode } from 'react';
import { formatVND, type BudgetResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { APP_NAME } from '../components/Budget';
import { CsvImport } from '../components/CsvImport';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { queueTour } from '../components/Tour';
import { periodLabel } from './Dashboard';
import { Link, navigate } from '../router';
import { getSession } from '../session';

/**
 * /settings: mục thứ 5 của thanh điều hướng trong FLOW 2.1, mở từ nút bánh răng trên Tổng quan.
 * Gom các việc không làm hằng ngày: ngân sách, lịch sử, nhập CSV, mục tiêu ngày, xem lại hướng dẫn, đăng xuất.
 */
export function Settings() {
  const { user, dash, streak, refresh, toast, logout } = useApp();
  const [csv, setCsv] = useState<{ budget: BudgetResponse | null; error: string | null } | null>(null);
  const email = getSession()?.user?.email;
  const name = user?.name ?? 'Bạn';
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('');

  const openCsv = async () => {
    setCsv({ budget: null, error: null });
    try {
      setCsv({ budget: await api.budget(), error: null });
    } catch (e) {
      setCsv({ budget: null, error: (e as Error).message });
    }
  };

  if (csv) {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Nhập giao dịch từ CSV" onBack={() => setCsv(null)} />
        {csv.budget ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4">
            <CsvImport
              month={csv.budget.month}
              categories={csv.budget.items}
              cancelLabel="Huỷ"
              onCancel={() => setCsv(null)}
              onImported={async (r) => {
                await refresh();
                setCsv(null);
                toast(`Đã nhập ${r.added.toLocaleString('vi-VN')} giao dịch${r.skipped ? `, bỏ qua ${r.skipped.toLocaleString('vi-VN')} dòng đã có` : ''}`, 'ok', { label: 'Xem', onClick: () => navigate(r.months.length === 1 && r.months[0] !== dash?.month ? `/transactions?month=${r.months[0]}` : '/transactions') });
              }}
            />
          </div>
        ) : (
          <LoadState error={csv.error} onRetry={() => void openCsv()} what="danh mục ngân sách" />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Cài đặt" back="/dashboard" />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-8 pt-4">
        <Link href="/settings/account" aria-label={`Tài khoản: ${name}${email ? `, ${email}` : ''}. Sửa hồ sơ, mật khẩu`} className="press band flex items-center gap-3 rounded-panel p-4 text-white shadow-lift">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white/20 text-[17px] font-bold ring-1 ring-white/30" aria-hidden>
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[17px] font-bold">{name}</p>
            {email && <p className="truncate text-[13.5px] text-white/80">{email}</p>}
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-0.5 text-[13px] font-semibold text-white/85">
            Tài khoản <Icon name="chevron-right" size={16} />
          </span>
        </Link>

        <Group title="Ngân sách và chi tiêu">
          <Item href="/budget/setup" icon="settings" label="Ngân sách kỳ này" hint={dash ? `${periodLabel(dash.month, dash.period?.payday)} · ${formatVND(dash.totalLimit)}` : undefined} />
          <PaydayItem
            payday={dash?.period?.payday ?? 1}
            onChange={async (p) => {
              try {
                await api.updatePayday(p);
                await refresh();
                toast(p === 1 ? 'Ngân sách tính theo tháng dương lịch' : `Kỳ ngân sách bắt đầu từ ngày ${p} hằng tháng`, 'ok');
              } catch (e) {
                toast((e as Error).message, 'warn');
              }
            }}
          />
          <Item href="/budget/setup?next=1" icon="star" tone="mint" label="Gợi ý ngân sách kỳ lương sau" hint="Dựa trên số tiền bạn đã chi" />
          <Item href="/simulate" icon="trend" tone="mint" label="Xem trước cuối kỳ lương" hint="Thử xem một khoản chi lớn ảnh hưởng thế nào" />
          <Item href="/transactions" icon="receipt" tone="neutral" label="Lịch sử giao dịch" hint="Xem, sửa hoặc xoá khoản chi" />
          <Item onClick={() => void openCsv()} icon="upload" tone="neutral" label="Nhập khoản chi từ file Excel (.csv)" hint="Xem trước rồi mới nhập, có file mẫu" />
          <Item
            href="/streak"
            icon="flame"
            tone="gold"
            label="Mục tiêu chi mỗi ngày"
            hint={streak?.daily_goal != null ? `${formatVND(streak.daily_goal)}${streak.goal_overridden ? ' · bạn tự đặt' : ' · tự tính'}` : 'Cần đặt ngân sách trước'}
          />
        </Group>

        <Group title="Tài khoản ngân hàng">
          <Item href="/banks" icon="bank" tone="gold" label="Liên kết ngân hàng" hint="Bản thử: xem số dư các tài khoản bạn thêm vào" />
          <Item href="/transfer" icon="transfer" tone="mint" label="Chuyển tiền (mô phỏng)" hint="Ví tự gợi ý mục chi (ăn uống, di chuyển...) cho mỗi khoản chuyển" />
          <Item href="/splits" icon="users" tone="blush" label="Chia tiền nhóm" hint="Đọc tin nhắn chốt đơn, tạo QR trả nợ, tự đánh dấu khi tiền về" />
        </Group>

        <Group title="Trợ giúp">
          <Item
            onClick={() => {
              queueTour();
              navigate('/dashboard');
            }}
            icon="book"
            tone="neutral"
            label="Xem lại hướng dẫn"
            hint="4 gợi ý ngắn trên màn Tổng quan"
          />
          <Item href="/chat" icon="chat" tone="mint" label="Hỏi trợ lý Ví" hint="Hỏi về ngân sách bằng tiếng Việt" />
        </Group>

        <section className="rounded-panel bg-well p-4" aria-labelledby="privacy-h">
          <h2 id="privacy-h" className="flex items-center gap-2 text-[14px] font-bold">
            <Icon name="shield" size={18} /> Dữ liệu của bạn
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-body">
            {APP_NAME} chỉ ghi chép và tính toán ngân sách, không giữ hay chuyển tiền thật. Trợ lý không nhận tên, email hay tên nơi bạn chi.
          </p>
        </section>

        <button
          onClick={logout}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well border border-line bg-white text-[15px] font-bold text-danger hover:border-danger/40 hover:bg-danger/5"
        >
          <Icon name="logout" size={18} /> Đăng xuất
        </button>
      </div>
    </div>
  );
}

/**
 * Ngày lương: kỳ ngân sách, mục tiêu ngày và streak tính từ ngày này (1 = tháng dương lịch).
 * Hàng giữ đúng nhịp của các hàng khác (icon, tên, gợi ý một dòng, giá trị bên phải). Ô chọn gốc của trình duyệt phủ
 * trong suốt lên cả hàng, nên chạm đâu cũng mở bảng chọn của hệ điều hành và trình đọc màn hình vẫn đọc đúng nhãn.
 */
function PaydayItem({ payday, onChange }: { payday: number; onChange: (p: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const value = payday === 1 ? 'Ngày 1' : payday >= 31 ? 'Cuối tháng' : `Ngày ${payday}`;
  return (
    <li className="relative flex min-h-[60px] items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-well/70 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent">
      <span className={`tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-well ${TONE.gold}`}>
        <Icon name="calendar" size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-heading">Ngày nhận lương</span>
        <span className="block truncate text-[12.5px] text-body">Ví tính ngân sách từ ngày này mỗi tháng</span>
      </span>
      <span className={`num shrink-0 text-[14px] font-semibold ${busy ? 'text-body' : 'text-primary'}`} aria-hidden>
        {busy ? 'Đang lưu…' : value}
      </span>
      <Icon name="chevron-down" size={18} className="-ml-1.5 shrink-0 text-body" />
      <select
        aria-label="Ngày nhận lương: ngân sách, mục tiêu ngày và chuỗi ngày tính từ ngày này mỗi tháng"
        value={payday}
        disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          await onChange(Number(e.target.value));
          setBusy(false);
        }}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-wait"
      >
        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>
            {d === 1
              ? 'Ngày 1 (theo tháng dương lịch)'
              : d === 31
                ? 'Cuối tháng (ngày cuối của mỗi tháng)'
                : d >= 29
                  ? `Ngày ${d} hằng tháng (tháng ngắn hơn: ngày cuối tháng)`
                  : `Ngày ${d} hằng tháng`}
          </option>
        ))}
      </select>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = `g-${title.replace(/\s+/g, '-')}`;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="px-1 text-[13px] font-bold text-body">
        {title}
      </h2>
      <ul className="mt-1.5 divide-y divide-line rounded-panel bg-white shadow-panel">{children}</ul>
    </section>
  );
}

const TONE = { blush: 'bg-blush text-primary', gold: 'bg-goldsoft text-goldink', mint: 'bg-mintsoft text-mintink', neutral: 'bg-well text-heading' } as const;

function Item({ icon, label, hint, href, onClick, tone = 'blush' }: { icon: string; label: string; hint?: string; href?: string; onClick?: () => void; tone?: keyof typeof TONE }) {
  const body = (
    <>
      <span className={`tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-well ${TONE[tone]}`}>
        <Icon name={icon} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-heading">{label}</span>
        {hint && <span className="num block truncate text-[12.5px] text-body">{hint}</span>}
      </span>
      <Icon name="chevron-right" size={18} className="shrink-0 text-body" />
    </>
  );
  const cls = 'flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-well/70 active:bg-well';
  return (
    <li>
      {href ? (
        <Link href={href} className={cls}>
          {body}
        </Link>
      ) : (
        <button onClick={onClick} className={cls}>
          {body}
        </button>
      )}
    </li>
  );
}
