import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatVND, runSim, SIM_WEEKDAY_VI, type SimModel, type SimPlanned, type SimResult, type SimScenario, type SpendSimDay } from '@app/shared';
import { api } from '../api';
import { useApp } from '../app/AppContext';
import { QuickAction } from '../components/Budget';
import { Icon } from '../components/Icon';
import { ddmm } from '../components/InsightPanel';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';

/**
 * /simulate: mô phỏng tới cuối kỳ theo nhịp tiêu dùng, kèm bảng "thử kịch bản".
 * API trả mô hình nhịp chi một lần (POST /api/simulate/model); mọi nút tăng/giảm chạy lại mô phỏng ngay trên máy
 * (runSim ở shared, vài mili giây), nên con số đổi tức thì. Kịch bản gốc và kịch bản chỉnh dùng cùng chuỗi ngẫu nhiên nên
 * phần chênh lệch chỉ do các nút bạn chỉnh.
 *
 * Các câu người dùng hay hỏi, mỗi câu một nút:
 * - "Bớt ăn ngoài 20% thì cuối kỳ còn bao nhiêu?"          → tăng/giảm từng danh mục theo %
 * - "Cuối tuần tiêu nhẹ tay hơn thì sao?"                   → hệ số cuối tuần
 * - "Mỗi tuần nhịn chi 1 ngày được không?"                  → số ngày không chi mỗi tuần
 * - "Tháng này mua tai nghe 2 triệu ngày 15 có vượt không?" → nhiều khoản sắp chi, chỉnh tiền và ngày
 * - "Muốn để dành 1 triệu thì mỗi ngày chi bao nhiêu?"      → mục tiêu để dành
 * - "Chuyển bớt hạn mức Mua sắm sang Ăn uống?"              → chỉnh hạn mức, rồi áp dụng thật nếu muốn
 */

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const isWeekend = (wd: number) => wd === 0 || wd === 6;
const pct = (p: number) => `${Math.round(p * 100)}%`;
function short(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}${(Math.round(a / 100_000) / 10).toString().replace('.', ',')}tr`;
  if (a >= 1000) return `${sign}${Math.round(a / 1000)}k`;
  return `${sign}${a}`;
}
const signed = (v: number) => (v > 0 ? `+${formatVND(v)}` : v < 0 ? `−${formatVND(-v)}` : '0đ');
const SCEN_KEY = (t: string) => `vi.sim.scenario.${t}`;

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

export function Simulate() {
  const { toast, refresh } = useApp();
  const [target, setTarget] = useState<'current' | 'next'>('current');
  const [model, setModel] = useState<SimModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scen, setScen] = useState<Scen>(EMPTY);
  const [applying, setApplying] = useState(false);

  const load = async (t: 'current' | 'next', auto = false): Promise<void> => {
    setError(null);
    setModel(null);
    try {
      const m = await api.simulateModel(t);
      // Kỳ này chỉ còn 1–2 ngày: mô phỏng kỳ tới mới có ý nghĩa.
      if (auto && t === 'current' && m.period.daysLeft <= 2) {
        setTarget('next');
        return load('next');
      }
      setModel(m);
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
    void load(t);
  };
  useEffect(() => {
    void load('current', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (model) localStorage.setItem(SCEN_KEY(target), JSON.stringify(scen));
  }, [scen, model, target]);

  // Kịch bản gốc tính một lần; kịch bản chỉnh tính lại mỗi lần bấm nút (đồng bộ, vài mili giây).
  const base = useMemo(() => (model ? runSim(model) : null), [model]);
  const res = useMemo(() => (model ? runSim(model, toScenario(scen)) : null), [model, scen]);

  if (!model || !base || !res)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Mô phỏng tới cuối kỳ" back="/dashboard" />
        <LoadState error={error} onRetry={() => void load(target)} what="mô phỏng" />
      </div>
    );

  const changed = !isEmpty(scen);
  const flexCats = model.categories.filter((c) => !c.fixed);
  const upd = (f: (s: Scen) => Scen) => setScen((s) => f(s));
  const limitChanged = Object.values(scen.limitDelta).some((v) => v !== 0);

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
    { label: 'Tiết kiệm nhẹ 10%', icon: 'star', tone: 'mint', apply: (s) => ({ ...s, catScale: Object.fromEntries(flexCats.map((c) => [c.key, 0.9])) }) },
    { label: 'Cắt mua sắm, giải trí', icon: 'shopping-bag', tone: 'blush', apply: (s) => ({ ...s, catScale: { ...s.catScale, shopping: 0.6, entertainment: 0.6 } }) },
    { label: 'Cuối tuần nhẹ tay', icon: 'calendar', tone: 'gold', apply: (s) => ({ ...s, weekendScale: 0.7 }) },
    { label: 'Mỗi tuần 1 ngày không chi', icon: 'flame', tone: 'primary', apply: (s) => ({ ...s, noSpendDays: 1 }) },
    { label: 'Để dành 1 triệu', icon: 'trophy', tone: 'mint', apply: (s) => ({ ...s, savingsGoal: 1_000_000 }) },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mô phỏng tới cuối kỳ" back="/dashboard" />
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
                {t === 'current' ? 'Phần còn lại kỳ này' : 'Trọn kỳ tới'}
              </button>
            ))}
          </div>
        </div>

        {/* Kết quả luôn nhìn thấy khi kéo xuống chỉnh nút. */}
        <div className="sticky top-0 z-10 px-4 pb-2 pt-3">
          <Summary base={base} res={res} changed={changed} />
        </div>

        <div className="space-y-4 px-4">
          <section className="rounded-panel bg-white p-4 shadow-panel" aria-labelledby="chart-h">
            <h2 id="chart-h" className="text-[13px] font-semibold text-body">
              Kỳ {ddmm(model.period.start)} – {ddmm(model.period.end)} · {model.target === 'next' ? `${model.period.daysLeft} ngày, chưa chi gì` : `còn ${model.period.daysLeft} ngày`}
            </h2>
            <CumulativeChart days={res.days} baseDays={changed ? base.days : null} budget={res.flexibleBudget} today={model.period.today} />
            {changed && (
              <p className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] text-body">
                <span className="inline-flex items-center gap-1">
                  <span className="h-0.5 w-4 rounded bg-primary" /> Kịch bản của bạn
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-0.5 w-4 rounded bg-heading/40" /> Nhịp hiện tại
                </span>
              </p>
            )}
            <p className="num mt-2 text-[13.5px] leading-snug text-heading">{res.summary}</p>
          </section>

          <section aria-labelledby="preset-h">
            <div className="flex items-center justify-between px-1">
              <h2 id="preset-h" className="text-[13px] font-semibold text-body">
                Thử nhanh
              </h2>
              {changed && (
                <button onClick={() => setScen(EMPTY)} className="rounded-full px-2.5 py-1 text-[13px] font-semibold text-primary hover:bg-blush">
                  Đặt lại
                </button>
              )}
            </div>
            <div className="no-scrollbar -mx-4 mt-1.5 flex gap-2 overflow-x-auto px-4 pb-1">
              {presets.map((p) => (
                <QuickAction key={p.label} icon={p.icon} label={p.label} tone={p.tone} onClick={() => upd(p.apply)} />
              ))}
            </div>
          </section>

          <Card title="Chi theo danh mục" hint="Bấm − / + để chi ít hay nhiều hơn so với nhịp hiện tại, mỗi nấc 10%.">
            <ul className="space-y-3">
              {flexCats.map((c) => {
                const k = c.key;
                const sc = scen.catScale[k] ?? 1;
                const r = res.categories.find((x) => x.key === k);
                const b = base.categories.find((x) => x.key === k);
                const diff = (r?.projected ?? 0) - (b?.projected ?? 0);
                return (
                  <li key={k} className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-blush text-primary">
                      <Icon name={c.icon} size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold text-heading">{c.label}</span>
                      <span className="num block text-[12.5px] text-body">
                        {formatVND(r?.projected ?? 0)}
                        {r?.limit ? ` / ${short(r.limit)}` : ''}
                        {diff !== 0 && (
                          <span className={diff < 0 ? 'text-successink' : 'text-dangerink'}>
                            {' '}
                            ({diff > 0 ? '+' : ''}
                            {short(diff)})
                          </span>
                        )}
                      </span>
                    </span>
                    <Stepper
                      label={`Mức chi ${c.label}`}
                      value={sc === 1 ? '0%' : `${sc > 1 ? '+' : '−'}${Math.round(Math.abs(sc - 1) * 100)}%`}
                      active={sc !== 1}
                      onDec={() => upd((s) => ({ ...s, catScale: { ...s.catScale, [k]: Math.max(0, Math.round((sc - 0.1) * 10) / 10) } }))}
                      onInc={() => upd((s) => ({ ...s, catScale: { ...s.catScale, [k]: Math.min(2, Math.round((sc + 0.1) * 10) / 10) } }))}
                      decDisabled={sc <= 0}
                      incDisabled={sc >= 2}
                    />
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Nhịp trong tuần">
            <Row
              title="Chi cuối tuần"
              sub={scen.weekendScale === 1 ? 'Như thường lệ' : scen.weekendScale < 1 ? `Bớt ${Math.round((1 - scen.weekendScale) * 100)}% vào Thứ bảy, Chủ nhật` : `Thêm ${Math.round((scen.weekendScale - 1) * 100)}% vào cuối tuần`}
            >
              <Stepper
                label="Mức chi cuối tuần"
                value={`${Math.round(scen.weekendScale * 100)}%`}
                active={scen.weekendScale !== 1}
                onDec={() => upd((s) => ({ ...s, weekendScale: Math.max(0, Math.round((s.weekendScale - 0.1) * 10) / 10) }))}
                onInc={() => upd((s) => ({ ...s, weekendScale: Math.min(2, Math.round((s.weekendScale + 0.1) * 10) / 10) }))}
                decDisabled={scen.weekendScale <= 0}
                incDisabled={scen.weekendScale >= 2}
              />
            </Row>
            <Row
              title="Ngày không chi tiêu mỗi tuần"
              sub={res.noSpendWeekdays.length ? `Rơi vào ${res.noSpendWeekdays.map((d) => SIM_WEEKDAY_VI[d]).join(', ')}, ngày bạn ít chi nhất` : 'Chưa đặt'}
            >
              <Stepper
                label="Số ngày không chi mỗi tuần"
                value={String(scen.noSpendDays)}
                active={scen.noSpendDays > 0}
                onDec={() => upd((s) => ({ ...s, noSpendDays: Math.max(0, s.noSpendDays - 1) }))}
                onInc={() => upd((s) => ({ ...s, noSpendDays: Math.min(3, s.noSpendDays + 1) }))}
                decDisabled={scen.noSpendDays <= 0}
                incDisabled={scen.noSpendDays >= 3}
              />
            </Row>
          </Card>

          <Card title="Khoản sắp chi" hint="Thêm món định mua, chỉnh số tiền và ngày để xem có vượt không.">
            {scen.planned.length > 0 && (
              <ul className="space-y-3">
                {scen.planned.map((p) => (
                  <PlannedEditor
                    key={p.id}
                    p={p}
                    model={model}
                    onChange={(np) => upd((s) => ({ ...s, planned: s.planned.map((x) => (x.id === p.id ? np : x)) }))}
                    onRemove={() => upd((s) => ({ ...s, planned: s.planned.filter((x) => x.id !== p.id) }))}
                  />
                ))}
              </ul>
            )}
            <button
              onClick={() =>
                upd((s) => ({
                  ...s,
                  planned: [
                    ...s.planned,
                    {
                      id: Date.now(),
                      amount: 500_000,
                      category: flexCats.find((c) => c.key === 'shopping')?.key ?? flexCats[0]?.key ?? 'other',
                      date: model.future[Math.min(6, model.future.length - 1)]?.date ?? model.period.end,
                    },
                  ],
                }))
              }
              disabled={model.future.length === 0}
              className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well border border-line bg-white text-[14px] font-semibold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-40"
            >
              <Icon name="plus" size={16} /> Thêm khoản sắp chi
            </button>
          </Card>

          <Card title="Mục tiêu để dành cuối kỳ">
            <Row
              title={scen.savingsGoal ? formatVND(scen.savingsGoal) : 'Chưa đặt'}
              sub={
                res.goal
                  ? res.goal.cutPerDay > 0
                    ? `Khả năng đạt ${pct(res.goal.reachProb)}. Cần bớt khoảng ${formatVND(res.goal.cutPerDay)} mỗi ngày.`
                    : `Khả năng đạt ${pct(res.goal.reachProb)}. Giữ nhịp này là đủ.`
                  : 'Đặt số muốn còn lại để Ví chia lại mức chi mỗi ngày.'
              }
            >
              <Stepper
                label="Số tiền muốn để dành"
                value={scen.savingsGoal ? short(scen.savingsGoal) : '0'}
                active={scen.savingsGoal > 0}
                onDec={() => upd((s) => ({ ...s, savingsGoal: Math.max(0, s.savingsGoal - 100_000) }))}
                onInc={() => upd((s) => ({ ...s, savingsGoal: s.savingsGoal + 100_000 }))}
                decDisabled={scen.savingsGoal <= 0}
              />
            </Row>
          </Card>

          {res.flexibleBudget !== null && (
            <Card title="Hạn mức từng danh mục" hint="Chuyển hạn mức giữa các danh mục, mỗi nấc 100.000đ.">
              <ul className="space-y-3">
                {flexCats.map((c) => {
                  const r = res.categories.find((x) => x.key === c.key);
                  const delta = scen.limitDelta[c.key] ?? 0;
                  const lim = Math.max(0, (c.limit ?? 0) + delta);
                  return (
                    <li key={c.key} className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14.5px] font-semibold text-heading">{c.label}</span>
                        <span className={`num block text-[12.5px] ${r?.overProb != null && r.overProb >= 0.5 ? 'text-dangerink' : 'text-body'}`}>
                          {r?.overProb != null ? (r.overProb >= 0.5 ? `Khả năng vượt ${pct(r.overProb)}` : r.overProb >= 0.2 ? `Có thể vượt ${pct(r.overProb)}` : 'Ổn') : 'Chưa đặt hạn mức'}
                        </span>
                      </span>
                      <Stepper
                        label={`Hạn mức ${c.label}`}
                        value={lim ? short(lim) : '0'}
                        active={delta !== 0}
                        onDec={() => upd((s) => ({ ...s, limitDelta: { ...s.limitDelta, [c.key]: (s.limitDelta[c.key] ?? 0) - 100_000 } }))}
                        onInc={() => upd((s) => ({ ...s, limitDelta: { ...s.limitDelta, [c.key]: (s.limitDelta[c.key] ?? 0) + 100_000 } }))}
                        decDisabled={lim <= 0}
                      />
                    </li>
                  );
                })}
              </ul>
              {limitChanged && (
                <div className="mt-3 rounded-well bg-well p-3">
                  <p className="num text-[13px] text-heading">
                    Tổng hạn mức {signed(res.flexibleBudget - (base.flexibleBudget ?? 0))}
                    {res.flexibleBudget === base.flexibleBudget ? ' (chỉ chuyển giữa các danh mục)' : ''}.
                  </p>
                  <button
                    onClick={() => void applyLimits()}
                    disabled={applying}
                    className="press mt-2 min-h-[44px] w-full rounded-well bg-primary text-[14.5px] font-semibold text-white hover:bg-accent disabled:opacity-50"
                  >
                    {applying ? 'Đang lưu…' : 'Áp dụng hạn mức này cho kỳ'}
                  </button>
                </div>
              )}
            </Card>
          )}

          {res.flexibleBudget !== null && model.future.length > 0 && (
            <Card title="Nên chi mỗi ngày để vừa ngân sách" hint="Chia phần còn lại theo nhịp chi (đã tính các nút bạn chỉnh), không chia đều.">
              <div className="grid grid-cols-3 gap-2">
                {model.target === 'next' ? <Chip label="Ngày đầu kỳ" value={res.days.find((d) => d.actual === null)?.allowance ?? null} strong /> : <Chip label="Hôm nay" value={res.allowance.today} strong />}
                <Chip label="TB ngày thường" value={res.allowance.weekday} />
                <Chip label="TB cuối tuần" value={res.allowance.weekend} />
              </div>
              <DailyBars days={res.days.filter((d) => d.actual === null)} />
            </Card>
          )}

          <Card title="Nhịp chi của bạn" hint={model.source === 'history' ? `Học từ ${model.historyDays} ngày có chi tiêu gần đây.` : 'Lịch sử còn ít, Ví tạm dùng nhịp chi phổ biến.'}>
            <WeekdayBars avg={model.patterns.weekdayAvg} peak={model.patterns.peakWeekday} />
            {res.highlights.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {res.highlights.map((h) => (
                  <li key={h} className="num flex gap-2 text-[13.5px] leading-snug text-heading">
                    <Icon name="star" size={16} className="mt-0.5 text-primary" /> <span>{h}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <p className="px-1 text-[12px] leading-relaxed text-body">
            Ví chạy {res.runs} lần mô phỏng: mỗi ngày tới lấy ngẫu nhiên một ngày cùng thứ (và cùng giai đoạn sau lương) trong lịch sử của bạn rồi áp các nút bạn chỉnh. Con số là
            khoảng dự đoán, không phải lời hứa. Hoá đơn định kỳ tính riêng. Kịch bản được nhớ trên máy này.
          </p>
        </div>
      </div>
    </div>
  );
}

function Summary({ base, res, changed }: { base: SimResult; res: SimResult; changed: boolean }) {
  const bal = res.endBalance;
  const dBal = bal !== null && base.endBalance !== null ? bal - base.endBalance : 0;
  const over = res.overProb;
  const tone = over === null ? 'text-heading' : over >= 0.5 ? 'text-dangerink' : over >= 0.2 ? 'text-cautionink' : 'text-successink';
  return (
    <section className="rounded-panel bg-white/95 p-4 shadow-lift backdrop-blur" aria-live="polite" aria-label="Kết quả mô phỏng">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-body">{bal === null ? 'Dự kiến chi tới cuối kỳ' : bal >= 0 ? 'Còn lại cuối kỳ' : 'Vượt ngân sách cuối kỳ'}</p>
          <p className={`num text-[26px] font-extrabold leading-tight tracking-[-0.02em] ${bal !== null && bal < 0 ? 'text-dangerink' : 'text-heading'}`}>{formatVND(bal === null ? res.projected : Math.abs(bal))}</p>
          {changed && dBal !== 0 && (
            <span className={`num mt-0.5 inline-block rounded-full px-2 py-0.5 text-[12px] font-semibold ${dBal > 0 ? 'bg-mintsoft text-mintink' : 'bg-danger/10 text-dangerink'}`}>
              {signed(dBal)} so với nhịp hiện tại
            </span>
          )}
        </div>
        {over !== null && (
          <div className="shrink-0 text-right">
            <p className="text-[12.5px] font-semibold text-body">Khả năng vượt</p>
            <p className={`num text-[22px] font-bold leading-tight ${tone}`}>{pct(over)}</p>
            {changed && base.overProb !== null && base.overProb !== over && <p className="num text-[12px] text-body">trước đó {pct(base.overProb)}</p>}
          </div>
        )}
      </div>
      <p className="num mt-1.5 text-[12.5px] text-body">
        Dự kiến chi {formatVND(res.projected)}
        {res.flexibleBudget !== null && ` / ${formatVND(res.flexibleBudget)}`} · khoảng {short(res.low)}–{short(res.high)}
        {res.overDate && over !== null && over >= 0.5 ? ` · chạm hạn mức ~${ddmm(res.overDate)}` : ''}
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

function Row({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-semibold text-heading">{title}</span>
        <span className="num block text-[12.5px] leading-snug text-body">{sub}</span>
      </span>
      {children}
    </div>
  );
}

/** Nút − giá trị + dạng viên thuốc. Hai nút có nhãn riêng; kết quả đọc qua aria-live của khối tóm tắt. */
function Stepper({
  label,
  value,
  active,
  onDec,
  onInc,
  decDisabled = false,
  incDisabled = false,
}: {
  label: string;
  value: string;
  active: boolean;
  onDec: () => void;
  onInc: () => void;
  decDisabled?: boolean;
  incDisabled?: boolean;
}) {
  const btn =
    'grid h-9 w-9 place-items-center rounded-full bg-white text-[20px] font-semibold leading-none text-heading shadow-[0_2px_6px_-2px_rgba(107,0,64,0.2)] transition-colors hover:text-primary disabled:opacity-35';
  return (
    <div className={`flex shrink-0 items-center gap-1 rounded-full p-1 ${active ? 'bg-blush' : 'bg-well'}`} role="group" aria-label={label}>
      <button type="button" onClick={onDec} disabled={decDisabled} aria-label={`Giảm ${label.toLowerCase()}`} className={btn}>
        −
      </button>
      <span className={`num min-w-[3.25rem] text-center text-[13.5px] font-semibold ${active ? 'text-primary' : 'text-heading'}`}>{value}</span>
      <button type="button" onClick={onInc} disabled={incDisabled} aria-label={`Tăng ${label.toLowerCase()}`} className={btn}>
        +
      </button>
    </div>
  );
}

function PlannedEditor({ p, model, onChange, onRemove }: { p: PlannedRow; model: SimModel; onChange: (p: PlannedRow) => void; onRemove: () => void }) {
  // Nấc tăng giảm theo cỡ khoản: dưới 1 triệu 100k, tới 5 triệu 500k, lớn hơn 1 triệu.
  const stepFor = (v: number) => (v >= 5_000_000 ? 1_000_000 : v >= 1_000_000 ? 500_000 : 100_000);
  return (
    <li className="rounded-well bg-well p-3">
      <div className="flex items-center gap-2">
        <select
          value={p.category}
          onChange={(e) => onChange({ ...p, category: e.target.value })}
          aria-label="Danh mục khoản sắp chi"
          className="min-h-[40px] min-w-0 flex-1 rounded-full border-0 bg-white px-3 text-[14px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          {model.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          value={p.date}
          onChange={(e) => onChange({ ...p, date: e.target.value })}
          aria-label="Ngày chi"
          className="num min-h-[40px] w-[7.5rem] rounded-full border-0 bg-white px-3 text-[14px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          {model.future.map((f) => (
            <option key={f.date} value={f.date}>
              {WD[f.weekday]} {ddmm(f.date)}
            </option>
          ))}
        </select>
        <button onClick={onRemove} aria-label="Bỏ khoản này" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-body hover:bg-white hover:text-dangerink">
          <Icon name="x" size={16} />
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <input
          inputMode="numeric"
          aria-label="Số tiền khoản sắp chi"
          value={p.amount ? p.amount.toLocaleString('vi-VN') : ''}
          onChange={(e) => onChange({ ...p, amount: Number(e.target.value.replace(/\D/g, '').slice(0, 10)) })}
          className="num min-h-[40px] w-0 min-w-0 flex-1 rounded-full border-0 bg-white px-3 text-[15px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
        />
        <Stepper
          label="Số tiền"
          value={`±${short(stepFor(p.amount))}`}
          active
          onDec={() => onChange({ ...p, amount: Math.max(0, p.amount - stepFor(Math.max(0, p.amount - 1))) })}
          onInc={() => onChange({ ...p, amount: p.amount + stepFor(p.amount) })}
          decDisabled={p.amount <= 0}
        />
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

/** Chi cộng dồn: thực tế (liền), kịch bản (đứt, có dải 10–90%), nhịp hiện tại (xám) khi đã chỉnh, đường ngân sách. */
function CumulativeChart({ days, baseDays, budget, today }: { days: SpendSimDay[]; baseDays: SpendSimDay[] | null; budget: number | null; today: string }) {
  const W = 320;
  const H = 150;
  const P = { l: 4, r: 40, t: 10, b: 18 };
  const max = Math.max(budget ?? 0, ...days.map((d) => d.cumHigh), ...(baseDays ?? []).map((d) => d.cumExpected)) * 1.06 || 1;
  const x = (i: number) => P.l + (i / Math.max(1, days.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const ti = days.findIndex((d) => d.date === today);
  const fi = Math.max(ti, 0);
  const line = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
  const origin: [number, number][] = ti < 0 ? [[x(0), y(0)]] : [];
  const past = ti >= 0 ? days.slice(0, ti + 1).map((d, i) => [x(i), y(d.cumExpected)] as [number, number]) : [];
  const fut = [...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumExpected)] as [number, number])];
  const baseFut = baseDays ? [...origin, ...baseDays.slice(fi).map((d, k) => [x(fi + k), y(d.cumExpected)] as [number, number])] : null;
  const band =
    line([...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumHigh)] as [number, number])]) +
    [...origin, ...days.slice(fi).map((d, k) => [x(fi + k), y(d.cumLow)] as [number, number])]
      .reverse()
      .map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`)
      .join('') +
    'Z';
  const last = days.at(-1)!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`Biểu đồ chi cộng dồn: dự kiến cuối kỳ ${formatVND(last.cumExpected)}${budget ? `, ngân sách ${formatVND(budget)}` : ''}`}>
      {fi < days.length - 1 && <path d={band} fill="#A50064" fillOpacity={0.1} />}
      {budget !== null && (
        <g>
          <line x1={P.l} x2={W - P.r} y1={y(budget)} y2={y(budget)} stroke="#E53935" strokeWidth={1.2} strokeDasharray="4 3" />
          <text x={W - P.r + 4} y={y(budget) + 4} fontSize={10} fill="#B3261E" fontWeight={700}>
            {short(budget)}
          </text>
        </g>
      )}
      {baseFut && baseFut.length > 1 && <path d={line(baseFut)} fill="none" stroke="#5A4752" strokeOpacity={0.45} strokeWidth={1.6} strokeDasharray="2 3" />}
      {past.length > 1 && <path d={line(past)} fill="none" stroke="#A50064" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
      {fut.length > 1 && <path d={line(fut)} fill="none" stroke="#A50064" strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" />}
      {ti >= 0 && (
        <g>
          <line x1={x(ti)} x2={x(ti)} y1={P.t} y2={H - P.b} stroke="#5A4752" strokeOpacity={0.35} strokeWidth={1} />
          <circle cx={x(ti)} cy={y(days[ti]!.cumExpected)} r={3.6} fill="#A50064" stroke="#fff" strokeWidth={1.5} />
        </g>
      )}
      {days.map((d, i) => (d.planned > 0 ? <circle key={d.date} cx={x(i)} cy={y(d.cumExpected)} r={4} fill="#FFC14D" stroke="#7A4E00" strokeWidth={1.2} /> : null))}
      <text x={W - P.r + 4} y={y(last.cumExpected) + 4} fontSize={10} fill="#24091A" fontWeight={700}>
        {short(last.cumExpected)}
      </text>
      <text x={P.l} y={H - 4} fontSize={10} fill="#5A4752">
        {ddmm(days[0]!.date)}
      </text>
      <text x={W - P.r} y={H - 4} fontSize={10} fill="#5A4752" textAnchor="end">
        {ddmm(last.date)}
      </text>
    </svg>
  );
}

/** Ngày tới: cột = mức nên chi theo nhịp; vạch = mức thường chi (trung vị). Cuối tuần tô vàng; ngày không chi để trống. */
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
          <span key={d.date} className={`flex-1 text-center text-[10px] font-semibold ${isWeekend(d.weekday) ? 'text-goldink' : 'text-body'}`}>
            {WD[d.weekday]}
          </span>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-body">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-primary/80" /> Nên chi ngày thường
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-gold" /> Nên chi cuối tuần
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 rounded bg-heading/70" /> Mức thường chi theo kịch bản
        </span>
      </p>
    </div>
  );
}

function WeekdayBars({ avg, peak }: { avg: number[]; peak: number | null }) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const max = Math.max(1, ...avg);
  return (
    <div className="grid grid-cols-7 gap-1.5" role="list" aria-label="Trung bình chi theo thứ">
      {order.map((wd) => {
        const v = avg[wd] ?? 0;
        return (
          <div key={wd} role="listitem" aria-label={`${WD[wd]}: ${formatVND(v)}`} className="flex flex-col items-center">
            <div className="flex h-20 w-full items-end">
              <div className={`bar-in w-full rounded-t-[8px] ${wd === peak ? 'bg-primary' : isWeekend(wd) ? 'bg-gold' : 'bg-primary/35'}`} style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 3 : 0 }} />
            </div>
            <span className={`mt-1 text-[11px] font-semibold ${isWeekend(wd) ? 'text-goldink' : 'text-body'}`}>{WD[wd]}</span>
            <span className="num text-[10.5px] text-body">{short(v)}</span>
          </div>
        );
      })}
    </div>
  );
}
