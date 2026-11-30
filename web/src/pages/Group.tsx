import { useCallback, useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  COIN_MAX_GIFT_PER_DAY,
  formatVND,
  GROUP_REASON_CODES,
  GROUP_REASON_LABELS,
  PET_SHOP,
  type GroupReasonCode,
  type GroupResponse,
} from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { GroupPet } from '../components/GroupPet';
import { Icon } from '../components/Icon';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { todayVN } from '../demo/time';

type G = NonNullable<GroupResponse['group']>;
type Run = (fn: () => Promise<GroupResponse>, ok?: string) => Promise<boolean>;

const field =
  'mt-1 block min-h-[48px] w-full rounded-well border border-line bg-canvas px-4 text-base text-heading outline-none transition-colors placeholder:text-body/60 focus:border-primary';
const label = 'block text-[13px] font-semibold text-body';
const primaryBtn =
  'press inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-well bg-primary px-4 text-[15px] font-bold text-white shadow-cta hover:bg-accent disabled:bg-well disabled:text-body/70 disabled:shadow-none';
const ghostBtn = 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-well px-3 text-[14px] font-semibold text-primary hover:bg-blush disabled:opacity-50';
const MOOD_TEXT = { happy: 'đang vui', calm: 'đang chờ cả nhóm', sleepy: 'đang buồn ngủ vì chuỗi vừa đứt' } as const;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const parseMoney = (raw: string) => {
  const n = Number(raw.replace(/[^\d]/g, ''));
  return raw.trim() && Number.isFinite(n) ? n : null;
};

/** /group: chuỗi chung với bạn bè hoặc người thân. Mọi số liệu do server tính; màn chỉ hiển thị và gửi thao tác. */
export function Group() {
  const { toast, refresh } = useApp();
  const [data, setData] = useState<GroupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.group());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run: Run = async (fn, ok) => {
    setBusy(true);
    try {
      setData(await fn());
      if (ok) toast(ok, 'ok');
      return true;
    } catch (e) {
      toast((e as Error).message, 'warn');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Chuỗi chung" back="/streak" />
      {!data ? (
        <LoadState error={error} onRetry={() => void load()} what="nhóm" />
      ) : !data.group ? (
        <NoGroup run={run} busy={busy} />
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-10">
          <Hero g={data.group} />
          <div className="space-y-4 px-4">
            {data.group.nudges.length > 0 && <Nudges g={data.group} run={run} />}
            <Votes g={data.group} run={run} busy={busy} />
            <Today g={data.group} run={run} busy={busy} />
            <AskException g={data.group} run={run} busy={busy} onDone={() => void refresh()} />
            <Coins g={data.group} coins={data.coins} run={run} busy={busy} />
            <Manage g={data.group} run={run} busy={busy} />
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ title, id, children, aside, i = 0 }: { title: string; id: string; children: ReactNode; aside?: ReactNode; i?: number }) {
  return (
    <section aria-labelledby={id} className="rise-in rounded-panel border border-line bg-white p-4 shadow-panel" style={{ '--i': i } as CSSProperties}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={id} className="text-[16px] font-bold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

// ───── Chưa có nhóm ─────
function NoGroup({ run, busy }: { run: Run; busy: boolean }) {
  const [name, setName] = useState('');
  const [cap, setCap] = useState('200.000');
  const [code, setCode] = useState('');
  const capN = parseMoney(cap);
  const capOk = capN !== null && capN >= 10_000;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-10 pt-2">
      <div className="flex items-center gap-4 rounded-panel bg-mintsoft p-4">
        <span className="shrink-0">
          <GroupPet stage="egg" mood="calm" size={84} />
        </span>
        <div>
          <p className="text-[17px] font-bold leading-snug">Giữ chuỗi chi tiêu cùng nhau</p>
          <p className="mt-1 text-[14px] leading-relaxed text-body">
            Cả nhóm cùng đặt hạn mức ngày. Ngày nào mọi người đều giữ được, quả trứng của nhóm lớn thêm một chút. Ai chi ít còn được xu để mua đồ cho thú.
          </p>
        </div>
      </div>

      <Card title="Tạo nhóm mới" id="create-h">
        <form
          className="mt-3 space-y-3"
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (name.trim() && capOk) void run(() => api.createGroup({ name: name.trim(), daily_cap: capN! }), 'Đã tạo nhóm. Gửi mã mời cho người kia nhé!');
          }}
        >
          <label className={label}>
            Tên nhóm
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Ví dụ: Nhà mình" className={field} />
          </label>
          <label className={label}>
            Hạn mức ngày chung (không tính Hoá đơn)
            <span className="mt-1 flex items-baseline gap-1 rounded-well border border-line bg-canvas px-4 focus-within:border-primary">
              <input inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} className="num min-h-[48px] min-w-0 flex-1 bg-transparent text-base font-bold text-heading outline-none" />
              <span className="font-bold text-body">đ</span>
            </span>
          </label>
          {cap && !capOk && <p className="text-[13px] font-semibold text-danger">Hạn mức ngày tối thiểu 10.000đ.</p>}
          <button disabled={busy || !name.trim() || !capOk} className={primaryBtn}>
            Tạo nhóm
          </button>
        </form>
      </Card>

      <Card title="Vào nhóm bằng mã mời" id="join-h" i={1}>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length === 6) void run(() => api.joinGroup(code.trim()), 'Đã vào nhóm');
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            placeholder="ABC123"
            aria-label="Mã mời 6 ký tự"
            autoCapitalize="characters"
            className={`${field} mt-0 flex-1 font-bold tracking-[0.3em]`}
          />
          <button disabled={busy || code.length !== 6} className="press min-h-[48px] rounded-well bg-primary px-5 text-[15px] font-bold text-white hover:bg-accent disabled:bg-well disabled:text-body/70">
            Vào
          </button>
        </form>
      </Card>
    </div>
  );
}

// ───── Thú và chuỗi ─────
function Hero({ g }: { g: G }) {
  const p = g.pet;
  const pct = p.next_xp ? Math.min(1, p.xp / p.next_xp) : 1;
  return (
    <section className="band relative mx-4 mt-2 overflow-hidden rounded-[28px] px-5 pb-5 pt-4 text-white shadow-lift" aria-label="Thú nuôi và chuỗi chung">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-white/80">{g.name}</p>
          <p className="num mt-0.5 text-[40px] font-extrabold leading-none tracking-[-0.03em]">
            {g.streak} <span className="text-[18px] font-bold">ngày chung</span>
          </p>
          {g.pending && <p className="mt-1.5 inline-flex rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold">Có ngày đang chờ duyệt, chuỗi chưa đứt</p>}
        </div>
        <span className="vi-halo shrink-0">
          <GroupPet stage={p.stage} mood={p.mood} accessories={p.accessories} size={112} />
        </span>
      </div>
      <p className="mt-2 text-[14px] text-white/85">
        {p.stage === 'egg' ? 'Trứng' : 'Mầm'} {p.stage !== 'egg' ? `(${p.stage_label.toLowerCase()})` : ''} {MOOD_TEXT[p.mood]}.
      </p>
      <div className="mt-3">
        <div className="flex justify-between text-[12px] font-semibold text-white/80">
          <span>{p.stage_label}</span>
          <span className="num">{p.next_xp ? `${p.xp}/${p.next_xp} XP` : `${p.xp} XP · dạng cuối`}</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={p.next_xp ?? p.xp} aria-valuenow={p.xp} aria-label="Điểm lớn của thú">
          <div className="bar-in h-full rounded-full bg-gold" style={{ width: `${pct * 100}%` }} />
        </div>
      </div>
      {g.days.length > 0 && (
        <ol className="mt-4 flex gap-1" aria-label="Các ngày đã chốt gần đây">
          {g.days.map((d) => (
            <li key={d.date} className="flex flex-1 flex-col items-center gap-1" aria-label={`${d.date}: ${d.status === 'kept' ? 'giữ chuỗi' : 'đứt chuỗi'}`}>
              <span className={`h-6 w-full rounded-[6px] ${d.status === 'kept' ? 'bg-gold' : 'bg-white/20'}`} />
              <span className="text-[10px] font-semibold text-white/70">{DOW[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ───── Lời nhắc nhận được ─────
function Nudges({ g, run }: { g: G; run: Run }) {
  return (
    <div className="rise-in flex items-start gap-3 rounded-panel border border-gold/60 bg-goldsoft p-4" role="status">
      <Icon name="bell" size={20} className="mt-0.5 shrink-0 text-goldink" />
      <div className="min-w-0 flex-1 space-y-1">
        {g.nudges.map((n, i) => (
          <p key={i} className="text-[14px] font-semibold text-goldink">
            {n.text}
          </p>
        ))}
      </div>
      <button onClick={() => void run(() => api.seenNudges())} className="-my-1 min-h-[40px] shrink-0 rounded-well px-3 text-[13px] font-bold text-goldink hover:bg-gold/20">
        Đã xem
      </button>
    </div>
  );
}

// ───── Hôm nay của từng người ─────
function Today({ g, run, busy }: { g: G; run: Run; busy: boolean }) {
  return (
    <Card title="Hôm nay" id="today-h" aside={<span className="num text-[13px] font-semibold text-body">Hạn mức chung {formatVND(g.daily_cap)}</span>}>
      <ul className="mt-3 divide-y divide-line">
        {g.members.map((m) => {
          const over = m.pct_today > 100;
          const nudged = g.nudged_today.includes(m.id);
          return (
            <li key={m.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-blush text-[14px] font-bold text-primary">{initials(m.name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-bold">
                    {m.name}
                    {m.me && <span className="font-semibold text-body"> (bạn)</span>}
                  </p>
                  <p className="num text-[13px] text-body">
                    {m.spent_today !== null ? `${formatVND(m.spent_today)} / ${formatVND(m.cap)}` : `Đã dùng ${m.pct_today}% hạn mức`}
                  </p>
                </div>
                {!m.me && (
                  <button
                    disabled={busy || nudged}
                    onClick={() => void run(() => api.nudge(m.id), `Đã nhắc ${m.name}`)}
                    className={`${ghostBtn} shrink-0`}
                    aria-label={nudged ? `Đã nhắc ${m.name} hôm nay` : `Nhắc nhẹ ${m.name}`}
                  >
                    <Icon name="bell" size={16} /> {nudged ? 'Đã nhắc' : 'Nhắc nhẹ'}
                  </button>
                )}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line/70" aria-hidden>
                <div
                  className={`bar-in h-full rounded-full ${over ? 'bg-danger' : m.pct_today >= 90 ? 'bg-caution' : 'bg-gradient-to-r from-accent to-primary'}`}
                  style={{ width: `${Math.min(100, m.pct_today)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ───── Phiếu duyệt miễn trừ ─────
function Votes({ g, run, busy }: { g: G; run: Run; busy: boolean }) {
  const list = g.exceptions.filter((e) => e.status === 'pending' || e.date === todayVN());
  if (list.length === 0) return null;
  return (
    <Card title="Xin miễn" id="votes-h">
      <ul className="mt-3 space-y-3">
        {list.map((e) => (
          <li key={e.id} className="rounded-well bg-well p-3">
            <p className="text-[14px] font-bold">
              {e.member_name} · {GROUP_REASON_LABELS[e.reason_code]}
            </p>
            {e.reason_text && <p className="mt-0.5 text-[14px] text-body">“{e.reason_text}”</p>}
            <p className="mt-1 text-[12px] font-semibold text-body">
              {e.status === 'pending'
                ? `${e.approvals}/${e.needed} đồng ý · hạn tới hết ngày ${e.expires_on.slice(8, 10)}/${e.expires_on.slice(5, 7)}`
                : e.status === 'approved'
                  ? 'Đã được duyệt'
                  : 'Không được duyệt'}
            </p>
            {e.can_vote && (
              <div className="mt-2 flex gap-2">
                <button disabled={busy} onClick={() => void run(() => api.voteException(e.id, true), 'Đã đồng ý')} className="press min-h-[44px] flex-1 rounded-well bg-primary text-[14px] font-bold text-white hover:bg-accent disabled:opacity-60">
                  Đồng ý
                </button>
                <button disabled={busy} onClick={() => void run(() => api.voteException(e.id, false))} className="min-h-[44px] flex-1 rounded-well border border-line bg-white text-[14px] font-bold text-body hover:border-danger/40 hover:text-dangerink disabled:opacity-60">
                  Không đồng ý
                </button>
              </div>
            )}
            {e.my_vote !== null && <p className="mt-1 text-[12px] text-body">Bạn đã {e.my_vote ? 'đồng ý' : 'không đồng ý'}.</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ───── Tự xin miễn ─────
function AskException({ g, run, busy, onDone }: { g: G; run: Run; busy: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<GroupReasonCode>('treat');
  const [text, setText] = useState('');
  const left = g.exceptions_left_this_week;
  const alone = g.members.length < 2;
  return (
    <Card title="Có lý do chính đáng?" id="ask-h" aside={<span className="text-[13px] font-semibold text-body">Còn {left}/2 lần tuần này</span>}>
      {!open ? (
        <>
          <p className="mt-1.5 text-[14px] leading-relaxed text-body">Mời bạn bè, việc gấp hay ốm đau: nhờ cả nhóm duyệt để hôm nay không làm đứt chuỗi chung.</p>
          <button onClick={() => setOpen(true)} disabled={left === 0 || alone} className={`${ghostBtn} mt-2 -ml-3`}>
            {alone ? 'Cần ít nhất 2 người trong nhóm' : left === 0 ? 'Tuần này đã hết lượt' : 'Xin miễn hôm nay'}
          </button>
        </>
      ) : (
        <form
          className="mt-3 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => api.requestException({ reason_code: code, reason_text: text.trim() || undefined }), 'Đã gửi, chờ cả nhóm duyệt')) {
              setOpen(false);
              setText('');
              onDone();
            }
          }}
        >
          <div role="radiogroup" aria-label="Lý do" className="flex flex-wrap gap-2">
            {GROUP_REASON_CODES.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={code === c}
                onClick={() => setCode(c)}
                className={`min-h-[40px] rounded-full border px-3.5 text-[14px] font-semibold ${code === c ? 'border-primary bg-blush text-primary' : 'border-line bg-white text-body hover:border-primary/40'}`}
              >
                {GROUP_REASON_LABELS[c]}
              </button>
            ))}
          </div>
          <label className={label}>
            Vài chữ cho cả nhóm (không bắt buộc)
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={120} placeholder="Ví dụ: sinh nhật bạn thân" className={field} />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="min-h-[48px] rounded-well px-4 text-[15px] font-bold text-body hover:bg-well">
              Huỷ
            </button>
            <button disabled={busy} className={`${primaryBtn} flex-1`}>
              Gửi nhóm duyệt
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

// ───── Xu và cửa hàng ─────
function Coins({ g, coins, run, busy }: { g: G; coins: number; run: Run; busy: boolean }) {
  const others = g.members.filter((m) => !m.me);
  const [to, setTo] = useState(others[0]?.id ?? '');
  const [amount, setAmount] = useState(5);
  const fed = g.pet.fed_today;
  return (
    <Card
      title="Xu của bạn"
      id="coins-h"
      aside={
        <span className="num inline-flex items-center gap-1.5 rounded-full bg-goldsoft px-3 py-1 text-[15px] font-extrabold text-goldink">
          <span className="h-4 w-4 rounded-full border-2 border-goldink/40 bg-gold" aria-hidden />
          {coins} <span className="sr-only">xu</span>
        </span>
      }
    >
      <p className="mt-1.5 text-[13px] leading-relaxed text-body">Mỗi ngày có ghi chi tiêu và chi dưới hạn mức: 1 xu cho mỗi 10.000đ còn dư (tối đa 20). Xu chỉ dùng trong app, không đổi ra tiền.</p>
      <ul className="mt-3 grid grid-cols-3 gap-2">
        {PET_SHOP.map((it) => {
          const owned = it.kind === 'accessory' && g.pet.accessories.includes(it.code);
          return (
            <li key={it.code}>
              <button
                disabled={busy || owned || coins < it.price}
                onClick={() => void run(() => api.buyPetItem(it.code), it.kind === 'food' ? `Mầm đã ăn ${it.label.toLowerCase()}` : `Đã mua ${it.label.toLowerCase()} cho Mầm`)}
                className="press flex min-h-[76px] w-full flex-col items-center justify-center rounded-well border border-line bg-white px-1 text-center hover:border-primary/40 disabled:opacity-50"
              >
                <span className="text-[13px] font-bold leading-tight">{it.label}</span>
                <span className="num mt-1 text-[12px] font-semibold text-goldink">{owned ? 'Đã có' : `${it.price} xu`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {fed && <p className="mt-2 text-[13px] font-semibold text-mintink">Hôm nay Mầm đã được cho ăn.</p>}
      {others.length > 0 && (
        <form
          className="mt-4 border-t border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            const who = others.find((m) => m.id === to);
            if (who) void run(() => api.giftCoins(who.id, amount), `Đã tặng ${amount} xu cho ${who.name}`);
          }}
        >
          <p className={label}>Tặng xu cho thành viên</p>
          <div className="mt-1 flex gap-2">
            <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Người nhận" className="min-h-[48px] min-w-0 flex-1 rounded-well border border-line bg-canvas px-3 text-base text-heading outline-none focus:border-primary">
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label="Số xu" className="num min-h-[48px] w-28 shrink-0 rounded-well border border-line bg-canvas px-3 text-base text-heading outline-none focus:border-primary">
              {[1, 5, 10, 20, COIN_MAX_GIFT_PER_DAY].map((n) => (
                <option key={n} value={n}>
                  {n} xu
                </option>
              ))}
            </select>
          </div>
          <button disabled={busy || coins < amount} className={`${ghostBtn} mt-1 -ml-3`}>
            <Icon name="gift" size={16} /> Tặng xu
          </button>
        </form>
      )}
    </Card>
  );
}

// ───── Mời, hạn mức riêng, chia sẻ, rời nhóm ─────
function Manage({ g, run, busy }: { g: G; run: Run; busy: boolean }) {
  const { toast } = useApp();
  const me = g.members.find((m) => m.me)!;
  const [cap, setCap] = useState(me.cap.toLocaleString('vi-VN'));
  const [confirmLeave, setConfirmLeave] = useState(false);
  const capN = parseMoney(cap);
  const capOk = capN !== null && capN >= 10_000 && capN <= g.daily_cap;
  const expires = `${g.invite_expires.slice(8, 10)}/${g.invite_expires.slice(5, 7)}`;
  const full = g.members.length >= 5;

  async function copy() {
    try {
      await navigator.clipboard.writeText(g.invite_code);
      return true;
    } catch {
      return false;
    }
  }

  return (
    <Card title="Nhóm" id="manage-h">
      {!full && (
        <div className="mt-3 flex items-center gap-3 rounded-well bg-well p-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-body">Mã mời · hết hạn {expires}</p>
            <p className="num text-[24px] font-extrabold tracking-[0.25em]">{g.invite_code}</p>
          </div>
          <button
            onClick={async () => toast((await copy()) ? 'Đã chép mã mời' : `Mã mời: ${g.invite_code}`, 'ok')}
            className={ghostBtn}
          >
            Chép
          </button>
          <button disabled={busy} onClick={() => void run(() => api.newInvite(), 'Đã tạo mã mới')} className={ghostBtn} aria-label="Tạo mã mời mới">
            <Icon name="refresh" size={16} />
          </button>
        </div>
      )}
      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (capOk) void run(() => api.updateGroup({ cap: capN! }), 'Đã lưu hạn mức riêng');
        }}
      >
        <label className={label} htmlFor="mycap">
          Hạn mức riêng của bạn (tối đa {formatVND(g.daily_cap)})
        </label>
        <div className="mt-1 flex gap-2">
          <span className="flex flex-1 items-baseline gap-1 rounded-well border border-line bg-canvas px-4 focus-within:border-primary">
            <input id="mycap" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} className="num min-h-[48px] min-w-0 flex-1 bg-transparent text-base font-bold text-heading outline-none" />
            <span className="font-bold text-body">đ</span>
          </span>
          <button disabled={busy || !capOk || capN === me.cap} className="press min-h-[48px] rounded-well bg-primary px-4 text-[14px] font-bold text-white hover:bg-accent disabled:bg-well disabled:text-body/70">
            Lưu
          </button>
        </div>
        {cap && !capOk && <p className="mt-1 text-[13px] font-semibold text-danger">Từ 10.000đ tới {formatVND(g.daily_cap)}.</p>}
      </form>
      <label className="mt-4 flex min-h-[48px] cursor-pointer items-center justify-between gap-3">
        <span>
          <span className="block text-[15px] font-semibold">Cho nhóm xem số tiền của tôi</span>
          <span className="block text-[13px] text-body">Tắt: mọi người chỉ thấy % hạn mức bạn đã dùng.</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={me.share_amounts}
          disabled={busy}
          onChange={(e) => void run(() => api.updateGroup({ share_amounts: e.target.checked }))}
          className="h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-line transition-colors before:block before:h-5 before:w-5 before:translate-x-0.5 before:rounded-full before:bg-white before:shadow before:transition-transform checked:bg-primary checked:before:translate-x-[22px]"
        />
      </label>
      <div className="mt-3 border-t border-line pt-3">
        {confirmLeave ? (
          <div className="flex gap-2">
            <button onClick={() => setConfirmLeave(false)} className="min-h-[44px] rounded-well px-4 text-[14px] font-bold text-body hover:bg-well">
              Huỷ
            </button>
            <button disabled={busy} onClick={() => void run(() => api.leaveGroup(), 'Đã rời nhóm')} className="press min-h-[44px] flex-1 rounded-well bg-danger text-[14px] font-bold text-white hover:bg-dangerink">
              {g.members.length === 1 ? 'Rời và xoá nhóm' : 'Rời nhóm'}
            </button>
          </div>
        ) : (
          <button onClick={() => setConfirmLeave(true)} className="min-h-[44px] text-[14px] font-semibold text-dangerink hover:underline">
            Rời nhóm…
          </button>
        )}
      </div>
    </Card>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts.at(-1)![0] : '')).toUpperCase();
}
