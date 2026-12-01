import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatVND, runSim, type SimModel, type SimPlanned, type SimResult, type SimScenario, type SpendSimDay } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { QuickAction } from '../components/Budget';
import { Icon } from '../components/Icon';
import { ddmm } from '../components/InsightPanel';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { useListen } from '../voice/useSpeech';
import { SCEN_KEY } from '../app/simScenario';

/**
 * /simulate: mô phỏng tới cuối kỳ theo nhịp tiêu dùng (bước 3 của luồng chính).
 * - Biểu đồ một đường liền: thực tế (xám) từ đầu kỳ tới hôm nay, dự báo (tím, có dải 10–90%) từ mai tới cuối kỳ; kèm
 *   đường ngân sách và đường "mức chi thường lệ" (trung vị lịch sử theo thứ). Chọn xem tổng hoặc từng danh mục.
 * - Kết quả nói theo hướng tích cực: "Tiềm năng tiết kiệm X%" thay cho "khả năng vượt".
 * - Chỉnh kịch bản bằng thanh kéo "mức chi mỗi ngày" theo danh mục, nút thử nhanh, hoặc nhờ Ví bằng lời / giọng nói
 *   (hạn mức, khoản sắp chi, để dành, cuối tuần, ngày không chi đều làm qua trò chuyện).
 * API trả mô hình một lần (POST /api/simulate/model); mọi thay đổi chạy lại runSim ngay trên máy (vài mili giây).
 */

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const isWeekend = (wd: number) => wd === 0 || wd === 6;
const pct = (p: number) => `${Math.round(Math.abs(p) * 100)}%`;
function short(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}${(Math.round(a / 100_000) / 10).toString().replace('.', ',')}tr`;
  if (a >= 1000) return `${sign}${Math.round(a / 1000)}k`;
  return `${sign}${a}`;
}
const signed = (v: number) => (v > 0 ? `+${formatVND(v)}` : v < 0 ? `−${formatVND(-v)}` : '0đ');

interface PlannedRow extends SimPlanned {
  id: number;
}
interface Scen {
  catScale: Record<string, number>;
  weekendScale: number;
  noSpendDays: number;
  limitDelta: Record<string, number>;
  planned: PlannedRow[];
  savingsGoal: number;
}
const EMPTY: Scen = { catScale: {}, weekendScale: 1, noSpendDays: 0, limitDelta: {}, planned: [], savingsGoal: 0 };
const isEmpty = (s: Scen) =>
  Object.values(s.catScale).every((v) => v === 1) &&
  s.weekendScale === 1 &&
  s.noSpendDays === 0 &&
  Object.values(s.limitDelta).every((v) => v === 0) &&
  s.planned.length === 0 &&
  s.savingsGoal === 0;
const toScenario = (s: Scen): SimScenario => ({ ...s, planned: s.planned.map(({ id: _id, ...p }) => p) });

/** Mô tả ngắn các thay đổi (gửi kèm cho lời nhận xét). */
function changesOf(s: Scen, label: (k: string) => string): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(s.catScale)) if (v !== 1) out.push(v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${v < 1 ? '−' : '+'}${Math.round(Math.abs(1 - v) * 100)}%`);
  if (s.weekendScale !== 1) out.push(`Cuối tuần ${s.weekendScale < 1 ? '−' : '+'}${Math.round(Math.abs(1 - s.weekendScale) * 100)}%`);
  if (s.noSpendDays) out.push(`${s.noSpendDays} ngày không chi mỗi tuần`);
  for (const p of s.planned) out.push(`${label(p.category)} ${formatVND(p.amount)} ngày ${ddmm(p.date)}`);
  if (s.savingsGoal) out.push(`Để dành ${formatVND(s.savingsGoal)}`);
  for (const [k, v] of Object.entries(s.limitDelta)) if (v) out.push(`Hạn mức ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`);
  return out;
}
const outcome = (r: SimResult) => ({ projected: r.projected, endBalance: r.endBalance, overProb: r.overProb, goal: r.goal });
const ASK_SAMPLES = ['Tăng hạn mức ăn uống 300k', 'Mua tai nghe 2 triệu ngày 20', 'Để dành 1 triệu, cuối tuần nhẹ tay'];

interface ChatLine {
  role: 'user' | 'vi';
  text: string;
  chips?: string[];
}

export function Simulate() {
  const { toast, refresh } = useApp();
  const [target, setTarget] = useState<'current' | 'next'>('current');
  const [model, setModel] = useState<SimModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scen, setScen] = useState<Scen>(EMPTY);
  const [view, setView] = useState<string>('total');
  const [applying, setApplying] = useState(false);
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [explain, setExplain] = useState<{ text: string; source: 'llm' | 'template' } | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [showAllPlanned, setShowAllPlanned] = useState(false);
  const explainId = useRef(0);
  const listen = useListen({ onInterim: (t) => setAsk(t), onFinal: (t) => void askVi(t) });

  const load = async (t: 'current' | 'next'): Promise<void> => {
    setError(null);
    setModel(null);
    try {
      const m = await api.simulateModel(t);
      setModel(m);
      setView('total');
      try {
        const saved = JSON.parse(localStorage.getItem(SCEN_KEY(t)) ?? 'null') as Scen | null;
        setScen(saved ? { ...EMPTY, ...saved, planned: (saved.planned ?? []).filter((p) => p.date >= (m.future[0]?.date ?? '') && p.date <= m.period.end) } : EMPTY);
      } catch {
        setScen(EMPTY);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const switchTo = (t: 'current' | 'next') => {
    setTarget(t);
    setChat([]);
    void load(t);
  };
  useEffect(() => {
    void load('current');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (model) localStorage.setItem(SCEN_KEY(target), JSON.stringify(scen));
  }, [scen, model, target]);

  // Kịch bản gốc tính một lần; kịch bản chỉnh tính lại mỗi lần đổi (đồng bộ, vài mili giây).
  const base = useMemo(() => (model ? runSim(model) : null), [model]);
  // Đường theo danh mục chỉ tính cho danh mục đang xem trên biểu đồ.
  const res = useMemo(() => (model ? runSim(model, toScenario(scen), undefined, { categorySeries: view === 'total' ? [] : [view] }) : null), [model, scen, view]);

  // Ví nhận xét: chờ người dùng ngừng chỉnh 0,7 giây rồi mới hỏi, bỏ kết quả cũ nếu kịch bản đã đổi tiếp.
  useEffect(() => {
    if (!model || !base || !res || isEmpty(scen)) {
      setExplain(null);
      return;
    }
    const id = ++explainId.current;
    setExplaining(true);
    const label = (k: string) => model.categories.find((c) => c.key === k)?.label ?? k;
    const t = window.setTimeout(() => {
      api
        .simulateExplain({ base: outcome(base), scenario: outcome(res), changes: changesOf(scen, label) })
        .then((r) => id === explainId.current && setExplain(r))
        .catch(() => id === explainId.current && setExplain(null))
        .finally(() => id === explainId.current && setExplaining(false));
    }, 700);
    return () => window.clearTimeout(t);
  }, [model, base, res, scen]);

  /** Nhờ Ví bằng lời: câu → kịch bản, gộp vào kịch bản hiện tại (khoản sắp chi thì thêm vào danh sách). */
  async function askVi(text: string) {
    const q = text.trim();
    if (!q || asking) return;
    setAsking(true);
    setChat((c) => [...c, { role: 'user', text: q }]);
    setAsk('');
    try {
      const r = await api.simulateParse(q, target);
      const sc = r.scenario;
      if (r.understood.length === 0) {
        setChat((c) => [...c, { role: 'vi', text: 'Mình chưa hiểu ý này. Bạn thử nói rõ số tiền hoặc phần trăm, vd "tăng hạn mức ăn uống 300k" hay "mua tai nghe 2 triệu ngày 20".' }]);
        return;
      }
      setScen((s) => ({
        ...s,
        catScale: { ...s.catScale, ...(sc.catScale ?? {}) },
        weekendScale: sc.weekendScale ?? s.weekendScale,
        noSpendDays: sc.noSpendDays ?? s.noSpendDays,
        limitDelta: { ...s.limitDelta, ...(sc.limitDelta ?? {}) },
        planned: [...s.planned, ...(sc.planned ?? []).map((p, i) => ({ ...p, id: Date.now() + i }))],
        savingsGoal: sc.savingsGoal ?? s.savingsGoal,
      }));
      setChat((c) => [...c, { role: 'vi', text: 'Mình đã cập nhật kịch bản, số ở trên đổi theo rồi nhé.', chips: r.understood }]);
    } catch (e) {
      setChat((c) => [...c, { role: 'vi', text: `Chưa xử lý được: ${(e as Error).message}` }]);
    } finally {
      setAsking(false);
    }
  }

  if (!model || !base || !res)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Mô phỏng" large />
        <LoadState error={error} onRetry={() => void load(target)} what="mô phỏng" />
      </div>
    );

  const changed = !isEmpty(scen);
  const flexCats = model.categories.filter((c) => !c.fixed);
  const label = (k: string) => model.categories.find((c) => c.key === k)?.label ?? k;
  const upd = (f: (s: Scen) => Scen) => setScen((s) => f(s));
  const limitChanged = Object.values(scen.limitDelta).some((v) => v !== 0);
  const futureDays = model.future.length;

  const applyLimits = async () => {
    const month = model.period.start.slice(0, 7);
    setApplying(true);
    try {
      const cur = await api.budget(month);
      await api.saveBudget({
        month,
        items: cur.items.map((it) => ({ ...it, limit: it.limit === null && !scen.limitDelta[it.key] ? null : Math.max(0, (it.limit ?? 0) + (scen.limitDelta[it.key] ?? 0)) })),
      });
      await refresh();
      toast('Đã lưu hạn mức mới', 'ok');
      upd((s) => ({ ...s, limitDelta: {} }));
      await load(target);
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setApplying(false);
    }
  };

  const presets: { label: string; icon: string; tone: 'blush' | 'gold' | 'mint' | 'primary'; apply: (s: Scen) => Scen }[] = [
    { label: 'Tiết kiệm 10%', icon: 'star', tone: 'mint', apply: (s) => ({ ...s, catScale: Object.fromEntries(flexCats.map((c) => [c.key, 0.9])) }) },
    { label: 'Bớt mua sắm 40%', icon: 'shopping-bag', tone: 'blush', apply: (s) => ({ ...s, catScale: { ...s.catScale, shopping: 0.6 } }) },
    { label: 'Cuối tuần nhẹ tay', icon: 'calendar', tone: 'gold', apply: (s) => ({ ...s, weekendScale: 0.7 }) },
    { label: '1 ngày không chi mỗi tuần', icon: 'flame', tone: 'primary', apply: (s) => ({ ...s, noSpendDays: 1 }) },
    { label: 'Để dành 1 triệu', icon: 'trophy', tone: 'mint', apply: (s) => ({ ...s, savingsGoal: 1_000_000 }) },
  ];

  // Các thay đổi đang áp dụng, mỗi thay đổi bỏ được riêng.
  const applied: { key: string; text: string; remove: () => void }[] = [
    ...Object.entries(scen.catScale)
      .filter(([, v]) => v !== 1)
      .map(([k, v]) => ({ key: `c-${k}`, text: v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${v < 1 ? '−' : '+'}${Math.round(Math.abs(1 - v) * 100)}% mỗi ngày`, remove: () => upd((s) => ({ ...s, catScale: { ...s.catScale, [k]: 1 } })) })),
    ...(scen.weekendScale !== 1
      ? [{ key: 'w', text: `Cuối tuần ${scen.weekendScale < 1 ? '−' : '+'}${Math.round(Math.abs(1 - scen.weekendScale) * 100)}%`, remove: () => upd((s) => ({ ...s, weekendScale: 1 })) }]
      : []),
    ...(scen.noSpendDays
      ? [{ key: 'n', text: `${scen.noSpendDays} ngày không chi mỗi tuần${res.noSpendWeekdays.length ? ` (${res.noSpendWeekdays.map((d) => WD[d]).join(', ')})` : ''}`, remove: () => upd((s) => ({ ...s, noSpendDays: 0 })) }]
      : []),
    ...(scen.savingsGoal ? [{ key: 'g', text: `Để dành ${formatVND(scen.savingsGoal)}`, remove: () => upd((s) => ({ ...s, savingsGoal: 0 })) }] : []),
    ...Object.entries(scen.limitDelta)
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => ({ key: `l-${k}`, text: `Hạn mức ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`, remove: () => upd((s) => ({ ...s, limitDelta: { ...s.limitDelta, [k]: 0 } })) })),
  ];
  const planned = [...scen.planned].sort((a, b) => a.date.localeCompare(b.date));
  const plannedShown = showAllPlanned ? planned : planned.slice(0, 2);

  // Dữ liệu biểu đồ theo lựa chọn tổng / từng danh mục.
  const catView = view !== 'total' ? flexCats.find((c) => c.key === view) : undefined;
  const series = catView
    ? (res.catDays[catView.key] ?? []).map((d) => ({ date: d.date, actual: d.actual, mid: d.cumExpected, low: d.cumLow, high: d.cumHigh }))
    : res.days.map((d) => ({ date: d.date, actual: d.actual !== null, mid: d.cumExpected, low: d.cumLow, high: d.cumHigh }));
  const bench = catView ? (res.catBenchmark[catView.key] ?? []) : res.benchmark;
  const budgetLine = catView ? (res.categories.find((c) => c.key === catView.key)?.limit ?? null) : res.flexibleBudget;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mô phỏng" large />
      <div className="min-h-0 flex-1 overflow-y-auto pb-12">
        <div className="px-4 pt-2">
          <div role="radiogroup" aria-label="Kỳ mô phỏng" className="grid grid-cols-2 gap-1 rounded-full bg-well p-1">
            {(['current', 'next'] as const).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={target === t}
                onClick={() => t !== target && switchTo(t)}
                className={`min-h-[40px] rounded-full text-[14px] font-semibold transition-colors ${target === t ? 'bg-white text-primary shadow-panel' : 'text-body hover:text-heading'}`}
              >
                {t === 'current' ? 'Kỳ này' : 'Kỳ tới'}
              </button>
            ))}
          </div>
          {target === 'current' && futureDays <= 2 && (
            <p className="mt-2 rounded-well bg-well px-3 py-2 text-[13px] leading-snug text-body">
              {futureDays === 0 ? 'Hôm nay là ngày cuối kỳ, số dưới đây là thực tế.' : `Kỳ này còn ${futureDays} ngày.`}{' '}
              <button onClick={() => switchTo('next')} className="font-semibold text-primary underline-offset-2 hover:underline">
                Xem mô phỏng kỳ tới
              </button>
            </p>
          )}
        </div>

        {/* Kết quả luôn nhìn thấy khi kéo xuống chỉnh. */}
        <div className="sticky top-0 z-10 px-4 pb-2 pt-3">
          <Summary base={base} res={res} changed={changed} />
        </div>

        <div className="space-y-4 px-4">
          <section className="rounded-panel bg-white p-4 shadow-panel" aria-labelledby="chart-h">
            <div className="flex items-center justify-between gap-2">
              <h2 id="chart-h" className="text-[13px] font-semibold text-body">
                {ddmm(model.period.start)} – {ddmm(model.period.end)} · {futureDays > 0 ? `dự báo từ ${ddmm(model.future[0]!.date)}` : 'đã hết kỳ'}
              </h2>
              <label className="relative">
                <span className="sr-only">Xem biểu đồ theo</span>
                <select
                  value={view}
                  onChange={(e) => setView(e.target.value)}
                  className="min-h-[36px] appearance-none rounded-full border-0 bg-well py-1 pl-3 pr-8 text-[13px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="total">Tổng chi tiêu</option>
                  {flexCats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <Icon name="chevron-down" size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-body" />
              </label>
            </div>
            <ForecastChart series={series} bench={bench} budget={budgetLine} today={model.period.today} />
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-body">
              <Legend swatch="h-0.5 w-4 rounded bg-heading/50" text="Đã chi" />
              <Legend swatch="h-0.5 w-4 rounded bg-primary" text="Dự báo (kịch bản của bạn)" />
              <Legend swatch="w-4 border-t border-dashed border-body" text="Mức chi thường lệ" />
              {budgetLine !== null && <Legend swatch="w-4 border-t-2 border-dashed border-danger" text="Ngân sách" />}
            </p>
          </section>

          {changed && (explain || explaining) && (
            <section className="flex gap-3 rounded-panel bg-white p-4 shadow-panel" aria-live="polite" aria-label="Ví nhận xét">
              <Vi mood="calm" size={40} labelled={false} />
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-primary">Ví nhận xét</p>
                {explaining && !explain ? (
                  <p className="shimmer-text mt-0.5 text-[14px] font-semibold">Ví đang xem kịch bản…</p>
                ) : (
                  <p className={`num mt-0.5 text-[14.5px] leading-snug text-heading transition-opacity ${explaining ? 'opacity-60' : ''}`}>{explain?.text}</p>
                )}
              </div>
            </section>
          )}

          <section aria-labelledby="preset-h">
            <h2 id="preset-h" className="px-1 text-[13px] font-semibold text-body">
              Thử nhanh
            </h2>
            <div className="no-scrollbar -mx-4 mt-1.5 flex gap-2 overflow-x-auto px-4 pb-1">
              {presets.map((p) => (
                <QuickAction key={p.label} icon={p.icon} label={p.label} tone={p.tone} onClick={() => upd(p.apply)} />
              ))}
            </div>
          </section>

          <Card title="Mức chi mỗi ngày" hint="Kéo để thử chi ít hay nhiều hơn mỗi ngày tới cuối kỳ. Vạch nhỏ là mức bạn thường chi.">
            {futureDays === 0 ? (
              <p className="text-[13.5px] text-body">Kỳ này đã hết ngày để chỉnh. Chọn "Kỳ tới" để thử.</p>
            ) : (
              <ul className="space-y-4">
                {flexCats.map((c) => (
                  <DailySlider
                    key={c.key}
                    label={c.label}
                    icon={c.icon}
                    baseProjected={(base.categories.find((x) => x.key === c.key)?.projected ?? 0) - (base.categories.find((x) => x.key === c.key)?.spent ?? 0)}
                    days={futureDays}
                    scale={scen.catScale[c.key] ?? 1}
                    onScale={(v) => upd((s) => ({ ...s, catScale: { ...s.catScale, [c.key]: v } }))}
                  />
                ))}
              </ul>
            )}
          </Card>

          <section className="rounded-panel bg-white p-4 shadow-panel" aria-labelledby="ask-h">
            <div className="flex items-center gap-2.5">
              <Vi mood="celebrate" size={36} labelled={false} />
              <div>
                <h2 id="ask-h" className="text-[15px] font-semibold tracking-[-0.01em] text-heading">
                  Nhờ Ví chỉnh kịch bản
                </h2>
                <p className="text-[12.5px] text-body">Đổi hạn mức, thêm khoản sắp chi, để dành… cứ nói, Ví chỉnh giúp.</p>
              </div>
            </div>
            {chat.length > 0 && (
              <ul className="mt-3 space-y-2" aria-live="polite">
                {chat.slice(-6).map((l, i) => (
                  <li key={i} className={l.role === 'user' ? 'flex justify-end' : 'flex'}>
                    <div className={`max-w-[88%] rounded-2xl px-3 py-2 text-[13.5px] leading-snug ${l.role === 'user' ? 'rounded-br-md bg-primary text-white' : 'rounded-bl-md bg-well text-heading'}`}>
                      {l.text}
                      {l.chips && (
                        <span className="mt-1.5 flex flex-wrap gap-1">
                          {l.chips.map((c) => (
                            <span key={c} className="num rounded-full bg-mintsoft px-2 py-0.5 text-[12px] font-semibold text-mintink">
                              {c}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
                {asking && (
                  <li className="flex">
                    <span className="shimmer-text rounded-2xl bg-well px-3 py-2 text-[13.5px] font-semibold">Ví đang đọc…</span>
                  </li>
                )}
              </ul>
            )}
            <form
              className="mt-3 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void askVi(ask);
              }}
            >
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value.slice(0, 300))}
                placeholder="VD: tăng hạn mức ăn uống 300k"
                aria-label="Nói với Ví về kịch bản"
                className="min-h-[44px] min-w-0 flex-1 rounded-full border-0 bg-well px-4 text-[14.5px] text-heading placeholder:text-body/70 focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              {listen.supported && (
                <button
                  type="button"
                  onClick={() => (listen.listening ? listen.stop() : listen.start())}
                  aria-label={listen.listening ? 'Dừng nghe' : 'Nói với Ví'}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${listen.listening ? 'mic-live bg-danger text-white' : 'bg-blush text-primary hover:bg-primary hover:text-white'}`}
                >
                  <Icon name="mic" size={18} />
                </button>
              )}
              <button type="submit" disabled={!ask.trim() || asking} className="min-h-[44px] shrink-0 rounded-well bg-primary px-4 text-[14px] font-semibold text-white hover:bg-accent disabled:opacity-40">
                Gửi
              </button>
            </form>
            {chat.length === 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {ASK_SAMPLES.map((q) => (
                  <button key={q} onClick={() => void askVi(q)} disabled={asking} className="rounded-full bg-well px-3 py-1.5 text-[12.5px] font-semibold text-heading hover:bg-blush hover:text-primary">
                    {q}
                  </button>
                ))}
              </div>
            )}
          </section>

          {(applied.length > 0 || planned.length > 0) && (
            <Card title="Kịch bản đang áp dụng">
              {applied.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {applied.map((a) => (
                    <li key={a.key} className="num inline-flex items-center gap-1 rounded-full bg-blush py-1 pl-3 pr-1 text-[12.5px] font-semibold text-primary">
                      {a.text}
                      <button onClick={a.remove} aria-label={`Bỏ ${a.text}`} className="grid h-6 w-6 place-items-center rounded-full hover:bg-white">
                        <Icon name="x" size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {limitChanged && res.flexibleBudget !== null && (
                <div className="mt-3 rounded-well bg-well p-3">
                  <p className="num text-[13px] text-heading">
                    Tổng hạn mức {signed(res.flexibleBudget - (base.flexibleBudget ?? 0))}
                    {res.flexibleBudget === base.flexibleBudget ? ' (chỉ chuyển giữa các danh mục)' : ''}.
                  </p>
                  <button onClick={() => void applyLimits()} disabled={applying} className="press mt-2 min-h-[42px] w-full rounded-well bg-primary text-[14px] font-semibold text-white hover:bg-accent disabled:opacity-50">
                    {applying ? 'Đang lưu…' : 'Áp dụng hạn mức này cho kỳ'}
                  </button>
                </div>
              )}
              {planned.length > 0 && (
                <div className={applied.length ? 'mt-3' : ''}>
                  <p className="text-[12.5px] font-semibold text-body">Khoản sắp chi</p>
                  <ul className="mt-1.5 space-y-2">
                    {plannedShown.map((p) => (
                      <li key={p.id} className="flex items-center gap-2 rounded-well bg-well px-3 py-2">
                        <span className="min-w-0 flex-1">
                          <span className="num block text-[14px] font-semibold text-heading">{formatVND(p.amount)}</span>
                          <span className="block text-[12px] text-body">{label(p.category)}</span>
                        </span>
                        <input
                          type="date"
                          value={p.date}
                          min={model.future[0]?.date}
                          max={model.period.end}
                          aria-label={`Ngày chi ${formatVND(p.amount)}`}
                          onChange={(e) => {
                            const d = e.target.value;
                            if (d >= (model.future[0]?.date ?? '') && d <= model.period.end) upd((s) => ({ ...s, planned: s.planned.map((x) => (x.id === p.id ? { ...x, date: d } : x)) }));
                          }}
                          className="num min-h-[36px] rounded-full border-0 bg-white px-2.5 text-[13px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                        <button onClick={() => upd((s) => ({ ...s, planned: s.planned.filter((x) => x.id !== p.id) }))} aria-label="Bỏ khoản này" className="grid h-8 w-8 place-items-center rounded-full text-body hover:bg-white hover:text-dangerink">
                          <Icon name="x" size={15} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  {planned.length > 2 && (
                    <button onClick={() => setShowAllPlanned((v) => !v)} className="mt-2 text-[13px] font-semibold text-primary">
                      {showAllPlanned ? 'Thu gọn' : `Xem thêm ${planned.length - 2} khoản`}
                    </button>
                  )}
                </div>
              )}
              <button onClick={() => setScen(EMPTY)} className="mt-3 text-[13px] font-semibold text-body hover:text-primary">
                Đặt lại kịch bản
              </button>
            </Card>
          )}

          {res.flexibleBudget !== null && futureDays > 0 && (
            <Card title="Nên chi mỗi ngày để vừa ngân sách" hint="Chia phần còn lại theo nhịp chi của bạn (đã tính kịch bản), không chia đều.">
              <div className="grid grid-cols-3 gap-2">
                {model.target === 'next' ? <Chip label="Ngày đầu kỳ" value={res.days.find((d) => d.actual === null)?.allowance ?? null} strong /> : <Chip label="Hôm nay" value={res.allowance.today} strong />}
                <Chip label="TB ngày thường" value={res.allowance.weekday} />
                <Chip label="TB cuối tuần" value={res.allowance.weekend} />
              </div>
              <DailyBars days={res.days.filter((d) => d.actual === null)} />
            </Card>
          )}

          <p className="px-1 text-[12px] leading-relaxed text-body">
            Cách tính: mỗi ngày tới, Ví lấy mẫu {res.runs} lần từ những ngày cùng thứ và cùng giai đoạn sau lương trong lịch sử của bạn, rồi áp kịch bản bạn chọn; đường
            tím là trung vị, dải mờ là khoảng 10–90%. Mức chi thường lệ là trung vị lịch sử theo từng thứ. Hoá đơn định kỳ tính riêng. Kịch bản được nhớ trên máy này.
          </p>
        </div>
      </div>
    </div>
  );
}

function Legend({ swatch, text }: { swatch: string; text: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={swatch} /> {text}
    </span>
  );
}

/** Kết quả nói theo hướng tích cực: tiềm năng tiết kiệm; vượt thì nói cần bớt bao nhiêu. */
function Summary({ base, res, changed }: { base: SimResult; res: SimResult; changed: boolean }) {
  const pctSave = res.savingsPotentialPct;
  const amount = res.savingsAmount;
  const dAmt = amount !== null && base.savingsAmount !== null ? amount - base.savingsAmount : 0;
  const keep = res.keepWithinProb;
  return (
    <section className="rounded-panel bg-white/95 p-4 shadow-lift backdrop-blur" aria-live="polite" aria-label="Kết quả mô phỏng">
      {pctSave === null || amount === null ? (
        <>
          <p className="text-[12.5px] font-semibold text-body">Dự kiến chi tới cuối kỳ</p>
          <p className="num text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-heading">{formatVND(res.projected)}</p>
          <p className="mt-1 text-[12.5px] text-body">Đặt ngân sách để thấy tiềm năng tiết kiệm.</p>
        </>
      ) : (
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-body">{amount >= 0 ? 'Tiềm năng tiết kiệm' : 'Cần bớt để vừa ngân sách'}</p>
            <p className={`num text-[30px] font-extrabold leading-tight tracking-[-0.02em] ${amount >= 0 ? 'text-successink' : 'text-cautionink'}`}>{pct(pctSave)}</p>
            <p className="num text-[13px] text-heading">
              {amount >= 0 ? `≈ ${formatVND(amount)} còn lại cuối kỳ` : `≈ ${formatVND(-amount)} so với dự kiến`}
            </p>
            {changed && dAmt !== 0 && (
              <span className={`num mt-1 inline-block rounded-full px-2 py-0.5 text-[12px] font-semibold ${dAmt > 0 ? 'bg-mintsoft text-mintink' : 'bg-danger/10 text-dangerink'}`}>
                {signed(dAmt)} so với nhịp hiện tại
              </span>
            )}
          </div>
          {keep !== null && (
            <div className="shrink-0 text-right">
              <p className="text-[12px] font-semibold text-body">Khả năng giữ trong ngân sách</p>
              <p className="num text-[20px] font-bold leading-tight text-heading">{pct(keep)}</p>
              {changed && base.keepWithinProb !== null && base.keepWithinProb !== keep && <p className="num text-[11.5px] text-body">trước đó {pct(base.keepWithinProb)}</p>}
            </div>
          )}
        </div>
      )}
      <p className="num mt-1.5 text-[12px] text-body">
        Đã chi {formatVND(res.spentSoFar)} · dự kiến {formatVND(res.projected)}
        {res.flexibleBudget !== null && ` / ${formatVND(res.flexibleBudget)}`}
        {res.goal ? ` · để dành ${short(res.goal.target)}: khả năng đạt ${pct(res.goal.reachProb)}` : ''}
      </p>
    </section>
  );
}

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-panel bg-white p-4 shadow-panel">
      <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-heading">{title}</h2>
      {hint && <p className="mt-0.5 text-[12.5px] text-body">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/**
 * Thanh kéo "mức chi mỗi ngày" của một danh mục: giá trị là số tiền/ngày (dễ hiểu hơn nút −/+), quy ra hệ số so với
 * mức dự báo theo nhịp hiện tại. Kéo về trái là chi ít hơn.
 */
function DailySlider({ label, icon, baseProjected, days, scale, onScale }: { label: string; icon: string; baseProjected: number; days: number; scale: number; onScale: (v: number) => void }) {
  const baseDaily = Math.max(0, Math.round(baseProjected / Math.max(1, days) / 1000) * 1000);
  const max = Math.max(50_000, Math.ceil((baseDaily * 2) / 10_000) * 10_000);
  const value = Math.round((baseDaily * scale) / 1000) * 1000;
  const diff = value - baseDaily;
  const markPct = max > 0 ? (baseDaily / max) * 100 : 0;
  return (
    <li>
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blush text-primary">
          <Icon name={icon} size={17} />
        </span>
        <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-heading">{label}</span>
        <span className="num text-right">
          <span className="block text-[14.5px] font-bold text-heading">{formatVND(value)}/ngày</span>
          <span className={`block text-[11.5px] ${diff < 0 ? 'text-successink' : diff > 0 ? 'text-cautionink' : 'text-body'}`}>
            {diff === 0 ? 'như thường lệ' : `${diff < 0 ? 'ít hơn' : 'nhiều hơn'} ${formatVND(Math.abs(diff))}`}
          </span>
        </span>
      </div>
      <div className="relative mt-2">
        <input
          type="range"
          min={0}
          max={max}
          step={5000}
          value={value}
          disabled={baseDaily === 0}
          aria-label={`Mức chi ${label} mỗi ngày`}
          aria-valuetext={`${formatVND(value)} mỗi ngày`}
          onChange={(e) => onScale(baseDaily ? Math.round((Number(e.target.value) / baseDaily) * 100) / 100 : 1)}
          className="w-full accent-[#A50064] disabled:opacity-40"
        />
        <span className="pointer-events-none absolute -top-0.5 h-4 w-0.5 rounded bg-heading/40" style={{ left: `calc(${markPct}% - 1px)` }} aria-hidden />
      </div>
    </li>
  );
}

function Chip({ label, value, strong = false }: { label: string; value: number | null; strong?: boolean }) {
  return (
    <div className={`rounded-well px-2.5 py-2 ${strong ? 'bg-blush' : 'bg-well'}`}>
      <p className={`text-[12px] font-semibold ${strong ? 'text-primary' : 'text-body'}`}>{label}</p>
      <p className="num text-[15px] font-bold text-heading">{value === null ? '–' : formatVND(value)}</p>
    </div>
  );
}

interface Pt {
  date: string;
  actual: boolean;
  mid: number;
  low: number;
  high: number;
}

/**
 * Biểu đồ cộng dồn một đường liền: thực tế (xám) từ đầu kỳ tới hôm nay, nối tiếp dự báo (tím, nét đứt, dải 10–90%) từ
 * hôm nay tới cuối kỳ; đường mức chi thường lệ (nét chấm) và ngân sách (đỏ). Trục ngày theo lịch thật.
 */
function ForecastChart({ series, bench, budget, today }: { series: Pt[]; bench: { date: string; cum: number }[]; budget: number | null; today: string }) {
  const W = 320;
  const H = 168;
  const P = { l: 4, r: 40, t: 10, b: 30 };
  if (series.length === 0) return null;
  const max = Math.max(budget ?? 0, ...series.map((d) => d.high), ...bench.map((b) => b.cum)) * 1.06 || 1;
  const n = series.length;
  const x = (i: number) => P.l + (i / Math.max(1, n - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const line = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
  const lastActual = series.reduce((acc, d, i) => (d.actual ? i : acc), -1);
  // Thực tế: từ đầu kỳ tới hôm nay. Dự báo: nối từ điểm hôm nay (hoặc gốc 0 nếu là kỳ tới) tới cuối kỳ.
  const actualPts = series.slice(0, lastActual + 1).map((d, i) => [x(i), y(d.mid)] as [number, number]);
  const start: [number, number] = lastActual >= 0 ? [x(lastActual), y(series[lastActual]!.mid)] : [x(0), y(0)];
  const fut = series.slice(lastActual + 1);
  const futPts: [number, number][] = [start, ...fut.map((d, k) => [x(lastActual + 1 + k), y(d.mid)] as [number, number])];
  const band =
    fut.length > 0
      ? line([start, ...fut.map((d, k) => [x(lastActual + 1 + k), y(d.high)] as [number, number])]) +
        [start, ...fut.map((d, k) => [x(lastActual + 1 + k), y(d.low)] as [number, number])]
          .reverse()
          .map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`)
          .join('') +
        'Z'
      : '';
  const benchPts = bench.map((b, i) => [x(i), y(b.cum)] as [number, number]);
  const last = series.at(-1)!;
  const ti = series.findIndex((d) => d.date === today);
  // Mốc ngày trên trục: đầu kỳ, mỗi tuần (Thứ hai), hôm nay, cuối kỳ.
  const ticks = series
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => i === 0 || i === n - 1 || i === ti || (new Date(`${d.date}T00:00:00Z`).getUTCDay() === 1 && i > 2 && i < n - 4))
    .filter(({ i }) => ti < 0 || Math.abs(i - ti) > 3 || i === ti || i === 0 || i === n - 1)
    .filter(({ i }) => !(ti >= 0 && i !== ti && Math.abs(i - ti) <= 3));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`Biểu đồ chi cộng dồn: dự kiến cuối kỳ ${formatVND(last.mid)}${budget ? `, ngân sách ${formatVND(budget)}` : ''}`}>
      {band && <path d={band} fill="#A50064" fillOpacity={0.1} />}
      {budget !== null && (
        <g>
          <line x1={P.l} x2={W - P.r} y1={y(budget)} y2={y(budget)} stroke="#E53935" strokeWidth={1.2} strokeDasharray="4 3" />
          <text x={W - P.r + 4} y={y(budget) + 4} fontSize={10} fill="#B3261E" fontWeight={700}>
            {short(budget)}
          </text>
        </g>
      )}
      {benchPts.length > 1 && <path d={line(benchPts)} fill="none" stroke="#5A4752" strokeOpacity={0.55} strokeWidth={1.4} strokeDasharray="1.5 3" strokeLinecap="round" />}
      {actualPts.length > 1 && <path d={line(actualPts)} fill="none" stroke="#5A4752" strokeOpacity={0.75} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
      {futPts.length > 1 && <path d={line(futPts)} fill="none" stroke="#A50064" strokeWidth={2.2} strokeDasharray="5 4" strokeLinecap="round" />}
      {ti >= 0 && (
        <g>
          <line x1={x(ti)} x2={x(ti)} y1={P.t} y2={H - P.b} stroke="#5A4752" strokeOpacity={0.3} strokeWidth={1} />
          <circle cx={x(ti)} cy={y(series[ti]!.mid)} r={3.8} fill="#A50064" stroke="#fff" strokeWidth={1.5} />
        </g>
      )}
      {/* Nhãn cuối đường dự báo né nhãn ngân sách khi hai giá trị gần nhau. */}
      <text x={W - P.r + 4} y={y(last.mid) + 4 + (budget !== null && Math.abs(y(last.mid) - y(budget)) < 11 ? (y(last.mid) <= y(budget) ? -7 : 7) : 0)} fontSize={10} fill="#24091A" fontWeight={700}>
        {short(last.mid)}
      </text>
      {ticks.map(({ d, i }) => (
        <g key={d.date}>
          <line x1={x(i)} x2={x(i)} y1={H - P.b} y2={H - P.b + 3} stroke="#5A4752" strokeOpacity={0.4} />
          <text x={x(i)} y={H - P.b + 13} fontSize={9.5} fill={i === ti ? '#A50064' : '#5A4752'} fontWeight={i === ti ? 700 : 400} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
            {ddmm(d.date)}
          </text>
          {i === ti && (
            <text x={x(i)} y={H - P.b + 25} fontSize={9.5} fill="#A50064" fontWeight={700} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
              Hôm nay
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/** Ngày tới: cột = mức nên chi theo nhịp; vạch = mức thường chi theo kịch bản. Cuối tuần tô vàng. */
function DailyBars({ days }: { days: SpendSimDay[] }) {
  const shown = days.slice(0, 14);
  const max = Math.max(1, ...shown.map((d) => Math.max(d.allowance ?? 0, d.expected)));
  if (shown.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="flex h-28 items-end gap-1" role="list" aria-label="Mức nên chi từng ngày tới">
        {shown.map((d) => {
          const a = d.allowance ?? 0;
          return (
            <div key={d.date} role="listitem" aria-label={`${WD[d.weekday]} ${ddmm(d.date)}: nên chi ${formatVND(a)}, thường chi ${formatVND(d.expected)}`} className="relative flex h-full flex-1 flex-col justify-end">
              <div className={`w-full rounded-t-[6px] transition-[height] duration-200 ${isWeekend(d.weekday) ? 'bg-gold' : 'bg-primary/80'}`} style={{ height: `${(a / max) * 100}%`, minHeight: a > 0 ? 3 : 0 }} />
              <div className="absolute inset-x-0 h-0.5 rounded bg-heading/70 transition-[bottom] duration-200" style={{ bottom: `${(d.expected / max) * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1">
        {shown.map((d) => (
          <span key={d.date} className={`flex-1 text-center text-[9.5px] font-semibold leading-tight ${isWeekend(d.weekday) ? 'text-goldink' : 'text-body'}`}>
            {WD[d.weekday]}
            <br />
            {d.date.slice(8, 10)}
          </span>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-body">
        <Legend swatch="h-2.5 w-2.5 rounded-sm bg-primary/80" text="Nên chi ngày thường" />
        <Legend swatch="h-2.5 w-2.5 rounded-sm bg-gold" text="Nên chi cuối tuần" />
        <Legend swatch="h-0.5 w-3 rounded bg-heading/70" text="Mức thường chi theo kịch bản" />
      </p>
    </div>
  );
}
