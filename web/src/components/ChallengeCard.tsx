import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { formatVND, type ChallengeResponse, type WeeklyChallenge } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from './Icon';

const DOW = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const seenKey = (week: string) => `vi.challenge.result.${week}`;

/**
 * Thẻ "Thử thách tuần" trên Tổng quan: đề xuất (nhận / đổi / bỏ qua), tiến độ trong tuần, và kết quả tuần trước một lần.
 * Tải lại mỗi khi dashboard đổi (vừa thêm hay sửa giao dịch) để số đã chi luôn khớp.
 */
export function ChallengeCard() {
  const { dash, toast } = useApp();
  const [data, setData] = useState<ChallengeResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);

  const apply = useCallback(
    (r: ChallengeResponse) => {
      setData(r);
      for (const code of r.just_earned) toast(`Mở khoá huy hiệu: thắng ${code.slice(10)} thử thách tuần`, 'ok');
    },
    [toast],
  );

  useEffect(() => {
    let alive = true;
    api
      .challenge()
      .then((r) => alive && apply(r))
      .catch(() => alive && setData(null)); // thẻ phụ: lỗi thì ẩn, không chặn Tổng quan
    return () => {
      alive = false;
    };
  }, [dash, apply]);

  const last = data?.last_result ?? null;
  useEffect(() => {
    if (last) setSeen(localStorage.getItem(seenKey(last.week_start)) === '1');
  }, [last]);

  async function act(action: 'accept' | 'swap' | 'skip') {
    setBusy(action);
    try {
      apply(await api.challengeAction(action));
      if (action === 'accept') toast('Đã nhận thử thách tuần này', 'ok');
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setBusy(null);
    }
  }

  const c = data?.challenge ?? null;
  const showResult = !!last && !seen;
  if (!c && !showResult) return null;
  if (c?.status === 'skipped' && !showResult) return null;

  return (
    <section className="mt-5 px-4" aria-labelledby="challenge-h">
      <div className="rise-in rounded-panel bg-white p-4 shadow-panel" style={{ '--i': 1 } as CSSProperties}>
        {showResult && last && (
          <Result
            r={last}
            onClose={() => {
              localStorage.setItem(seenKey(last.week_start), '1');
              setSeen(true);
            }}
          />
        )}
        {c && c.status !== 'skipped' && (
          <div className={showResult ? 'mt-4 border-t border-line pt-4' : ''}>
            <div className="flex items-center gap-3">
              <span className="tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-full bg-goldsoft text-goldink">
                <Icon name="trophy" size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="challenge-h" className="text-[13px] font-semibold text-body">
                  Thử thách tuần
                </h2>
                <p className="text-[16px] font-bold leading-snug">
                  {c.label} dưới <span className="num">{formatVND(c.target)}</span>
                </p>
              </div>
              {c.status === 'active' && <span className="shrink-0 rounded-full bg-well px-2.5 py-1 text-[12px] font-semibold text-body">Còn {c.days_left} ngày</span>}
              {c.status === 'lost' && <span className="shrink-0 rounded-full bg-danger/10 px-2.5 py-1 text-[12px] font-semibold text-dangerink">Đã vượt mức</span>}
            </div>
            {c.status === 'offered' ? <Offer c={c} busy={busy} onAct={act} /> : <Progress c={c} />}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Thẻ thử thách tuần trong chat ("thử thách tuần này là gì", "nhận thử thách"): cùng nút nhận / đổi / bỏ qua như thẻ ở
 * Tổng quan, gọi thẳng /api/challenge/*. Không dùng AppContext để chạy được cả trong /demo.
 */
export function ChallengeChatCard({ challenge, onChanged }: { challenge: WeeklyChallenge; onChanged?: () => void }) {
  const [c, setC] = useState<WeeklyChallenge | null>(challenge);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function act(action: 'accept' | 'swap' | 'skip') {
    setBusy(action);
    setNote(null);
    try {
      const r = await api.challengeAction(action);
      setC(r.challenge);
      setNote(action === 'accept' ? 'Đã nhận, Ví theo dõi giúp bạn tới hết Chủ Nhật.' : action === 'skip' ? 'Đã bỏ qua tuần này. Thứ Hai tới Ví đề xuất thử thách mới.' : null);
      onChanged?.();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Thử thách tuần" className="mt-2 max-w-[92%] rounded-well border border-primary/30 bg-white p-3 shadow-panel">
      {c && c.status !== 'skipped' ? (
        <>
          <div className="flex items-center gap-2.5">
            <span className="tile-soft grid h-8 w-8 shrink-0 place-items-center rounded-full bg-goldsoft text-goldink">
              <Icon name="trophy" size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold text-body">Thử thách tuần</p>
              <p className="text-[14.5px] font-bold leading-snug text-heading">
                {c.label} dưới <span className="num">{formatVND(c.target)}</span>
              </p>
            </div>
            {c.status === 'active' && <span className="shrink-0 rounded-full bg-well px-2 py-0.5 text-[11.5px] font-semibold text-body">Còn {c.days_left} ngày</span>}
            {c.status === 'lost' && <span className="shrink-0 rounded-full bg-danger/10 px-2 py-0.5 text-[11.5px] font-semibold text-dangerink">Đã vượt mức</span>}
          </div>
          {c.status === 'offered' ? <Offer c={c} busy={busy} onAct={(a) => void act(a)} /> : <Progress c={c} />}
        </>
      ) : (
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-body">
          <Icon name="check" size={15} duo={false} /> Đã bỏ qua thử thách tuần này
        </p>
      )}
      {note && (
        <p role="status" className="mt-2 text-[12.5px] text-body">
          {note}
        </p>
      )}
    </section>
  );
}

function Offer({ c, busy, onAct }: { c: WeeklyChallenge; busy: string | null; onAct: (a: 'accept' | 'swap' | 'skip') => void }) {
  return (
    <>
      <p className="mt-2.5 text-[14px] leading-relaxed text-body">{c.reason}</p>
      <button
        disabled={!!busy}
        onClick={() => onAct('accept')}
        className="press mt-3 inline-flex min-h-[48px] w-full items-center justify-center rounded-well bg-primary px-4 text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:opacity-60"
      >
        {busy === 'accept' ? 'Đang nhận…' : 'Nhận thử thách'}
      </button>
      <div className="mt-1.5 flex justify-center gap-2">
        {c.can_swap && (
          <button
            disabled={!!busy}
            onClick={() => onAct('swap')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-well px-3 text-[14px] font-semibold text-primary hover:bg-blush disabled:opacity-60"
          >
            <Icon name="refresh" size={16} /> {busy === 'swap' ? 'Đang đổi…' : 'Đổi mục chi'}
          </button>
        )}
        <button disabled={!!busy} onClick={() => onAct('skip')} className="min-h-[44px] rounded-well px-3 text-[14px] font-semibold text-body hover:bg-well disabled:opacity-60">
          Bỏ qua tuần này
        </button>
      </div>
    </>
  );
}

function Progress({ c }: { c: WeeklyChallenge }) {
  const over = c.spent > c.target;
  const pct = Math.min(1, c.target > 0 ? c.spent / c.target : 1);
  const peak = Math.max(...c.daily, c.target / 7, 1);
  const todayIdx = 7 - c.days_left;
  const left = c.target - c.spent;
  return (
    <>
      <div className="mt-3 flex items-baseline justify-between text-[13px]">
        <span className="text-body">
          Đã chi <span className="num font-bold text-heading">{formatVND(c.spent)}</span>
        </span>
        <span className={`num font-semibold ${over ? 'text-dangerink' : 'text-body'}`}>{Math.round((c.spent / Math.max(c.target, 1)) * 100)}%</span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-line/70"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={c.target}
        aria-valuenow={Math.min(c.spent, c.target)}
        aria-label={`Đã chi ${formatVND(c.spent)} trên ${formatVND(c.target)}`}
      >
        <div className={`bar-in h-full rounded-full transition-[width] duration-700 ease-out ${over ? 'bg-danger' : 'bg-gradient-to-r from-accent to-primary'}`} style={{ width: `${pct * 100}%` }} />
      </div>
      <ol className="mt-3 grid grid-cols-7 gap-1.5" aria-label="Chi theo ngày trong tuần">
        {c.daily.map((v, i) => {
          const future = i > todayIdx;
          return (
            <li key={i} className="flex flex-col items-center gap-1" aria-label={`${DOW[i]}: ${future ? 'chưa tới' : formatVND(v)}`}>
              <span className="flex h-10 w-full items-end overflow-hidden rounded-[6px] bg-well">
                {!future && v > 0 && (
                  <span className={`cell-in block w-full rounded-[6px] ${v > c.target / 7 ? 'bg-gold' : 'bg-primary/70'}`} style={{ height: `${Math.max(8, (v / peak) * 100)}%`, '--i': i } as CSSProperties} />
                )}
              </span>
              <span className={`text-[12px] font-semibold ${i === todayIdx ? 'text-primary' : 'text-body'}`}>{DOW[i]}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2.5 text-[14px] leading-relaxed text-body">
        {over
          ? c.days_left > 0
            ? `Đã vượt ${formatVND(-left)}, tuần này chưa đạt. ${c.days_left} ngày còn lại cứ giữ ${c.label} thấp để không ảnh hưởng ngân sách tháng, tuần sau Ví đề xuất mức mới.`
            : `Đã vượt ${formatVND(-left)}. Tuần sau thử lại với mức mới nhé.`
          : c.days_left > 0
            ? `Còn ${formatVND(left)} cho ${c.days_left} ngày, tức ${formatVND(Math.floor(left / c.days_left / 1000) * 1000)} mỗi ngày.`
            : 'Tuần đã kết thúc, kết quả sẽ có ở lần mở app tới.'}
      </p>
    </>
  );
}

function Result({ r, onClose }: { r: WeeklyChallenge; onClose: () => void }) {
  const won = r.status === 'won';
  return (
    <div className="flex items-start gap-3" role="status">
      <span className={`tile-soft grid h-10 w-10 shrink-0 place-items-center rounded-full ${won ? 'bg-mintsoft text-mintink' : 'bg-well text-body'}`}>
        <Icon name={won ? 'check' : 'flame'} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-bold">{won ? 'Bạn đã thắng thử thách tuần trước' : 'Tuần trước chưa giữ được mức'}</p>
        <p className="mt-0.5 text-[13px] text-body">
          {r.label}: chi <span className="num">{formatVND(r.spent)}</span> / <span className="num">{formatVND(r.target)}</span>
        </p>
      </div>
      <button onClick={onClose} aria-label="Đóng kết quả tuần trước" className="-mr-1 -mt-1 grid h-10 w-10 place-items-center rounded-full text-body hover:bg-well">
        <Icon name="x" size={18} />
      </button>
    </div>
  );
}
