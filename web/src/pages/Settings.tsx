import { useEffect, useState, type ReactNode } from 'react';
import { formatVND, MEMORY_MAX_NOTES, type BudgetResponse, type MemoryNote, type PaidTodayResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { APP_NAME } from '../components/Budget';
import { CsvImport } from '../components/CsvImport';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { SheetFrame } from '../components/Sheets';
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

  const [paid, setPaid] = useState(false);
  const [memory, setMemory] = useState(false);
  const openCsv = async () => {
    setCsv({ budget: null, error: null });
    try {
      setCsv({ budget: await api.budget(), error: null });
    } catch (e) {
      setCsv({ budget: null, error: (e as Error).message });
    }
  };

  if (memory) return <MemoryNotes onBack={() => setMemory(false)} onError={(m) => toast(m, 'warn')} />;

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
          <Item icon="bank" tone="gold" label="Tôi vừa nhận lương" hint="Bắt đầu kỳ ngân sách mới từ hôm nay" onClick={() => setPaid(true)} />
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
          <Item onClick={() => setMemory(true)} icon="book" tone="blush" label="Ví ghi nhớ" hint="Những điều bạn nhờ Ví nhớ khi trò chuyện" />
        </Group>

        <section className="rounded-panel bg-well p-4" aria-labelledby="privacy-h">
          <h2 id="privacy-h" className="flex items-center gap-2 text-[14px] font-bold">
            <Icon name="shield" size={18} /> Dữ liệu của bạn
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-body">
            {APP_NAME} chỉ ghi chép và tính toán ngân sách, không giữ hay chuyển tiền thật. Trợ lý không nhận tên, email hay tên nơi bạn chi; trợ lý chỉ đọc thêm những điều bạn tự nhờ Ví ghi nhớ.
          </p>
        </section>

        <button
          onClick={logout}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well border border-line bg-white text-[15px] font-bold text-danger hover:border-danger/40 hover:bg-danger/5"
        >
          <Icon name="logout" size={18} /> Đăng xuất
        </button>
      </div>
      {paid && (
        <PaidTodaySheet
          onClose={() => setPaid(false)}
          onDone={async (r) => {
            setPaid(false);
            await refresh();
            const d = (x: string) => `${x.slice(8, 10)}/${x.slice(5, 7)}`;
            toast(
              r.changed
                ? `Kỳ mới ${d(r.period_start)} → ${d(r.period_end)}${r.budget_copied ? ', giữ các mức ngân sách cũ' : ''}`
                : 'Kỳ hiện tại đã bắt đầu từ hôm nay rồi',
              'ok',
            );
          }}
        />
      )}
    </div>
  );
}

/**
 * Ví ghi nhớ: những điều người dùng nhờ trợ lý nhớ trong chat ("nhớ giúp mình là mình đang để dành cho Tết"). Chỉ xem và
 * xoá ở đây; thêm mới qua thẻ trong chat để người dùng thấy đúng câu sẽ được nhớ trước khi lưu.
 */
function MemoryNotes({ onBack, onError }: { onBack: () => void; onError: (message: string) => void }) {
  const [notes, setNotes] = useState<MemoryNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setError(null);
    try {
      setNotes((await api.memoryNotes()).notes);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const remove = async (n: MemoryNote) => {
    setBusy(n.id);
    try {
      await api.deleteMemoryNote(n.id);
      setNotes((xs) => xs?.filter((x) => x.id !== n.id) ?? null);
    } catch (e) {
      onError((e as Error).message);
      await load();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Ví ghi nhớ" onBack={onBack} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-8 pt-4">
        <p className="text-[13.5px] leading-relaxed text-body">
          Khi bạn nhắn kiểu "nhớ giúp mình là mình đang để dành cho Tết", Ví hỏi lại rồi mới lưu. Ví dùng những điều này khi trả lời ở các lần chat sau. Tối đa {MEMORY_MAX_NOTES} điều.
        </p>
        {notes === null ? (
          <LoadState error={error} onRetry={() => void load()} what="những điều Ví đang nhớ" />
        ) : notes.length === 0 ? (
          <p className="rounded-panel bg-well p-4 text-[14px] text-body">Ví chưa nhớ điều gì. Bạn thử nhắn cho Ví: "nhớ giúp mình là lương về ngày 5".</p>
        ) : (
          <ul className="divide-y divide-line rounded-panel bg-white shadow-panel">
            {notes.map((n) => (
              <li key={n.id} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
                <span className="tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-well bg-blush text-primary">
                  <Icon name="book" size={20} />
                </span>
                <span className="min-w-0 flex-1 text-[15px] text-heading">{n.text}</span>
                <button
                  onClick={() => void remove(n)}
                  disabled={busy === n.id}
                  aria-label={`Xoá ghi nhớ: ${n.text}`}
                  className="press grid h-11 w-11 shrink-0 place-items-center rounded-full text-body hover:bg-danger/5 hover:text-danger disabled:opacity-40"
                >
                  <Icon name="x" size={18} duo={false} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * "Tôi vừa nhận lương" (QC 01/12 S3): cho người nhận lương cuối tháng hoặc thu nhập không đều. Nói rõ trước khi bấm điều
 * gì sẽ đổi (kỳ mới từ hôm nay, khoản trước hôm nay thuộc kỳ trước, mức ngân sách giữ nguyên, ngày lương thành hôm nay).
 */
function PaidTodaySheet({ onClose, onDone }: { onClose: () => void; onDone: (r: PaidTodayResponse) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = new Date(Date.now() + 7 * 3600_000);
  const today = `${String(now.getUTCDate()).padStart(2, '0')}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return (
    <SheetFrame title="Tôi vừa nhận lương" onClose={onClose}>
      <ul className="mt-3 space-y-2.5 text-[14.5px] leading-snug text-heading">
        <li className="flex gap-2.5">
          <Icon name="calendar" size={18} className="mt-0.5 shrink-0 text-primary" />
          <span>
            Kỳ ngân sách mới bắt đầu từ <b className="num">hôm nay ({today})</b>.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Icon name="receipt" size={18} className="mt-0.5 shrink-0 text-primary" />
          <span>Các khoản chi trước hôm nay được tính vào kỳ trước.</span>
        </li>
        <li className="flex gap-2.5">
          <Icon name="settings" size={18} className="mt-0.5 shrink-0 text-primary" />
          <span>Các mức ngân sách giữ như hiện tại, bạn sửa lại lúc nào cũng được.</span>
        </li>
        <li className="flex gap-2.5">
          <Icon name="refresh" size={18} className="mt-0.5 shrink-0 text-primary" />
          <span>Ngày nhận lương đổi thành ngày {now.getUTCDate()}. Lần sau nhận tiền vào ngày khác thì bấm lại nút này.</span>
        </li>
      </ul>
      {err && (
        <p role="alert" className="mt-3 rounded-well bg-danger/10 px-3 py-2 text-[13.5px] text-dangerink">
          {err}
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={onClose} className="press min-h-[48px] flex-1 rounded-full border border-line bg-white text-[15px] font-semibold text-heading">
          Để sau
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              await onDone(await api.paidToday());
            } catch (e) {
              setErr((e as Error).message);
              setBusy(false);
            }
          }}
          className="press min-h-[48px] flex-[1.4] rounded-full bg-primary text-[15px] font-bold text-white disabled:opacity-60"
        >
          {busy ? 'Đang bắt đầu…' : 'Bắt đầu kỳ mới'}
        </button>
      </div>
    </SheetFrame>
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
