import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { formatVND, isFixedCost, type StreakDay, type StreakHistoryResponse, type StreakProfile, type StreakResponse, type TransactionView, type WeekPlanResponse, type BadgeVoucher, badgeVoucherReward, BADGE_VOUCHER_DAYS } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { parseAmount } from '../components/BudgetForm';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { GroupCard } from '../components/GroupCard';
import { FEATURES } from '../app/features';
import { TodayShopping, useWeekPlan, WeekStrip } from '../components/WeekPlan';
import { PageHeader } from '../components/PageHeader';
import { StreakTipCard } from '../components/StreakTip';
import { Flame, Medal } from '../components/StreakArt';
import { useCountUp } from '../components/useCountUp';
import { Vi } from '../components/Vi';
import { Link, navigate } from '../router';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const STATUS_LABEL: Record<StreakDay['status'], string> = { met: 'Trong mức', missed: 'Chi quá mức', no_data: 'Không chi', no_goal: 'Chưa có ngân sách' };
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/**
 * /streak = Thử thách tuần (gộp thử thách tuần và streak, UAT 30/11): chuỗi ngày, mức từng ngày trong tuần, mục tiêu
 * thẻ cách giữ chuỗi hôm nay (hỏi thêm trợ lý trong bảng trượt), mức chi hôm nay (sửa được) kèm gợi ý vừa phần còn lại, heatmap 30 ngày, thang mốc cá nhân hoá.
 * Báo cáo hôm qua và danh sách 7 ngày qua đã bỏ (Linh góp ý 02/12).
 */
const ddmmOf = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function Streak() {
  const { streak, error, refresh, mood, dash } = useApp();
  const week = useWeekPlan();
  // Đến bằng liên kết có neo (vd /streak#shop-h): cuộn tới đúng phần khi dữ liệu đã có
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (week.plan && id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [week.plan]);
  const [history, setHistory] = useState<StreakDay[] | null>(null);
  // Chuyển giữa các tháng ngân sách cho lịch (Linh 02/12); null = tháng này
  const [calMonth, setCalMonth] = useState<string | null>(null);
  const [period, setPeriod] = useState<StreakHistoryResponse['period'] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const pick = (date: string) => setSelected((cur) => (cur === date ? null : date));
  const selectedDay = history?.find((d) => d.date === selected) ?? null;

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    try {
      const month = calMonth ?? dash?.month;
      const r = month ? await api.streakMonth(month) : await api.streakHistory(30);
      setHistory(r.days);
      setPeriod(r.period ?? null);
    } catch (e) {
      setHistoryError((e as Error).message);
    }
  }, [calMonth, dash?.month]);
  // Thêm khoản chi bằng nút + ngay trên màn này → streak đổi → tải lại heatmap
  useEffect(() => {
    monthCache.clear(); // khoản chi mới làm danh sách theo ngày cũ đi
    void loadHistory();
  }, [loadHistory, streak?.today_spent, streak?.daily_goal]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Thử thách" large />
      {!streak ? (
        <LoadState error={error} onRetry={() => void refresh()} what="chuỗi ngày" />
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-10 pt-4">
          <Hero streak={streak} mood={mood?.mood ?? 'calm'} />
          {week.plan && <WeekStrip plan={week.plan} />}
          {/* Khối "Mức chi hôm nay" cũ trùng số với thẻ này (Linh 02/12): phần riêng của nó (sửa mức, thanh tiến độ, ghi chú tự tính) gắn vào thẻ */}
          <StreakTipCard extra={<TodayGoal streak={streak} />} />
          {week.plan && streak.daily_goal !== null && (
            <section className="rounded-panel bg-white p-5 shadow-panel">
              <TodayShopping plan={week.plan} />
            </section>
          )}
          {FEATURES.groupStreak && <GroupCard invite />}
          <section className="scroll-mt-4 rounded-panel bg-white p-5 shadow-panel" aria-labelledby="heat-h">
            {/* Lịch theo tháng ngân sách, có nút chuyển tháng; chạm một ngày để xem các khoản của ngày đó (Linh 02/12) */}
            <div className="-mx-2 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => period?.prev && (setSelected(null), setCalMonth(period.prev))}
                disabled={!period?.prev}
                aria-label="Tháng trước"
                className="grid h-11 w-11 place-items-center rounded-full text-heading hover:bg-well disabled:opacity-30"
              >
                <Icon name="chevron-left" size={20} />
              </button>
              <h2 id="heat-h" className="num text-[15px] font-bold">
                {period ? `Tháng ${ddmmOf(period.start)} – ${ddmmOf(period.end)}` : '30 ngày gần nhất'}
              </h2>
              <button
                type="button"
                onClick={() => period?.next && (setSelected(null), setCalMonth(period.next === dash?.month ? null : period.next))}
                disabled={!period?.next}
                aria-label="Tháng sau"
                className="grid h-11 w-11 place-items-center rounded-full text-heading hover:bg-well disabled:opacity-30"
              >
                <Icon name="chevron-right" size={20} />
              </button>
            </div>
            {history && <p className="mt-0.5 text-[13px] text-body">Chạm vào một ngày để xem các khoản đã chi.</p>}
            {history ? (
              <>
                <Heatmap days={history} selected={selected} onSelect={(d) => pick(d)} />
                {selectedDay && <DayDetail key={selectedDay.date} day={selectedDay} onClose={() => setSelected(null)} />}
              </>
            ) : (
              <LoadState error={historyError} onRetry={() => void loadHistory()} what="lịch sử" />
            )}
          </section>
          <Milestones streak={streak} />
        </div>
      )}
    </div>
  );
}

function Hero({ streak, mood }: { streak: StreakResponse; mood: Parameters<typeof Vi>[0]['mood'] }) {
  const n = streak.streak_count;
  const next = streak.next_milestone;
  const prev = Math.max(0, ...streak.milestones.filter((m) => m <= n));
  const shown = useCountUp(n, 'streak-count', 900);
  // Hôm nay đã chi quá mức thì nói điều đó trước, không mời "bắt đầu từ hôm nay" (QC 01/12, P1).
  const goal = streak.daily_goal;
  const over = n === 0 && streak.today_status === 'over' && goal !== null;
  const zeroTitle = over ? `Hôm nay đã chi quá mức ${formatVND(Math.max(0, streak.today_spent - goal))}` : 'Bắt đầu chuỗi ngày từ hôm nay';
  return (
    <section className="band rise-in relative overflow-hidden rounded-panel p-5 text-center text-white shadow-lift">
      <div className="relative flex flex-col items-center">
        <span className="vi-halo">
          <Vi mood={mood} size={80} />
        </span>
        <p className="num mt-2 flex items-center justify-center gap-2 text-balance text-[28px] font-extrabold leading-tight tracking-[-0.03em]" aria-live="polite">
          {n > 0 && <Flame size={34} />}
          <span className="sr-only">{n > 0 ? `Chuỗi ${n} ngày!` : zeroTitle}</span>
          <span aria-hidden>{n > 0 ? `Chuỗi ${shown} ngày!` : zeroTitle}</span>
        </p>
        {/* Số quan trọng nhất của màn: hôm nay còn chi được bao nhiêu, ở ngay đầu trang (QC UX 02/12, U6) */}
        {goal !== null && !over && streak.today_spent <= goal && (
          <p className="num mt-2 rounded-full bg-white/15 px-3.5 py-1.5 text-[15px] font-bold text-white">Hôm nay còn chi được {formatVND(goal - streak.today_spent)}</p>
        )}
        {n > 0 && streak.today_status === 'on_track' && <p className="mt-1.5 text-[13px] font-semibold text-white/85">Giữ trong mức tới hết ngày là chuỗi được tính cả hôm nay.</p>}
        {over && <p className="num mt-1 text-[15px] font-semibold text-white/90">Mai mình bắt đầu lại chuỗi ngày nhé.</p>}
        {/* Chưa có mục tiêu ngày thì chưa có chuỗi để đếm tới mốc */}
        {next && streak.daily_goal !== null && <NextMilestone n={n} next={next} prev={prev} />}
      </div>
    </section>
  );
}

/** Phần riêng gắn dưới thẻ hôm nay: thanh tiến độ, ghi chú cách tính và nút sửa mức (hoặc nút đặt ngân sách khi chưa có mức). */
function TodayGoal({ streak }: { streak: StreakResponse }) {
  const { updateStreak, toast, openBudget } = useApp();
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const goal = streak.daily_goal;

  if (goal === null) {
    return (
      <>
        <p className="mt-3 text-[14px] text-body">Đặt ngân sách tháng này, Ví sẽ tự chia ra mức chi cho từng ngày.</p>
        <button
          onClick={openBudget}
          className="press mt-3 min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
        >
          Thiết lập ngân sách
        </button>
      </>
    );
  }

  const parsed = parseAmount(raw);
  const valid = typeof parsed === 'number' && parsed >= 1000;
  async function save(value: number | null) {
    setBusy(true);
    try {
      const s = await api.setStreakGoal(value);
      updateStreak(s);
      setEditing(false);
      toast(value === null ? `Đã dùng lại mức tự tính: ${formatVND(s.daily_goal ?? 0)}` : `Đã cập nhật mức chi hôm nay: ${formatVND(value)}`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setBusy(false);
    }
  }

  const spent = streak.today_spent;
  const pct = Math.min(1, spent / goal);
  const bar = spent > goal ? 'bg-danger' : pct >= 0.9 ? 'bg-caution' : 'bg-success';
  return (
    <div className="mt-3">
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void save(parsed as number);
          }}
        >
          <label htmlFor="goal" className="text-[13px] font-semibold text-body">
            Mức chi hôm nay
          </label>
          <div className={`mt-1 flex items-baseline gap-1 rounded-well border bg-canvas px-3 ${raw && !valid ? 'border-danger' : 'border-line focus-within:border-primary'}`}>
            <input
              id="goal"
              autoFocus
              inputMode="numeric"
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={goal.toLocaleString('vi-VN')}
              aria-invalid={raw && !valid ? true : undefined}
              className="num min-h-[48px] min-w-0 flex-1 bg-transparent text-[20px] font-extrabold text-heading outline-none placeholder:text-body/50"
            />
            <span className="text-[17px] font-bold text-body">đ</span>
          </div>
          {raw && !valid && <p className="mt-1 text-[13px] font-semibold text-danger">Vui lòng nhập số tiền hợp lệ.</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setEditing(false)} className="min-h-[44px] rounded-well px-4 text-[15px] font-bold text-body hover:bg-well">
              Hủy
            </button>
            <button disabled={!valid || busy} className="press min-h-[44px] flex-1 rounded-well bg-primary text-[15px] font-bold text-white hover:bg-accent disabled:opacity-50">
              {busy ? 'Đang lưu…' : 'Lưu mức chi'}
            </button>
          </div>
          {streak.goal_overridden && streak.auto_goal !== null && (
            <button
              type="button"
              onClick={() => void save(null)}
              disabled={busy}
              className="num mt-2 min-h-[40px] w-full rounded-well text-[14px] font-semibold text-primary hover:bg-blush"
            >
              Dùng mức tự tính ({formatVND(streak.auto_goal)})
            </button>
          )}
        </form>
      ) : (
        <>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-line/70" aria-hidden>
            <div className={`bar-in h-full rounded-full transition-[width] duration-700 ease-out ${bar}`} style={{ width: `${pct * 100}%` }} />
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-body">
            {streak.goal_overridden
              ? 'Mục tiêu bạn tự đặt.'
              : streak.auto_goal !== null && goal > streak.auto_goal
                ? `Tự tính: ${formatVND(streak.auto_goal)} mỗi ngày, tuần này nới thêm ${formatVND(goal - streak.auto_goal)} để bạn dễ giữ chuỗi.`
                : 'Tự tính: số tiền chi tự do trong tháng chia đều cho mỗi ngày.'}{' '}
            Không tính mục Hóa đơn &amp; Tiện ích (điện, nước...).
          </p>
          <button
            type="button"
            onClick={() => {
              setRaw('');
              setEditing(true);
            }}
            className="mt-1 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-1 text-[13.5px] font-semibold text-primary hover:underline"
          >
            <Icon name="edit" size={16} /> Sửa mức chi hôm nay
          </button>
        </>
      )}
    </div>
  );
}

/** Từ mốc vừa qua tới mốc kế tiếp: thanh nạp dần, mỗi ngày còn thiếu là một vạch. */
function NextMilestone({ n, next, prev }: { n: number; next: number; prev: number }) {
  const span = Math.max(1, next - prev);
  const done = Math.min(span, Math.max(0, n - prev));
  return (
    <div className="mt-4 w-full max-w-[300px]">
      <div className="flex items-center justify-between text-[12px] font-semibold text-white/75">
        <span>{prev > 0 ? `Mốc ${prev}` : 'Bắt đầu'}</span>
        <span className="flex items-center gap-1 text-gold">
          <Icon name="trophy" size={14} /> Mốc {next}
        </span>
      </div>
      <div
        className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/15"
        role="progressbar"
        aria-valuemin={prev}
        aria-valuemax={next}
        aria-valuenow={n}
        aria-label={`Tiến tới mốc ${next} ngày`}
      >
        <div className="ms-fill bar-in h-full rounded-full bg-gradient-to-r from-gold to-[#FFE7A6]" style={{ width: `${(done / span) * 100}%` }} />
        {span <= 14 &&
          Array.from({ length: span - 1 }, (_, i) => (
            <span key={i} aria-hidden className="absolute top-0 h-full w-px bg-plum/30" style={{ left: `${((i + 1) / span) * 100}%` }} />
          ))}
      </div>
      <p className="num mt-1.5 text-[14px] text-white/85">
        Còn {next - n} ngày chi trong mức nữa là tới mốc {next} ngày
      </p>
    </div>
  );
}

const CELL: Record<StreakDay['status'], string> = {
  met: 'bg-success/[0.16] text-successink',
  missed: 'bg-danger/[0.12] text-dangerink',
  no_data: 'bg-well text-body',
  no_goal: 'bg-well/60 text-body/60',
};

function Heatmap({ days, selected, onSelect }: { days: StreakDay[]; selected: string | null; onSelect: (date: string) => void }) {
  // Tháng cũ (Linh 02/12: chuyển tháng) không có hôm nay; tháng này thì ngày cuối danh sách là hôm nay
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const lead = (weekday(days[0]!.date) + 6) % 7; // thứ hai đứng đầu hàng
  return (
    <>
      <div className="mt-4 grid grid-cols-7 gap-2 text-center" aria-hidden>
        {WEEKDAYS.map((w) => (
          <span key={w} className="text-[12px] font-semibold text-body">
            {w}
          </span>
        ))}
      </div>
      <ol className="mt-2 grid grid-cols-7 gap-2" aria-label="Lịch 30 ngày, chạm một ngày để xem chi tiêu">
        {Array.from({ length: lead }, (_, i) => (
          <li key={`pad${i}`} aria-hidden />
        ))}
        {days.map((d, i) => {
          // Hôm nay có viền; tô màu theo trạng thái đến giờ (đạt đã được cộng vào streak), chưa chi thì để trắng
          const isToday = d.date === today;
          const isSel = d.date === selected;
          const col = (lead + i) % 7;
          const cls = isToday && d.status === 'no_data' ? 'cell-today bg-white text-heading' : CELL[d.status];
          const money = d.goal !== null && d.status !== 'no_goal' ? `${formatVND(d.spent)} (mức ${formatVND(d.goal)})` : null;
          const side = col <= 1 ? 'left-0' : col >= 5 ? 'right-0' : 'left-1/2 -translate-x-1/2';
          return (
            <li key={d.date} className="cell-in" style={{ '--i': i } as CSSProperties}>
              <button
                type="button"
                onClick={() => onSelect(d.date)}
                aria-pressed={isSel}
                aria-label={`${DAY_NAMES[weekday(d.date)]} ${dm(d.date)}${isToday ? ' (hôm nay)' : ''}: ${STATUS_LABEL[d.status]}${money ? `, chi ${money}` : ''}`}
                className={`group relative grid aspect-square w-full place-items-center rounded-[10px] text-[12.5px] font-bold before:absolute before:-inset-[4px] before:content-[''] transition-transform duration-150 hover:-translate-y-0.5 ${cls} ${isSel ? 'ring-2 ring-heading ring-offset-2' : isToday ? 'ring-2 ring-primary ring-offset-1' : ''}`}
              >
                <span className="num">{Number(d.date.slice(8, 10))}</span>
                {/* Tooltip khi rê chuột / focus bàn phím; trên điện thoại chạm để mở chi tiết bên dưới */}
                <span
                  role="presentation"
                  className={`pointer-events-none absolute bottom-[calc(100%+8px)] z-20 w-max max-w-[180px] rounded-[10px] bg-heading px-2.5 py-1.5 text-left text-[12px] font-semibold leading-snug text-white opacity-0 shadow-lift transition-[opacity,translate] duration-150 [translate:0_4px] group-hover:opacity-100 group-hover:[translate:0_0] group-focus-visible:opacity-100 group-focus-visible:[translate:0_0] ${side}`}
                >
                  <span className="block">
                    {DAY_NAMES[weekday(d.date)]} {dm(d.date)} · {STATUS_LABEL[d.status]}
                  </span>
                  {money && <span className="num block font-medium text-white/80">{money}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-body">
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-success/[0.16] ring-1 ring-success/40" aria-hidden /> Trong mức
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-danger/[0.12] ring-1 ring-danger/40" aria-hidden /> Chi quá mức
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-well ring-1 ring-line" aria-hidden /> Không chi / chưa có dữ liệu
        </li>
      </ul>
    </>
  );
}

/** Cache giao dịch theo tháng trong phiên: chạm qua lại các ngày cùng tháng không tải lại. */
const monthCache = new Map<string, Promise<TransactionView[]>>();
function monthItems(month: string): Promise<TransactionView[]> {
  let p = monthCache.get(month);
  if (!p) {
    p = api.transactions(month).then((r) => r.items);
    p.catch(() => monthCache.delete(month));
    monthCache.set(month, p);
  }
  return p;
}

/** Chi tiết một ngày trong lịch streak: các khoản chi của ngày đó, khoản nào được tính vào mục tiêu ngày. */
function DayDetail({ day, onClose }: { day: StreakDay; onClose: () => void }) {
  const [items, setItems] = useState<TransactionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const month = day.date.slice(0, 7);
  const load = useCallback(() => {
    setError(null);
    monthItems(month).then(
      (all) => setItems(all.filter((t) => t.date === day.date)),
      (e: Error) => setError(e.message),
    );
  }, [month, day.date]);
  useEffect(load, [load]);

  const tone = day.status === 'met' ? 'bg-success/[0.14] text-successink' : day.status === 'missed' ? 'bg-danger/[0.12] text-dangerink' : 'bg-well text-body';
  return (
    <div className="rise-in mt-5 rounded-well border border-line bg-canvas p-4" role="region" aria-label={`Chi tiêu ${dm(day.date)}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-bold">
            {DAY_NAMES[weekday(day.date)]}, {dm(day.date)}
          </p>
          <p className="num mt-0.5 text-[13px] text-body">
            {day.goal !== null ? (
              <>
                Đã chi <span className="font-bold text-heading">{formatVND(day.spent)}</span> / mức {formatVND(day.goal)}
              </>
            ) : (
              'Tháng này chưa có ngân sách'
            )}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold ${tone}`}>{STATUS_LABEL[day.status]}</span>
        <button onClick={onClose} aria-label="Đóng chi tiết ngày" className="-mr-2 -mt-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-body hover:bg-well">
          <Icon name="x" size={18} />
        </button>
      </div>
      {error ? (
        <p className="mt-3 text-[13px] text-body">
          Chưa tải được các khoản chi.{' '}
          <button onClick={load} className="font-semibold text-primary underline-offset-2 hover:underline">
            Thử lại
          </button>
        </p>
      ) : !items ? (
        <p className="mt-3 text-[13px] text-body" aria-busy>
          Đang mở sổ ngày {dm(day.date)}…
        </p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-[13px] text-body">Không có khoản chi nào ngày này.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {items.map((t) => {
            const fixed = isFixedCost(t.category);
            return (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <span className="tile-soft grid h-9 w-9 shrink-0 place-items-center rounded-well bg-white text-heading">
                  <Icon name={t.icon} size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{t.merchant || t.description || t.label}</span>
                  <span className="block truncate text-[12px] text-body">
                    {t.label}
                    {fixed && ' · hóa đơn cố định, không tính vào mức chi mỗi ngày'}
                  </span>
                </span>
                <span className={`num shrink-0 text-[14px] font-bold ${fixed ? 'text-body' : 'text-heading'}`}>{formatVND(t.amount)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Link href={`/transactions?month=${month}`} className="mt-2 inline-flex min-h-[40px] items-center gap-0.5 text-[13px] font-semibold text-primary hover:underline">
        Xem trong lịch sử giao dịch <Icon name="chevron-right" size={16} />
      </Link>
    </div>
  );
}

const PROFILE_LABEL: Record<StreakProfile, string> = { steady: 'Nhịp đều', building: 'Đang tập', recovering: 'Khởi động lại' };

/** Voucher đã nhận theo huy hiệu: mã, giá trị, đơn tối thiểu, hạn dùng; chạm để chép mã. Ưu đãi minh hoạ. */
function BadgeVouchers({ vouchers }: { vouchers: BadgeVoucher[] }) {
  const { toast } = useApp();
  if (vouchers.length === 0) return null;
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      toast(`Đã chép mã ${code}`, 'ok');
    } catch {
      toast(`Mã voucher: ${code}`, 'ok');
    }
  }
  return (
    <div className="mt-4 border-t border-line pt-4" aria-labelledby="vc-h">
      <h3 id="vc-h" className="text-[14px] font-bold text-heading">
        Voucher của bạn
      </h3>
      <ul className="mt-2 space-y-2">
        {vouchers.map((v) => (
          <li key={v.code} className={`flex items-center gap-3 rounded-well border border-dashed px-3 py-2.5 ${v.expired ? 'border-line bg-well/60 opacity-70' : 'border-gold bg-goldsoft/60'}`}>
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${v.expired ? 'bg-well text-body' : 'bg-white text-goldink'}`}>
              <Icon name="gift" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="num block text-[14px] font-bold leading-snug text-heading">{v.title}</span>
              <span className="num block text-[12px] text-body">
                Huy hiệu {v.days} ngày · đơn từ {formatVND(v.min_spend)} · {v.expired ? `hết hạn ${dm(v.expires)}` : `dùng tới ${dm(v.expires)}`}
              </span>
            </span>
            {!v.expired && (
              <button
                type="button"
                onClick={() => void copy(v.code)}
                aria-label={`Chép mã ${v.code}`}
                className="press num min-h-[40px] shrink-0 rounded-full bg-white px-3 text-[12.5px] font-bold tracking-wide text-goldink ring-1 ring-gold/60 hover:bg-gold/20"
              >
                {v.code}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12px] leading-snug text-body">Ưu đãi minh hoạ để thử tính năng, chưa phải voucher thật của MoMo.</p>
    </div>
  );
}

function Milestones({ streak }: { streak: StreakResponse }) {
  // Thang của tuần này, cộng huy hiệu đã đạt ở thang cũ (không bao giờ mất)
  const marks = [...new Set([...streak.milestones, ...streak.badges.map((b) => b.days)])].sort((a, b) => a - b);
  const nextMark = marks.find((m) => !streak.badges.some((b) => b.days === m)) ?? null;
  return (
    <section className="rounded-panel bg-white p-5 shadow-panel" aria-labelledby="ms-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="ms-h" className="text-[15px] font-bold">
          Huy hiệu
        </h2>
        <span className="rounded-full bg-goldsoft px-2.5 py-0.5 text-[12px] font-semibold text-goldink">{PROFILE_LABEL[streak.profile]}</span>
      </div>
      {/* Dòng dưới tiêu đề nói huy hiệu đổi được gì (QC 02/12); lý do chọn các mốc chuyển xuống phần mở thêm */}
      <p className="num mt-1 text-[13px] leading-snug text-body">
        Mỗi huy hiệu là một voucher giảm giá khi trả bằng MoMo, dùng được {BADGE_VOUCHER_DAYS} ngày kể từ ngày đạt. Mốc càng xa, voucher giảm càng nhiều.
      </p>
      {nextMark !== null && (
        <p className="num mt-2 flex items-start gap-1.5 rounded-well bg-goldsoft px-3 py-2 text-[13px] font-semibold leading-snug text-goldink">
          <Icon name="gift" size={16} className="mt-px shrink-0" /> Đạt huy hiệu {nextMark} ngày để nhận voucher giảm {formatVND(badgeVoucherReward(nextMark).value)} cho đơn từ{' '}
          {formatVND(badgeVoucherReward(nextMark).minSpend)} khi trả bằng MoMo nhé
        </p>
      )}
      <ul className="mt-3 grid grid-cols-3 gap-2">
        {marks.map((m, i) => {
          const got = streak.badges.find((b) => b.days === m);
          const fresh = !!got && streak.just_earned.includes(got.code);
          return (
            <li
              key={m}
              className={`medal-host rise-in flex flex-col items-center rounded-well px-2 pb-3 pt-2.5 text-center ${got ? 'bg-goldsoft text-goldink' : 'bg-well text-body'} ${fresh ? 'ring-2 ring-gold' : ''}`}
              style={{ '--i': i } as CSSProperties}
              aria-label={got ? `Đã đạt mốc ${m} ngày` : `Chưa đạt mốc ${m} ngày`}
            >
              <Medal days={m} earned={!!got} fresh={fresh} size={52} />
              <span className="mt-1 text-[14px] font-bold">{m} ngày</span>
              {got ? (
                <span className="num text-[12px] text-body">{dm(got.earned_at.slice(0, 10))}</span>
              ) : (
                <span className="num text-[12px] text-body">Giảm {formatVND(badgeVoucherReward(m).value)}</span>
              )}
            </li>
          );
        })}
      </ul>
      <details className="group mt-3">
        <summary className="flex min-h-[40px] cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-primary [&::-webkit-details-marker]:hidden">
          Vì sao là các mốc này?
          <Icon name="chevron-down" size={14} className="transition-transform group-open:rotate-180" />
        </summary>
        <p className="pb-1 text-[13px] leading-snug text-body">{streak.reason}</p>
      </details>
      <BadgeVouchers vouchers={streak.vouchers ?? []} />
    </section>
  );
}
