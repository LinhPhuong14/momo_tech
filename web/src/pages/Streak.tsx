import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { formatVND, type StreakDay, type StreakProfile, type StreakResponse } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { parseAmount } from '../components/BudgetForm';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { GroupCard } from '../components/GroupCard';
import { PageHeader } from '../components/PageHeader';
import { Flame, Medal } from '../components/StreakArt';
import { useCountUp } from '../components/useCountUp';
import { Vi } from '../components/Vi';
import { navigate } from '../router';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const STATUS_LABEL: Record<StreakDay['status'], string> = { met: 'Đạt', missed: 'Không đạt', no_data: 'Không chi', no_goal: 'Chưa có ngân sách' };
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** /streak: US-05 / FLOW 6.1–6.2: số ngày liên tiếp, mục tiêu hôm nay (sửa được), heatmap 30 ngày, thang mốc cá nhân hóa. */
export function Streak() {
  const { streak, error, refresh, mood } = useApp();
  const [history, setHistory] = useState<StreakDay[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    try {
      setHistory((await api.streakHistory(30)).days);
    } catch (e) {
      setHistoryError((e as Error).message);
    }
  }, []);
  // Thêm khoản chi bằng nút + ngay trên màn này → streak đổi → tải lại heatmap
  useEffect(() => {
    void loadHistory();
  }, [loadHistory, streak?.today_spent, streak?.daily_goal]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Streak" large />
      {!streak ? (
        <LoadState error={error} onRetry={() => void refresh()} what="streak" />
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-8 pt-4">
          <Hero streak={streak} mood={mood?.mood ?? 'calm'} />
          <Today streak={streak} />
          <GroupCard invite />
          <section className="rounded-panel border border-line bg-white p-4 shadow-panel" aria-labelledby="heat-h">
            <h2 id="heat-h" className="text-[15px] font-bold">
              30 ngày gần nhất
            </h2>
            {history ? <Heatmap days={history} /> : <LoadState error={historyError} onRetry={() => void loadHistory()} what="lịch sử" />}
          </section>
          <Milestones streak={streak} />
          {history && <LastWeek days={history} />}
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
  return (
    <section className="band rise-in relative overflow-hidden rounded-panel p-5 text-center text-white shadow-lift">
      <div className="relative flex flex-col items-center">
        <span className="vi-halo">
          <Vi mood={mood} size={104} />
        </span>
        <p className="num mt-2 flex items-center justify-center gap-2 text-balance text-[28px] font-extrabold leading-tight tracking-[-0.03em]" aria-live="polite">
          {n > 0 && <Flame size={34} />}
          <span className="sr-only">{n > 0 ? `${n} ngày liên tiếp!` : 'Bắt đầu streak từ hôm nay'}</span>
          <span aria-hidden>{n > 0 ? `${shown} ngày liên tiếp!` : 'Bắt đầu streak từ hôm nay'}</span>
        </p>
        {/* Chưa có mục tiêu ngày thì chưa có chuỗi để đếm tới mốc */}
        {next && streak.daily_goal !== null && <NextMilestone n={n} next={next} prev={prev} />}
      </div>
    </section>
  );
}

function Today({ streak }: { streak: StreakResponse }) {
  const { updateStreak, toast } = useApp();
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const goal = streak.daily_goal;

  if (goal === null) {
    return (
      <section className="rounded-panel border border-line bg-white p-4 shadow-panel">
        <p className="text-[16px] font-bold">Chưa có mục tiêu chi tiêu ngày</p>
        <p className="mt-1 text-[14px] text-body">Đặt ngân sách tháng này, Ví sẽ tự chia ra mục tiêu cho từng ngày.</p>
        <button
          onClick={() => navigate('/budget/setup')}
          className="press mt-3 min-h-[48px] w-full rounded-well bg-primary text-[16px] font-bold text-white shadow-cta hover:bg-accent"
        >
          Thiết lập ngân sách
        </button>
      </section>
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
      toast(value === null ? `Đã dùng lại mục tiêu tự tính: ${formatVND(s.daily_goal ?? 0)}` : `Đã cập nhật mục tiêu ngày: ${formatVND(value)}`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setBusy(false);
    }
  }

  const spent = streak.today_spent;
  const left = goal - spent;
  const pct = Math.min(1, spent / goal);
  const bar = spent > goal ? 'bg-danger' : pct >= 0.9 ? 'bg-caution' : 'bg-success';
  const line =
    streak.today_status === 'over'
      ? 'Vượt mục tiêu rồi. Streak sẽ reset lúc 23:59. Cố lên ngày mai!'
      : streak.today_status === 'no_data'
        ? `Chưa chi khoản nào hôm nay. Giữ dưới ${formatVND(goal)} để lên ${streak.streak_count + 1} ngày.`
        : pct >= 0.9
          ? `Hôm nay đã chi ${formatVND(spent)} / ${formatVND(goal)}, còn ${formatVND(left)}. Cẩn thận nhé!`
          : `Hôm nay đã chi ${formatVND(spent)} / ${formatVND(goal)}. Streak đang tiếp tục!`;

  return (
    <section className="rounded-panel border border-line bg-white p-4 shadow-panel" aria-labelledby="today-h">
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void save(parsed as number);
          }}
        >
          <label htmlFor="goal" id="today-h" className="text-[13px] font-semibold text-body">
            Mục tiêu hôm nay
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
              {busy ? 'Đang lưu…' : 'Lưu mục tiêu'}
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
          <div className="flex items-center justify-between gap-2">
            <p id="today-h" className="num text-[15px] font-bold">
              Mục tiêu hôm nay: {formatVND(goal)}
            </p>
            <button
              onClick={() => {
                setRaw('');
                setEditing(true);
              }}
              aria-label="Sửa mục tiêu hôm nay"
              className="grid h-10 w-10 place-items-center rounded-full text-heading hover:bg-well"
            >
              <Icon name="edit" size={18} />
            </button>
          </div>
          <p className="num mt-1 text-[14px] text-body">
            Đã chi: <span className="font-bold text-heading">{formatVND(spent)}</span>
            {left >= 0 ? ` · Còn ${formatVND(left)}` : ` · Vượt ${formatVND(-left)}`}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-line/70" aria-hidden>
            <div className={`bar-in h-full rounded-full transition-[width] duration-700 ease-out ${bar}`} style={{ width: `${pct * 100}%` }} />
          </div>
          <p className={`mt-2 text-[14px] font-semibold leading-snug ${streak.today_status === 'over' ? 'text-danger' : 'text-heading'}`}>{line}</p>
          <p className="mt-2 text-[12.5px] text-body">
            {streak.goal_overridden
              ? 'Mục tiêu bạn tự đặt.'
              : streak.auto_goal !== null && goal > streak.auto_goal
                ? `Tự tính: ${formatVND(streak.auto_goal)} mỗi ngày, tuần này nới thêm ${formatVND(goal - streak.auto_goal)} để bạn dễ giữ chuỗi.`
                : 'Tự tính: ngân sách tháng chia đều cho từng ngày.'}{' '}
            Không tính Hóa đơn &amp; Tiện ích (chi cố định).
          </p>
        </>
      )}
    </section>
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
        Còn {next - n} ngày nữa tới mốc {next} ngày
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

function Heatmap({ days }: { days: StreakDay[] }) {
  const today = days.at(-1)?.date;
  const lead = (weekday(days[0]!.date) + 6) % 7; // thứ hai đứng đầu hàng
  return (
    <>
      <div className="mt-3 grid grid-cols-7 gap-1.5 text-center" aria-hidden>
        {WEEKDAYS.map((w) => (
          <span key={w} className="text-[11.5px] font-semibold text-body">
            {w}
          </span>
        ))}
      </div>
      <ol className="mt-1.5 grid grid-cols-7 gap-1.5" aria-label="Lịch 30 ngày">
        {Array.from({ length: lead }, (_, i) => (
          <li key={`pad${i}`} aria-hidden />
        ))}
        {days.map((d, i) => {
          // Hôm nay có viền; tô màu theo trạng thái đến giờ (đạt đã được cộng vào streak), chưa chi thì để trắng
          const isToday = d.date === today;
          const cls = isToday && d.status === 'no_data' ? 'cell-today bg-white text-heading' : CELL[d.status];
          return (
            <li
              key={d.date}
              className={`cell-in num grid aspect-square place-items-center rounded-[10px] text-[12.5px] font-bold ${cls} ${isToday ? 'ring-2 ring-primary ring-offset-1' : ''}`}
              style={{ '--i': i } as CSSProperties}
              aria-label={`${dm(d.date)}${isToday ? ' (hôm nay)' : ''}: ${STATUS_LABEL[d.status]}${d.goal !== null ? `, chi ${formatVND(d.spent)} / ${formatVND(d.goal)}` : ''}`}
            >
              {Number(d.date.slice(8, 10))}
            </li>
          );
        })}
      </ol>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-body">
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-success/[0.16] ring-1 ring-success/40" aria-hidden /> Đạt
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-danger/[0.12] ring-1 ring-danger/40" aria-hidden /> Không đạt
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[4px] bg-well ring-1 ring-line" aria-hidden /> Không chi / chưa có dữ liệu
        </li>
      </ul>
    </>
  );
}

const PROFILE_LABEL: Record<StreakProfile, string> = { steady: 'Nhịp đều', building: 'Đang tập', recovering: 'Khởi động lại' };

function Milestones({ streak }: { streak: StreakResponse }) {
  // Thang của tuần này, cộng huy hiệu đã đạt ở thang cũ (không bao giờ mất)
  const marks = [...new Set([...streak.milestones, ...streak.badges.map((b) => b.days)])].sort((a, b) => a - b);
  return (
    <section className="rounded-panel border border-line bg-white p-4 shadow-panel" aria-labelledby="ms-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="ms-h" className="text-[15px] font-bold">
          Huy hiệu
        </h2>
        <span className="rounded-full bg-goldsoft px-2.5 py-0.5 text-[12px] font-semibold text-goldink">{PROFILE_LABEL[streak.profile]}</span>
      </div>
      <p className="mt-1 text-[13px] leading-snug text-body">{streak.reason}</p>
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
              {got && <span className="num text-[11.5px] text-body">{dm(got.earned_at.slice(0, 10))}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function LastWeek({ days }: { days: StreakDay[] }) {
  const week = days.slice(-8, -1).reverse(); // 7 ngày đã qua, mới nhất trước
  return (
    <section className="rounded-panel border border-line bg-white px-4 py-2 shadow-panel" aria-labelledby="week-h">
      <h2 id="week-h" className="pt-2 text-[15px] font-bold">
        7 ngày qua
      </h2>
      <ul className="divide-y divide-line">
        {week.map((d) => (
          <li key={d.date} className="num flex items-center justify-between gap-2 py-2.5 text-[14px]">
            <span className="text-heading">
              {DAY_NAMES[weekday(d.date)]} {dm(d.date)}
            </span>
            <span className="flex items-center gap-2 text-body">
              {d.goal !== null && d.status !== 'no_data' && (
                <span>
                  {formatVND(d.spent)} / {formatVND(d.goal)}
                </span>
              )}
              <span
                className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${
                  d.status === 'met' ? 'bg-success/[0.14] text-successink' : d.status === 'missed' ? 'bg-danger/[0.12] text-dangerink' : 'bg-well text-body'
                }`}
              >
                {STATUS_LABEL[d.status]}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
