import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compensationPlan, formatPercent, formatVND, runSim, totalCutPlan, type SimModel, type SimPlanned, type SimResult, type SimScenario, type SpendSimDay } from '@app/shared';
import { api, ApiRequestError } from '../api';
import { useApp } from '../app/AppContext';
import { Icon } from '../components/Icon';
import { ddmm } from '../components/InsightPanel';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { Vi } from '../components/Vi';
import { useListen } from '../voice/useSpeech';
import { SCEN_KEY } from '../app/simScenario';

/**
 * /simulate: mô phỏng tới cuối kỳ lương này theo nhịp tiêu dùng, thao tác bằng trò chuyện với Ví. Chỉ một kỳ (Linh duyệt
 * 01/12): kỳ lương sau để màn Gợi ý ngân sách kỳ sau lo; API vẫn nhận target=next.
 * - Trên: chọn kỳ, kết quả chính và biểu đồ thu gọn (chạm để mở đầy đủ: thực tế xám, dự báo tím có dải 10–90%,
 *   mức chi thường lệ, ngân sách). Dưới đó là các thay đổi đang áp dụng, bỏ được từng cái.
 * - Dưới: hội thoại. Chạm gợi ý nhanh hoặc nhắn/nói ("bớt ăn uống 20%", "mua tai nghe 2 triệu ngày 20"); Ví trả lời
 *   bằng thẻ trước/sau và lời nhận xét. Hỏi "mỗi ngày nên chi bao nhiêu" thì Ví trả thẻ phân bổ theo nhịp.
 * - Trực tiếp (tài khoản demo): cứ 15 giây có một khoản chi mới theo khung giờ, mô phỏng tính lại ngay.
 * API trả mô hình một lần (POST /api/simulate/model); mọi thay đổi chạy lại runSim trên máy (vài mili giây).
 */

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const isWeekend = (wd: number) => wd === 0 || wd === 6;
const LIVE_MS = 15_000;
const LIVE_KEY = 'vi.simLive';
function short(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}${(Math.round(a / 100_000) / 10).toString().replace('.', ',')}tr`;
  if (a >= 1000) return `${sign}${Math.round(a / 1000)}k`;
  return `${sign}${a}`;
}
/** Số tiền cho người đọc (QC 01/12): "2,6 triệu", "450.000đ"; không viết "2,6tr". */
function words(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${(Math.round(a / 100_000) / 10).toString().replace('.', ',')} triệu`;
  return formatVND(Math.round(a / 1000) * 1000);
}
/** Mức đổi của một hệ số chi: 0,635 → "−36,5%" (giữ phần thập phân, QC 02/12: 36,5% từng hiện thành −36%). */
const scaleText = (v: number) => `${v < 1 ? '−' : '+'}${formatPercent(Math.abs(1 - v))}`;
/** Tổng ngân sách của các mục hóa đơn cố định: mô phỏng không tính phần này vào chi hằng ngày. */
const fixedBudgetOf = (m: SimModel) => m.categories.filter((c) => c.fixed).reduce((t, c) => t + (c.limit ?? 0), 0);
const signed = (v: number) => (v > 0 ? `+${formatVND(v)}` : v < 0 ? `−${formatVND(-v)}` : '0đ');

interface PlannedRow extends SimPlanned {
  id: number;
  /** Câu người dùng nhắn khi thêm khoản này, để "thôi bỏ tai nghe đi" tìm đúng khoản cần gỡ. */
  said?: string;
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
const toScenario = (s: Scen): SimScenario => ({ ...s, planned: s.planned.map(({ id: _id, said: _said, ...p }) => p) });

/** Bỏ dấu tiếng Việt, chữ thường: so câu "thôi bỏ tai nghe" với câu đã nhắn lúc thêm khoản. */
const fold = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const UNDO = /^(thoi|huy|bo|xoa|go|khong mua|dung mua)\b/;
const UNDO_FILLER = new Set(['thoi', 'huy', 'bo', 'xoa', 'go', 'khong', 'mua', 'dung', 'di', 'nhe', 'nha', 'cai', 'chiec', 'khoan', 'luon', 'nua', 'ra', 'thi', 'vay', 'do', 'minh', 'em', 'toi', 'han', 'giup', 'dum']);

/**
 * "Thôi bỏ tai nghe đi", "huỷ khoản vừa thêm": các khoản dự định cần gỡ (QC 02/12 vòng 7, S25.1). Chỉ khớp khoản đã thêm bằng
 * lời; không khớp khoản nào thì null để câu đi tiếp như một kịch bản ("bỏ trà sữa" là bớt món, không phải gỡ khoản).
 */
function undoTargets(text: string, planned: PlannedRow[]): PlannedRow[] | null {
  const n = fold(text);
  if (!UNDO.test(n)) return null;
  // "Thôi bỏ tai nghe đi" mà chưa thêm khoản nào: nói rõ, không trả "chưa hiểu" (QC vòng 7, S25.1). "Bỏ trà sữa" (bớt món) vẫn đi tiếp.
  if (planned.length === 0) return /^(thoi|huy|xoa|go)\b/.test(n) ? [] : null;
  if (/\b(vua (roi|them|nay)|cuoi cung|luc nay)\b/.test(n)) return [planned[planned.length - 1]!];
  const words = n.split(' ').filter((w) => w.length >= 2 && !UNDO_FILLER.has(w));
  if (words.length === 0) return null;
  const hits = planned.filter((p) => p.said && words.every((w) => fold(p.said!).split(' ').includes(w)));
  return hits.length > 0 ? hits : /^(thoi|huy|xoa|go)\b/.test(n) ? [] : null;
}

/** Mô tả ngắn các thay đổi (gửi kèm cho lời nhận xét). */
function changesOf(s: Scen, label: (k: string) => string): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(s.catScale)) if (v !== 1) out.push(v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${scaleText(v)}`);
  if (s.weekendScale !== 1) out.push(`Cuối tuần ${scaleText(s.weekendScale)}`);
  if (s.noSpendDays) out.push(`${s.noSpendDays} ngày không chi mỗi tuần`);
  for (const p of s.planned) out.push(`${label(p.category)} ${formatVND(p.amount)} ngày ${ddmm(p.date)}`);
  if (s.savingsGoal) out.push(`Để dành ${formatVND(s.savingsGoal)}`);
  for (const [k, v] of Object.entries(s.limitDelta)) if (v) out.push(`Ngân sách ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`);
  return out;
}
const outcome = (r: SimResult) => ({ projected: r.projected, endBalance: r.endBalance, overProb: r.overProb, goal: r.goal });

/** Số chính của một lần mô phỏng, để thẻ trước/sau trong chat không đổi khi kịch bản đổi tiếp. */
interface Snap {
  projected: number;
  savings: number | null;
  keep: number | null;
  /** Mục chi linh hoạt sau kịch bản: để gợi ý bớt mục nào khi vượt. */
  cats?: { key: string; label: string; limit: number | null; projected: number; priority?: 1 | 2 | 3 }[];
}
const snapOf = (r: SimResult): Snap => ({ projected: r.projected, savings: r.savingsAmount, keep: r.keepWithinProb, cats: r.categories.map((c) => ({ key: c.key, label: c.label, limit: c.limit, projected: c.projected, priority: c.priority })) });

type Msg =
  | { id: number; role: 'user'; text: string }
  | {
      id: number;
      role: 'vi';
      text: string;
      chips?: string[];
      /** Thẻ trước/sau một thay đổi kịch bản. */
      compare?: { before: Snap; after: Snap; raised?: string[]; daysLeft?: number };
      /** Đang chờ lời nhận xét. */
      pending?: boolean;
      /** Thẻ "mỗi ngày nên chi". */
      allowance?: { first: number | null; firstLabel: string; weekday: number | null; weekend: number | null; days: SpendSimDay[] };
      /** Nút lưu hạn mức mới. */
      applyLimits?: boolean;
      /** Ví hỏi lại kèm lựa chọn (vd ngày đã sang tháng sau): bấm thì gửi `text` như một câu mới. */
      options?: { label: string; text: string }[];
    }
  | { id: number; role: 'event'; text: string; delta: number | null };

let msgSeq = 0;
const nextId = () => ++msgSeq;

export function Simulate() {
  const { toast, refresh } = useApp();
  const target = 'current' as const;
  const [model, setModel] = useState<SimModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scen, setScen] = useState<Scen>(EMPTY);
  const [view, setView] = useState<string>('total');
  const [chartOpen, setChartOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [ask, setAsk] = useState('');
  const [asking, setAsking] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [editPlanned, setEditPlanned] = useState<number | null>(null);
  const [live, setLive] = useState(() => localStorage.getItem(LIVE_KEY) === '1');
  const [liveBusy, setLiveBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const listen = useListen({ onInterim: (t) => setAsk(t), onFinal: (t) => void askVi(t) });

  const push = useCallback((...m: Msg[]) => setMsgs((xs) => [...xs, ...m].slice(-40)), []);
  const patch = useCallback((id: number, p: Partial<Extract<Msg, { role: 'vi' }>>) => setMsgs((xs) => xs.map((m) => (m.id === id && m.role === 'vi' ? { ...m, ...p } : m))), []);

  const label = useCallback((k: string) => model?.categories.find((c) => c.key === k)?.label ?? k, [model]);

  /** Lời chào đầu hội thoại: kỳ nào, còn bao nhiêu ngày, dự kiến ra sao, hạn mức lấy từ đâu. */
  function greet(m: SimModel, base: SimResult, restored: Scen): Msg[] {
    const days = m.future.length;
    const span = `${ddmm(m.period.start)} – ${ddmm(m.period.end)}`;
    const budget = base.flexibleBudget;
    // Mô phỏng chỉ tính phần chi hằng ngày, nên nói rõ con số này là tổng ngân sách trừ hóa đơn cố định,
    // để không lệch với tổng ở Tổng quan (Linh hỏi 02/12: "ngoài một kiểu, trong mô phỏng một kiểu")
    const bills = fixedBudgetOf(m);
    const why = budget !== null && bills > 0 ? ` (tổng ${formatVND(budget + bills)} trừ ${formatVND(bills)} hóa đơn cố định)` : '';
    const head =
      m.target === 'next'
        ? `Tháng sau (${span}): nếu giữ nhịp chi hiện tại, bạn sẽ chi ${formatVND(base.projected)}${budget !== null ? `, trong khi ngân sách chi tiêu là ${formatVND(budget)}${why}` : ''}.`
        : days === 0
          ? `Hôm nay là ngày cuối tháng ngân sách (${span}). Bạn đã chi ${formatVND(base.spentSoFar)}${budget !== null ? `, ngân sách chi tiêu là ${formatVND(budget)}${why}` : ''}. Từ mai Ví sẽ mô phỏng cho tháng mới.`
          : `Còn ${days} ngày nữa là hết tháng ngân sách (${span}). Bạn đã chi ${formatVND(base.spentSoFar)}. Nếu cứ chi như vậy, cuối tháng sẽ là ${formatVND(base.projected)}${budget !== null ? `, trong khi ngân sách chi tiêu là ${formatVND(budget)}${why}` : ''}.`;
    const tail =
      base.savingsAmount === null ? '' : base.savingsAmount >= 0 ? ` Dự kiến còn dư ${formatVND(base.savingsAmount)}.` : ` Như vậy là vượt ${formatVND(-base.savingsAmount)}.`;
    const out: Msg[] = [{ id: nextId(), role: 'vi', text: `${head}${tail} Bạn muốn thử cách nào? Chạm gợi ý bên dưới hoặc nhắn cho Ví.` }];
    if (m.budgetNote) out.push({ id: nextId(), role: 'vi', text: m.budgetNote });
    if (!isEmpty(restored)) out.push({ id: nextId(), role: 'vi', text: 'Mình giữ lại lần tính thử trước của bạn:', chips: changesOf(restored, (k) => m.categories.find((c) => c.key === k)?.label ?? k) });
    return out;
  }

  const load = async (t: 'current' | 'next'): Promise<void> => {
    setError(null);
    setModel(null);
    try {
      const m = await api.simulateModel(t);
      let restored = EMPTY;
      try {
        const saved = JSON.parse(localStorage.getItem(SCEN_KEY(t)) ?? 'null') as Scen | null;
        if (saved) restored = { ...EMPTY, ...saved, planned: (saved.planned ?? []).filter((p) => p.date >= (m.future[0]?.date ?? '') && p.date <= m.period.end) };
      } catch {
        restored = EMPTY;
      }
      setModel(m);
      setView('total');
      setScen(restored);
      setMsgs(greet(m, runSim(m), restored));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load('current');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (model) localStorage.setItem(SCEN_KEY(target), JSON.stringify(scen));
  }, [scen, model, target]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [msgs.length, asking]);

  const base = useMemo(() => (model ? runSim(model) : null), [model]);
  const baseView = useMemo(() => (model ? runSim(model, undefined, undefined, { categorySeries: view === 'total' ? [] : [view] }) : null), [model, view]);
  const res = useMemo(() => (model ? runSim(model, toScenario(scen), undefined, { categorySeries: view === 'total' ? [] : [view] }) : null), [model, scen, view]);
  const resRef = useRef<SimResult | null>(null);
  resRef.current = res;
  const scenRef = useRef(scen);
  scenRef.current = scen;

  /** Áp một thay đổi: ghi câu của người dùng, Ví trả thẻ trước/sau ngay, lời nhận xét đến sau. */
  function change(said: string, f: (s: Scen) => Scen, understood?: string[], lead?: string) {
    if (!model || !base || !res) return;
    const next = f(scen);
    const after = runSim(model, toScenario(next));
    setScen(next);
    // Biểu đồ phía trên mở ra để người dùng thấy đường dự báo đổi theo câu vừa nhắn (Linh duyệt 01/12)
    if (!isEmpty(next)) setChartOpen(true);
    const id = nextId();
    const limitsChanged = Object.values(next.limitDelta).some((v) => v !== 0);
    const raised = Object.entries(next.catScale).filter(([, v]) => v > 1).map(([k]) => k);
    push({ id: nextId(), role: 'user', text: said }, { id, role: 'vi', text: '', chips: understood, compare: { before: snapOf(res), after: snapOf(after), raised, daysLeft: model.period.daysLeft }, pending: true, applyLimits: limitsChanged });
    if (isEmpty(next)) {
      patch(id, { pending: false, text: `${lead ? `${lead} ` : ''}Đã về nhịp chi hiện tại của bạn.` });
      return;
    }
    if (lead) {
      patch(id, { pending: false, text: `${lead} ${summaryLine(snapOf(res), snapOf(after))}` });
      return;
    }
    api
      .simulateExplain({
        base: outcome(base),
        scenario: outcome(after),
        changes: changesOf(next, label),
        categories: after.categories.map((c) => ({ key: c.key, label: c.label, limit: c.limit, projected: c.projected, priority: c.priority })),
        // Câu gốc ("nếu bỏ trà sữa thì cuối tháng còn bao nhiêu"): Ví trả lời đúng vế hỏi (QC vòng 7, S09, S16–S18)
        question: said,
        days_left: model.period.daysLeft,
      })
      .then((r) => patch(id, { pending: false, text: r.text }))
      .catch(() => patch(id, { pending: false, text: summaryLine(snapOf(res), snapOf(after)) }));
  }

  /** Giải thích kết quả đang xem (kịch bản hiện tại so với nhịp chi hiện tại), không đổi kịch bản. */
  function explain(said: string) {
    if (!model || !base || !res) return;
    const now = runSim(model, toScenario(scen));
    const id = nextId();
    push({ id: nextId(), role: 'user', text: said }, { id, role: 'vi', text: '', pending: true });
    api
      .simulateExplain({
        base: outcome(base),
        scenario: outcome(now),
        changes: isEmpty(scen) ? [] : changesOf(scen, label),
        // Số liệu để Ví giải thích chi tiết: đã chi, còn mấy ngày, mục nào vượt hay còn trong mức (máy chủ ghép câu, không viết lại số)
        detail: {
          spent_so_far: now.spentSoFar,
          days_left: model.period.daysLeft,
          end: model.period.end,
          categories: now.categories.map((c) => ({ label: c.label, limit: c.limit, projected: c.projected, spent: c.spent })),
        },
        // Câu gốc: Ví trả lời đúng câu này ("có vượt không" → "Có, vượt X"), không đọc lại cả đoạn dự báo (QC vòng 7, G1)
        question: said,
      })
      .then((r) => patch(id, { pending: false, text: r.text }))
      .catch(() => patch(id, { pending: false, text: summaryLine(snapOf(base), snapOf(now)) }));
  }

  function allowance(said: string) {
    if (!model || !res) return;
    push({ id: nextId(), role: 'user', text: said });
    if (res.flexibleBudget === null || model.future.length === 0) {
      push({ id: nextId(), role: 'vi', text: res.flexibleBudget === null ? 'Bạn chưa đặt ngân sách tháng này nên mình chưa chia được mức chi mỗi ngày.' : 'Tháng ngân sách này đã hết ngày để chia. Từ mai Ví chia cho tháng mới nhé.' });
      return;
    }
    const days = res.days.filter((d) => d.actual === null);
    push({
      id: nextId(),
      role: 'vi',
      text: 'Chia phần ngân sách còn lại theo nhịp chi của bạn (đã tính cả phần bạn đang thử), cuối tuần được nhiều hơn ngày thường:',
      allowance: {
        first: model.target === 'next' ? (days[0]?.allowance ?? null) : res.allowance.today,
        firstLabel: model.target === 'next' ? 'Ngày đầu tháng' : 'Hôm nay',
        weekday: res.allowance.weekday,
        weekend: res.allowance.weekend,
        days,
      },
    });
  }

  /**
   * "Nếu mỗi ngày chỉ tiêu 100k thì cuối tháng còn bao nhiêu" (QC vòng 7, G7): đã chi + mức mỗi ngày × số ngày còn lại, so với
   * ngân sách linh hoạt. Không dùng nhịp chi dự báo, vì người dùng tự đặt mức.
   */
  function dailyAnswer(daily: number): string {
    if (!model || !base) return '';
    const days = model.period.daysLeft;
    const spent = base.spentSoFar;
    const rest = daily * days;
    const total = spent + rest;
    const calc = `${days} ngày × ${formatVND(daily)} = ${formatVND(rest)}, cộng ${formatVND(spent)} đã chi là ${formatVND(total)}`;
    if (base.flexibleBudget === null) return `Cả tháng bạn chi ${formatVND(total)}: ${calc}. Bạn chưa đặt ngân sách nên mình chưa so được.`;
    const left = base.flexibleBudget - total;
    const head = left >= 0 ? `Còn ${formatVND(left)}: ${calc}, trong ngân sách ${formatVND(base.flexibleBudget)}.` : `Vẫn vượt ${formatVND(-left)}: ${calc}, quá ngân sách ${formatVND(base.flexibleBudget)}.`;
    const d = base.projected - total;
    return d > 0 ? `${head} So với nhịp chi hiện tại, bạn chi ít hơn ${formatVND(d)}.` : head;
  }

  /** Nhờ Ví bằng lời: câu → kịch bản, gộp vào kịch bản hiện tại. */
  async function askVi(text: string) {
    const q = text.trim();
    if (!q || asking || !model) return;
    // Hỏi mức nên chi mỗi ngày (không kèm số); "mỗi ngày chỉ tiêu 100k thì…" là câu tính thử, để API đọc (QC vòng 7, G7)
    if ((/(mỗi|moi) (ngày|ngay).*(chi|tiêu|tieu)|nên chi bao nhiêu|nen chi bao nhieu/i.test(q)) && !/\d/.test(q)) {
      setAsk('');
      allowance(q);
      return;
    }
    const undo = undoTargets(q, scen.planned);
    if (undo && undo.length === 0) {
      setAsk('');
      push({ id: nextId(), role: 'user', text: q }, { id: nextId(), role: 'vi', text: scen.planned.length === 0 ? 'Bạn chưa thêm khoản dự định nào nên không có gì để bỏ.' : 'Mình không thấy khoản dự định nào như vậy trong các khoản bạn đã thêm.' });
      return;
    }
    if (undo) {
      setAsk('');
      const gone = new Set(undo.map((p) => p.id));
      const what = undo.map((p) => `${label(p.category)} ${formatVND(p.amount)} ngày ${ddmm(p.date)}`).join(', ');
      change(q, (s) => ({ ...s, planned: s.planned.filter((p) => !gone.has(p.id)) }), undefined, `Đã bỏ ${what}.`);
      return;
    }
    setAsking(true);
    setAsk('');
    try {
      const r = await api.simulateParse(q, target);
      // Ví trả lời bằng lời, kịch bản giữ nguyên (vd trả góp khi đang xem tháng này: kỳ đầu ở tháng sau)
      if (r.intent === 'answer' && r.answer) {
        push({ id: nextId(), role: 'user', text: q }, { id: nextId(), role: 'vi', text: r.answer });
        return;
      }
      // Hỏi lại kèm lựa chọn ("ngày 20 đã sang tháng sau…", "chi ít hơn hay giảm ngân sách?")
      if (r.intent === 'clarify' && r.question) {
        push({ id: nextId(), role: 'user', text: q }, { id: nextId(), role: 'vi', text: r.question, options: r.options ?? [] });
        return;
      }
      if (r.intent === 'daily' && r.daily) {
        push({ id: nextId(), role: 'user', text: q }, { id: nextId(), role: 'vi', text: dailyAnswer(r.daily) });
        return;
      }
      const sc = r.scenario;
      // Câu hỏi giải thích ("giải thích chi tiết", "sao lại vượt"): giải thích kết quả đang xem, không tạo kịch bản mới (Linh 02/12)
      if (r.intent === 'question') {
        explain(q);
        return;
      }
      if (r.understood.length === 0) {
        push(
          { id: nextId(), role: 'user', text: q },
          { id: nextId(), role: 'vi', text: 'Mình chưa hiểu ý này. Bạn thử nói rõ số tiền hoặc phần trăm, vd "bớt ăn uống 20%", "tăng ngân sách ăn uống 300k" hay "mua tai nghe 2 triệu ngày 20".' },
        );
        return;
      }
      change(
        q,
        (s) => ({
          ...s,
          catScale: { ...s.catScale, ...(sc.catScale ?? {}) },
          weekendScale: sc.weekendScale ?? s.weekendScale,
          noSpendDays: sc.noSpendDays ?? s.noSpendDays,
          limitDelta: { ...s.limitDelta, ...(sc.limitDelta ?? {}) },
          planned: [...s.planned, ...(sc.planned ?? []).map((p, i) => ({ ...p, id: Date.now() + i, said: q }))],
          savingsGoal: sc.savingsGoal ?? s.savingsGoal,
        }),
        r.understood,
      );
    } catch (e) {
      push({ id: nextId(), role: 'user', text: q }, { id: nextId(), role: 'vi', text: `Chưa xử lý được: ${(e as Error).message}` });
    } finally {
      setAsking(false);
    }
  }

  // Trực tiếp: cứ LIVE_MS có một khoản chi mới (tài khoản demo); tải lại mô hình, giữ kịch bản, báo thay đổi dự kiến.
  useEffect(() => {
    localStorage.setItem(LIVE_KEY, live ? '1' : '0');
    if (!live) return;
    let stop = false;
    const tick = async () => {
      if (stop || document.hidden) return;
      setLiveBusy(true);
      try {
        const r = await api.timelineTick();
        if (!r.transaction || stop) return;
        const m = await api.simulateModel(target);
        if (stop) return;
        const before = resRef.current;
        const after = runSim(m, toScenario(scenRef.current));
        setModel(m);
        const delta = before ? after.projected - before.projected : null;
        push({ id: nextId(), role: 'event', text: r.message ?? 'Vừa có khoản chi mới.', delta });
        void refresh();
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 403) {
          setLive(false);
          toast(e.message, 'warn');
        }
      } finally {
        setLiveBusy(false);
      }
    };
    void tick();
    const t = window.setInterval(() => void tick(), LIVE_MS);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, target]);

  if (!model || !base || !res)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Mô phỏng" large />
        <LoadState error={error} onRetry={() => void load(target)} what="mô phỏng" />
      </div>
    );

  const changed = !isEmpty(scen);
  const flexCats = model.categories.filter((c) => !c.fixed);
  const futureDays = model.future.length;
  const upd = (f: (s: Scen) => Scen) => setScen((s) => f(s));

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
      toast('Đã lưu ngân sách mới', 'ok');
      upd((s) => ({ ...s, limitDelta: {} }));
      await load(target);
    } catch (e) {
      toast((e as Error).message, 'warn');
    } finally {
      setApplying(false);
    }
  };

  // Danh mục chi nhiều nhất tới cuối kỳ: gợi ý tăng/giảm nhanh cho đúng chỗ đáng chỉnh.
  const top = [...flexCats].sort(
    (a, b) =>
      (base.categories.find((x) => x.key === b.key)?.projected ?? 0) - (base.categories.find((x) => x.key === b.key)?.spent ?? 0) -
      ((base.categories.find((x) => x.key === a.key)?.projected ?? 0) - (base.categories.find((x) => x.key === a.key)?.spent ?? 0)),
  )[0];
  const scaled = (k: string, f: number) => (s: Scen) => ({ ...s, catScale: { ...s.catScale, [k]: Math.max(0, Math.round((s.catScale[k] ?? 1) * f * 1000) / 1000) } });
  const fresh = !msgs.some((m) => m.role === 'user');
  const cut = flexCats.find((c) => c.key === 'food') ?? top;
  const quick: { label: string; run: () => void }[] = [
    { label: 'Mỗi ngày nên chi bao nhiêu?', run: () => allowance('Mỗi ngày nên chi bao nhiêu?') },
    // Gợi ý theo các câu đã ra kịch bản đúng ở QC Mô phỏng 02/12; bỏ "ngày 20" vì ngày ngoài tháng bị đổi lặng lẽ
    ...(cut && futureDays > 0
      ? [{ label: `Bớt ${cut.label.toLocaleLowerCase('vi')} 20%`, run: () => change(`Bớt ${cut.label.toLocaleLowerCase('vi')} 20%`, scaled(cut.key, 0.8)) }]
      : []),
    ...(futureDays > 0
      ? [
          { label: 'Mua giày 800k', run: () => void askVi('Mua giày 800k') },
          { label: 'Mỗi tuần 2 ngày không chi', run: () => change('Mỗi tuần 2 ngày không chi', (s) => ({ ...s, noSpendDays: 2 })) },
          { label: 'Cuối tuần nhẹ tay', run: () => change('Cuối tuần nhẹ tay', (s) => ({ ...s, weekendScale: 0.7 })) },
          { label: 'Để dành 1 triệu', run: () => change('Để dành 1 triệu', (s) => ({ ...s, savingsGoal: 1_000_000 })) },
        ]
      : []),
  ];

  // Các thay đổi đang áp dụng, mỗi cái bỏ được riêng (bỏ cũng là một lượt trong hội thoại).
  const applied: { key: string; text: string; remove: () => void }[] = [
    ...Object.entries(scen.catScale)
      .filter(([, v]) => v !== 1)
      .map(([k, v]) => {
        const text = v === 0 ? `Không chi ${label(k)}` : `${label(k)} ${scaleText(v)}`;
        return { key: `c-${k}`, text, remove: () => change(`Bỏ "${text}"`, (s) => ({ ...s, catScale: { ...s.catScale, [k]: 1 } })) };
      }),
    ...(scen.weekendScale !== 1
      ? [{ key: 'w', text: `Cuối tuần ${scaleText(scen.weekendScale)}`, remove: () => change('Bỏ thay đổi cuối tuần', (s) => ({ ...s, weekendScale: 1 })) }]
      : []),
    ...(scen.noSpendDays
      ? [
          {
            key: 'n',
            text: `${scen.noSpendDays} ngày không chi/tuần${res.noSpendWeekdays.length ? ` (${res.noSpendWeekdays.map((d) => WD[d]).join(', ')})` : ''}`,
            remove: () => change('Bỏ ngày không chi', (s) => ({ ...s, noSpendDays: 0 })),
          },
        ]
      : []),
    ...(scen.savingsGoal ? [{ key: 'g', text: `Để dành ${formatVND(scen.savingsGoal)}`, remove: () => change('Bỏ khoản để dành', (s) => ({ ...s, savingsGoal: 0 })) }] : []),
    ...Object.entries(scen.limitDelta)
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => {
        const text = `Hạn mức ${label(k)} ${v > 0 ? '+' : '−'}${formatVND(Math.abs(v))}`;
        return { key: `l-${k}`, text, remove: () => change(`Bỏ "${text}"`, (s) => ({ ...s, limitDelta: { ...s.limitDelta, [k]: 0 } })) };
      }),
  ];
  const planned = [...scen.planned].sort((a, b) => a.date.localeCompare(b.date));
  const limitChanged = Object.values(scen.limitDelta).some((v) => v !== 0);

  const catView = view !== 'total' ? flexCats.find((c) => c.key === view) : undefined;
  const series = catView
    ? (res.catDays[catView.key] ?? []).map((d) => ({ date: d.date, actual: d.actual, mid: d.cumExpected, low: d.cumLow, high: d.cumHigh }))
    : res.days.map((d) => ({ date: d.date, actual: d.actual !== null, mid: d.cumExpected, low: d.cumLow, high: d.cumHigh }));
  const bench = catView ? (res.catBenchmark[catView.key] ?? []) : res.benchmark;
  // Đường "trước khi thay đổi": dự báo theo nhịp hiện tại, vẽ mờ để thấy kịch bản kéo đường lên hay xuống bao nhiêu
  const ghost =
    isEmpty(scen) || !baseView
      ? null
      : catView
        ? (baseView.catDays[catView.key] ?? []).map((d) => d.cumExpected)
        : baseView.days.map((d) => d.cumExpected);
  const budgetLine = catView ? (res.categories.find((c) => c.key === catView.key)?.limit ?? null) : res.flexibleBudget;
  const save = res.savingsAmount;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Mô phỏng"
        large
        aside={
          <button
            onClick={() => setLive((v) => !v)}
            aria-pressed={live}
            className={`mb-1 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-colors ${live ? 'bg-primary text-white' : 'bg-white text-heading shadow-panel hover:text-primary'}`}
          >
            <span className={`h-2 w-2 rounded-full ${live ? `bg-white ${liveBusy ? 'animate-pulse' : ''}` : 'bg-body/40'}`} aria-hidden />
            Tự cập nhật
          </button>
        }
      />

      {/* Phần cố định: kết quả chính, biểu đồ thu gọn, kịch bản đang áp dụng. */}
      <div className="shrink-0 space-y-2 px-4 pb-2 pt-1">

        <section className="rounded-panel bg-white px-3.5 py-3 shadow-panel" aria-live="polite" aria-label="Kết quả mô phỏng">
          <button onClick={() => setChartOpen((v) => !v)} aria-expanded={chartOpen} className="flex w-full items-center gap-3 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-semibold text-body">
                {save === null ? 'Dự kiến chi tới cuối tháng' : 'Nếu giữ nhịp chi hiện tại'}
              </span>
              <span className={`num block whitespace-nowrap text-[21px] font-extrabold leading-tight tracking-[-0.02em] ${save === null ? 'text-heading' : save >= 0 ? 'text-successink' : 'text-cautionink'}`}>
                {save === null ? words(res.projected) : save >= 0 ? `Dư ${words(save)}` : `Vượt ${words(-save)}`}
              </span>
              <span className="num block text-[12.5px] text-body">
                Cuối tháng chi {words(res.projected)}
                {res.flexibleBudget !== null && `, ngân sách ${words(res.flexibleBudget)}${model && fixedBudgetOf(model) > 0 ? ' (không tính hóa đơn cố định)' : ''}`}
              </span>
            </span>
            <Spark series={series} budget={budgetLine} />
            <Icon name="chevron-down" size={16} className={`shrink-0 text-body transition-transform ${chartOpen ? 'rotate-180' : ''}`} />
          </button>
          {chartOpen && (
            <div className="mt-2 border-t border-line pt-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold text-body">
                  {ddmm(model.period.start)} – {ddmm(model.period.end)} · {futureDays > 0 ? `dự báo từ ${ddmm(model.future[0]!.date)}` : 'đã hết tháng'}
                </p>
                <label className="relative">
                  <span className="sr-only">Xem biểu đồ theo</span>
                  <select
                    value={view}
                    onChange={(e) => setView(e.target.value)}
                    className="min-h-[32px] appearance-none rounded-full border-0 bg-well py-1 pl-3 pr-7 text-[12.5px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="total">Tổng chi tiêu</option>
                    {flexCats.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevron-down" size={13} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-body" />
                </label>
              </div>
              <ForecastChart series={series} bench={bench} budget={budgetLine} today={model.period.today} ghost={ghost} />
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-body">
                <Legend swatch="h-0.5 w-4 rounded bg-heading/50" text="Đã chi" />
                <Legend swatch="h-0.5 w-4 rounded bg-primary" text={ghost ? 'Dự báo khi tính thử' : 'Dự báo'} />
                {ghost && <Legend swatch="h-0.5 w-4 rounded bg-body/30" text="Trước khi thay đổi" />}
                <Legend swatch="w-4 border-t border-dashed border-body" text="Mức chi thường lệ" />
                {budgetLine !== null && <Legend swatch="w-4 border-t-2 border-dashed border-danger" text={model.budgetSource === 'projected' ? 'Ngân sách ước' : 'Ngân sách'} />}
              </p>
            </div>
          )}
        </section>

        {(applied.length > 0 || planned.length > 0) && (
          <div>
            <ul className="scroll-fade-x no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5" aria-label="Kịch bản đang áp dụng">
              {applied.map((a) => (
                <li key={a.key} className="num inline-flex shrink-0 items-center gap-0.5 rounded-full bg-blush py-0.5 pl-2.5 pr-0.5 text-[12.5px] font-semibold text-primary">
                  {a.text}
                  <button onClick={a.remove} aria-label={`Bỏ ${a.text}`} className="grid h-7 w-7 place-items-center rounded-full hover:bg-white">
                    <Icon name="x" size={12} />
                  </button>
                </li>
              ))}
              {planned.map((p) => (
                <li key={p.id} className="num inline-flex shrink-0 items-center gap-0.5 rounded-full bg-goldsoft py-0.5 pl-2.5 pr-0.5 text-[12.5px] font-semibold text-goldink">
                  <button onClick={() => setEditPlanned((v) => (v === p.id ? null : p.id))} aria-expanded={editPlanned === p.id} className="min-h-[28px]">
                    {p.label ?? label(p.category)} {formatVND(p.amount)} · {ddmm(p.date)}
                  </button>
                  <button
                    onClick={() => change(`Bỏ khoản ${formatVND(p.amount)} ngày ${ddmm(p.date)}`, (s) => ({ ...s, planned: s.planned.filter((x) => x.id !== p.id) }))}
                    aria-label={`Bỏ khoản ${formatVND(p.amount)}`}
                    className="grid h-7 w-7 place-items-center rounded-full hover:bg-white"
                  >
                    <Icon name="x" size={12} />
                  </button>
                </li>
              ))}
              <li className="shrink-0">
                <button onClick={() => change('Bỏ phần tính thử', () => EMPTY)} className="min-h-[32px] rounded-full px-2.5 text-[12.5px] font-semibold text-body hover:text-primary">
                  Đặt lại
                </button>
              </li>
            </ul>
            {editPlanned !== null &&
              (() => {
                const p = scen.planned.find((x) => x.id === editPlanned);
                if (!p) return null;
                return (
                  <label className="mt-1.5 flex items-center gap-2 rounded-well bg-well px-3 py-1.5 text-[12.5px] text-body">
                    Đổi ngày chi {formatVND(p.amount)}
                    <input
                      type="date"
                      value={p.date}
                      min={model.future[0]?.date}
                      max={model.period.end}
                      onChange={(e) => {
                        const d = e.target.value;
                        if (d >= (model.future[0]?.date ?? '') && d <= model.period.end) upd((s) => ({ ...s, planned: s.planned.map((x) => (x.id === p.id ? { ...x, date: d } : x)) }));
                      }}
                      className="num min-h-[32px] rounded-full border-0 bg-white px-2.5 text-[13px] font-semibold text-heading focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </label>
                );
              })()}
          </div>
        )}
      </div>

      {/* Hội thoại */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 pb-2" aria-live="polite">
        <ul className="space-y-2.5 pt-1">
          {msgs.map((m) =>
            m.role === 'user' ? (
              <li key={m.id} className="flex justify-end">
                <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-[14px] leading-snug text-white">{m.text}</p>
              </li>
            ) : m.role === 'event' ? (
              <li key={m.id} className="flex justify-center">
                <p className="num inline-flex max-w-[92%] items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12.5px] text-heading shadow-panel">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                  <span className="min-w-0">
                    {m.text}
                    {m.delta !== null && m.delta !== 0 && <span className="text-body"> Dự kiến cuối tháng {m.delta > 0 ? '+' : '−'}{formatVND(Math.abs(m.delta))}.</span>}
                  </span>
                </p>
              </li>
            ) : (
              <li key={m.id} className="flex items-end gap-2">
                <Vi mood="calm" size={28} labelled={false} />
                <div className="min-w-0 max-w-[88%] rounded-2xl rounded-bl-md bg-white px-3 py-2.5 shadow-panel">
                  {m.compare && <Compare {...m.compare} />}
                  {m.pending ? (
                    <p className="shimmer-text mt-1 text-[13.5px] font-semibold">Ví đang tính…</p>
                  ) : (
                    m.text && <p className={`num text-[14px] leading-snug text-heading ${m.compare ? 'mt-1.5' : ''}`}>{m.text}</p>
                  )}
                  {m.chips && m.chips.length > 0 && (
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {m.chips.map((c) => (
                        <span key={c} className="num rounded-full bg-mintsoft px-2 py-0.5 text-[12px] font-semibold text-mintink">
                          {c}
                        </span>
                      ))}
                    </span>
                  )}
                  {m.allowance && (
                    <div className="mt-2">
                      <div className="grid grid-cols-3 gap-1.5">
                        <Chip label={m.allowance.firstLabel} value={m.allowance.first} strong />
                        <Chip label="TB ngày thường" value={m.allowance.weekday} />
                        <Chip label="TB cuối tuần" value={m.allowance.weekend} />
                      </div>
                      <DailyBars days={m.allowance.days} />
                    </div>
                  )}
                  {m.options && m.options.length > 0 && (
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      {m.options.map((o) => (
                        <button
                          key={o.label}
                          onClick={() => void askVi(o.text)}
                          disabled={asking}
                          className="press min-h-[36px] rounded-full border border-primary/30 bg-white px-3 text-[13px] font-semibold text-primary hover:bg-primary/5 disabled:opacity-50"
                        >
                          {o.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {m.applyLimits && limitChanged && (
                    <button onClick={() => void applyLimits()} disabled={applying} className="press mt-2 min-h-[40px] w-full rounded-well bg-primary text-[13.5px] font-semibold text-white hover:bg-accent disabled:opacity-50">
                      {applying ? 'Đang lưu…' : 'Lưu ngân sách này cho tháng'}
                    </button>
                  )}
                </div>
              </li>
            ),
          )}
          {asking && (
            <li className="flex items-end gap-2">
              <Vi mood="calm" size={28} labelled={false} />
              <span className="shimmer-text rounded-2xl bg-white px-3 py-2 text-[13.5px] font-semibold shadow-panel">Ví đang đọc…</span>
            </li>
          )}
        </ul>
        {/* Chưa thử gì: gợi ý nằm ngay dưới câu mở đầu, lưới 2 cột, thay vì một hàng sát đáy chỉ thấy 2 nút (QC UX 02/12, U8) */}
        {fresh && (
          <div className="mt-3 grid grid-cols-2 gap-2 pl-9" role="group" aria-label="Gợi ý nhanh">
            {quick.map((q) => (
              <button
                key={q.label}
                onClick={q.run}
                disabled={asking}
                className="press min-h-[48px] rounded-well border border-line bg-white px-3 py-2 text-left text-[13.5px] font-semibold leading-snug text-heading shadow-panel hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                {q.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Gợi ý nhanh + ô nhắn */}
      <div className="shrink-0 border-t border-line bg-canvas px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        {!fresh && <div className="scroll-fade-x no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-2" role="group" aria-label="Gợi ý nhanh">
          {quick.map((q) => (
            <button
              key={q.label}
              onClick={q.run}
              disabled={asking}
              className="min-h-[44px] shrink-0 rounded-full border border-line bg-white px-3 text-[13px] font-semibold text-heading hover:border-primary/40 hover:text-primary disabled:opacity-50"
            >
              {q.label}
            </button>
          ))}
        </div>}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void askVi(ask);
          }}
        >
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value.slice(0, 300))}
            placeholder={changed ? 'Thử thêm: "cuối tuần chi ít lại"' : 'VD: bớt ăn uống 20%'}
            aria-label="Nhắn cho Ví điều bạn muốn thử"
            enterKeyHint="send"
            autoComplete="off"
            autoCapitalize="sentences"
            className="min-h-[44px] min-w-0 flex-1 rounded-full border-0 bg-white px-4 text-[14.5px] text-heading shadow-panel placeholder:text-body/70 focus:outline-none focus:ring-2 focus:ring-primary/30"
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
          <button type="submit" disabled={!ask.trim() || asking} aria-label="Gửi" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-white hover:bg-accent disabled:opacity-40">
            <Icon name="send" size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}

/** Câu dự phòng khi chưa có lời nhận xét. */
function summaryLine(b: Snap, a: Snap): string {
  const d = a.projected - b.projected;
  const head = d === 0 ? `Cuối tháng bạn vẫn chi ${formatVND(a.projected)}.` : `Cuối tháng bạn sẽ chi ${formatVND(a.projected)}, ${d < 0 ? 'ít hơn' : 'nhiều hơn'} lúc nãy ${formatVND(Math.abs(d))}.`;
  return a.savings === null ? head : `${head} ${a.savings >= 0 ? `Bạn còn dư ${formatVND(a.savings)}.` : `Bạn cần bớt ${formatVND(-a.savings)} nữa để không tiêu quá ngân sách.`}`;
}

/** Thẻ trước → sau trong tin nhắn của Ví. */
function Compare({ before, after, raised = [], daysLeft = 0 }: { before: Snap; after: Snap; raised?: string[]; daysLeft?: number }) {
  // Nói bằng lời, không gạch số cũ (Linh 02/12: phải dễ hiểu như nói với một bạn 15 tuổi)
  const d = after.projected - before.projected;
  const lines: string[] = [];
  lines.push(
    d === 0
      ? `Cuối tháng bạn vẫn chi ${formatVND(after.projected)}, không đổi.`
      : `Cuối tháng bạn sẽ chi ${formatVND(after.projected)}, ${d < 0 ? 'ít hơn' : 'nhiều hơn'} lúc nãy ${formatVND(Math.abs(d))}.`,
  );
  if (after.savings !== null) lines.push(after.savings >= 0 ? `Như vậy bạn còn dư ${formatVND(after.savings)}.` : `Như vậy bạn vẫn tiêu quá ngân sách ${formatVND(-after.savings)}.`);
  const plan = cutPlan(after, raised, daysLeft);
  return (
    <div className="rounded-well bg-well px-3 py-2.5 text-[14px] leading-snug text-heading">
      {lines.map((l) => (
        <p key={l} className="num">
          {l}
        </p>
      ))}
      {plan && <p className="num mt-1.5 font-semibold text-primary">{plan}</p>}
    </div>
  );
}

/**
 * Có mục bị vượt thì gợi ý bớt ở các mục còn dư (vai trò trợ lý chi tiêu). Dùng chung compensationPlan với lời giải thích
 * của trợ lý để hai nơi cùng số.
 */
function cutPlan(after: Snap, raised: string[], daysLeft: number): string | null {
  if (!after.cats) return null;
  void raised;
  const p = compensationPlan(after.cats);
  const overText = p.over.map((o) => `${o.label.toLocaleLowerCase('vi')} vượt ${formatVND(o.amount)}`).join(', ');
  const lower = (t: string) => t.toLocaleLowerCase('vi');
  // Cả tháng vượt: phải chi ít hơn đúng phần vượt đó; ngân sách chưa dùng của mục khác không làm giảm chi tiêu (QC vòng 7, G3, G11)
  const t = totalCutPlan(after.cats, after.savings);
  if (t) {
    const perDay = daysLeft > 0 ? `, tức ${formatVND(Math.ceil(t.need / daysLeft / 1000) * 1000)} mỗi ngày` : '';
    return `${overText ? `Mục ${overText}. ` : ''}Để cả tháng không vượt, cần chi ít hơn ${formatVND(t.need)}${perDay}${t.top ? `, chủ yếu ở ${lower(t.top)}` : ''}.`;
  }
  if (p.over.length === 0 || p.cuts.length === 0 || p.shortfall > 0) return p.over.length > 0 ? `Mục ${overText}.` : null;
  const list = p.cuts.map((c) => `${lower(c.label)} ${formatVND(c.amount)}`).join(', ');
  return `Mục ${overText}. Cả tháng vẫn trong ngân sách; để từng mục không vượt, có thể chuyển ngân sách chưa dùng: ${list}.`;
}

/** Biểu đồ nhỏ trong thẻ kết quả thu gọn: đường cộng dồn (đã chi xám, dự báo tím) và vạch ngân sách. */
function Spark({ series, budget }: { series: Pt[]; budget: number | null }) {
  const W = 84;
  const H = 30;
  if (series.length < 2) return null;
  const max = Math.max(budget ?? 0, ...series.map((d) => d.mid)) * 1.05 || 1;
  const x = (i: number) => (i / (series.length - 1)) * W;
  const y = (v: number) => H - (v / max) * H;
  const last = series.reduce((acc, d, i) => (d.actual ? i : acc), -1);
  const path = (pts: Pt[], off: number) => pts.map((d, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(d.mid).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0" aria-hidden>
      {budget !== null && <line x1={0} x2={W} y1={y(budget)} y2={y(budget)} className="stroke-danger" strokeWidth={1} strokeDasharray="3 2" />}
      {last >= 0 && <path d={path(series.slice(0, last + 1), 0)} fill="none" className="stroke-heading/50" strokeWidth={1.6} />}
      <path d={path(series.slice(Math.max(0, last)), Math.max(0, last))} fill="none" className="stroke-primary" strokeWidth={1.8} />
    </svg>
  );
}

function Legend({ swatch, text }: { swatch: string; text: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={swatch} /> {text}
    </span>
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
 * Biểu đồ cộng dồn một đường liền (Linh 02/12): những ngày đã qua theo giờ Việt Nam là số đã chi thật, nét xám liền;
 * từ hôm nay là dự báo Monte Carlo (400 lần chạy, `runSim`), nét hồng liền với dải 10–90%, nối thẳng từ điểm hôm nay của
 * nét xám. Mức chi thường lệ (nét chấm) chỉ vẽ từ hôm nay trở đi, xuất phát từ số đã chi tới hôm nay ("cứ chi như mọi
 * khi thì cuối tháng ra sao"); phần quá khứ đã có nét xám nên không vẽ chồng. Ngân sách là vạch đỏ. Trục ngày theo lịch thật.
 */
function ForecastChart({
  series,
  bench,
  budget,
  today,
  ghost = null,
}: {
  series: Pt[];
  bench: { date: string; cum: number }[];
  budget: number | null;
  today: string;
  /** Dự báo cộng dồn trước khi áp kịch bản (cùng số ngày với series), null khi chưa thử gì. */
  ghost?: number[] | null;
}) {
  const W = 320;
  const H = 168;
  const P = { l: 4, r: 40, t: 10, b: 30 };
  if (series.length === 0) return null;
  const lastA = series.reduce((acc, d, i) => (d.actual ? i : acc), -1);
  const benchTop = lastA >= 0 && bench.length ? series[lastA]!.mid + (bench.at(-1)!.cum - (bench[lastA]?.cum ?? 0)) : (bench.at(-1)?.cum ?? 0);
  const max = Math.max(budget ?? 0, ...series.map((d) => d.high), benchTop, ...(ghost ?? [])) * 1.06 || 1;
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
  // Mức chi thường lệ từ hôm nay: dời gốc về số đã chi tới hôm nay để nối liền với nét xám
  const b0 = lastActual >= 0 ? (bench[lastActual]?.cum ?? 0) : 0;
  const s0 = lastActual >= 0 ? series[lastActual]!.mid : 0;
  const benchPts = bench
    .map((b, i) => ({ b, i }))
    .filter(({ i }) => i >= Math.max(0, lastActual))
    .map(({ b, i }) => [x(i), y(s0 + (b.cum - b0))] as [number, number]);
  const last = series.at(-1)!;
  const ti = series.findIndex((d) => d.date === today);
  // Mốc ngày trên trục: đầu kỳ, mỗi tuần (Thứ hai), hôm nay, cuối kỳ.
  const ticks = series
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => i === 0 || i === n - 1 || i === ti || (new Date(`${d.date}T00:00:00Z`).getUTCDay() === 1 && i > 4 && i < n - 5))
    .filter(({ i }) => ti < 0 || Math.abs(i - ti) > 3 || i === ti || i === 0 || i === n - 1)
    .filter(({ i }) => !(ti >= 0 && i !== ti && Math.abs(i - ti) <= 3));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`Biểu đồ chi cộng dồn: dự kiến cuối tháng ${formatVND(last.mid)}${budget ? `, ngân sách ${formatVND(budget)}` : ''}`}>
      {band && <path className="sim-morph" d={band} fill="#A50064" fillOpacity={0.1} />}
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
      {ghost && ghost.length === n && fut.length > 0 && (
        <path
          d={line([start, ...fut.map((_, k) => [x(lastActual + 1 + k), y(ghost[lastActual + 1 + k]!)] as [number, number])])}
          fill="none"
          stroke="#5A4752"
          strokeOpacity={0.35}
          strokeWidth={2}
          strokeLinecap="round"
        />
      )}
      {futPts.length > 1 && <path className="sim-morph" d={line(futPts)} fill="none" stroke="#A50064" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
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
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-body">
        <Legend swatch="h-2.5 w-2.5 rounded-sm bg-primary/80" text="Nên chi ngày thường" />
        <Legend swatch="h-2.5 w-2.5 rounded-sm bg-gold" text="Nên chi cuối tuần" />
        <Legend swatch="h-0.5 w-3 rounded bg-heading/70" text="Mức thường chi khi tính thử" />
      </p>
    </div>
  );
}
