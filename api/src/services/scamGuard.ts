import { z } from 'zod';
import type { ScamPurpose, ScamScenario, TransferCheckResponse, TransferRisk, TransferRiskReason } from '@app/shared';
import type { BudgetRow, TransactionRow } from '../data/types';
import { normalizeVN } from '../lib/text';
import type { LlmGateway } from '../llm/gateway';
import { stripMerchant } from './categorize';

/**
 * Lá chắn lừa đảo theo thói quen của chính người dùng. Ứng dụng MoMo đã soi người nhận (danh sách tài khoản bị báo cáo).
 * Lớp này soi người gửi: khoản chuyển này có giống cách bạn vẫn chuyển không.
 * 1) riskOf: code chấm điểm lệch thói quen (người nhận mới, lớn bất thường so với lịch sử, so với ngân sách cả kỳ, giờ khuya,
 *    nội dung hay gặp trong vụ lừa). Mọi lý do đều đọc được và có số cụ thể.
 * 2) checkAnswers: khi điểm cao, Ví hỏi 2 đến 3 câu. Câu trả lời được xếp vào một kịch bản lừa phổ biến ở Việt Nam.
 *    Luật từ khoá chạy trước; model chỉ chọn nhãn khi luật không khớp, và chỉ nhận chữ đã bỏ tên người nhận và dãy số.
 *    Lời cảnh báo và việc nên làm là câu soạn sẵn cho từng kịch bản, model không viết.
 * Người nhận quen (đã từng chuyển) thì không hỏi, để tránh cảnh báo thừa làm người dùng quen tay bỏ qua.
 */

const KEY_RE = /^(.*) · (.+) •••• (\d{4})$/;
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
/** Chữ không dấu, chỉ chữ và số, có dấu cách hai đầu để so trọn từ. */
const words = (t: string) => ` ${normalizeVN(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Khoản lớn so với lịch sử: gấp ít nhất từng này lần khoản chuyển lớn nhất trước đó, và từ 2 triệu trở lên. */
export const SIZE_MULTIPLE = 3;
export const SIZE_MIN = 2_000_000;
/** Chưa từng chuyển khoản nào: từ 5 triệu là khoản lớn đầu tiên. */
export const FIRST_BIG = 5_000_000;
/** Bằng ít nhất nửa tổng ngân sách chi cả kỳ. */
export const BUDGET_SHARE = 0.5;
/** Thời gian chờ trước khi được bấm "Vẫn chuyển" khi Ví thấy dấu hiệu lừa. */
export const HOLD_SECONDS = 30;

/** Cụm trong nội dung chuyển hay gặp ở các vụ lừa (so không dấu). */
const NOTE_FLAGS = [
  'xac minh', 'chung minh', 'tam giu', 'phong toa', 'ho so', 'dieu tra', 'cong an', 'toa an', 'vien kiem sat', 'nop phat',
  'dat coc', 'phi ho so', 'kich hoat', 'nhiem vu', 'hoa hong', 'dau tu', 'loi nhuan', 'cap cuu', 'mo khoa', 'hoan tien', 'rut tien',
];

export interface RiskInput {
  amount: number;
  counterpartyKey: string;
  /** 'HH:MM' giờ VN. */
  time: string;
  note: string;
  /** Giao dịch 180 ngày gần nhất của chính người dùng. */
  history: TransactionRow[];
  /** Ngân sách kỳ này. */
  budgets: BudgetRow[];
}

export function riskOf(i: RiskInput): TransferRisk {
  const transfers = i.history.filter((t) => !t.isIncome && t.merchant && KEY_RE.test(t.merchant));
  const known = transfers.some((t) => t.merchant === i.counterpartyKey);
  if (known) return { level: 'none', score: 0, reasons: [] };

  const reasons: TransferRiskReason[] = [{ kind: 'new_recipient', weight: 1, text: 'Lần đầu bạn chuyển cho tài khoản này.' }];
  const largest = transfers.reduce((m, t) => Math.max(m, t.amount), 0);
  let big = false;
  if (largest > 0 && i.amount >= largest * SIZE_MULTIPLE && i.amount >= SIZE_MIN) {
    big = true;
    const times = Math.floor(i.amount / largest);
    reasons.push({ kind: 'size', weight: 2, text: `Gấp ${times} lần khoản chuyển lớn nhất của bạn trong 6 tháng qua (${vnd(largest)}).` });
  } else if (largest === 0 && i.amount >= FIRST_BIG) {
    big = true;
    reasons.push({ kind: 'size', weight: 1.5, text: `Khoản chuyển đầu tiên của bạn mà đã lớn tới ${vnd(i.amount)}.` });
  }
  const total = i.budgets.reduce((s, b) => s + (b.limit ?? 0), 0);
  if (total > 0 && i.amount >= total * BUDGET_SHARE) {
    big = true;
    const pct = Math.round((i.amount / total) * 100);
    const text = pct >= 100 ? `Lớn hơn cả tổng ngân sách chi cả tháng này của bạn (${vnd(total)}).` : `Bằng ${pct}% tổng ngân sách chi cả tháng này của bạn (${vnd(total)}).`;
    reasons.push({ kind: 'budget_share', weight: 2, text });
  }
  const hour = Number(i.time.slice(0, 2));
  const late = hour >= 22 || hour < 6;
  if (late) reasons.push({ kind: 'late', weight: 1, text: `Chuyển lúc ${i.time}, giữa đêm. Kẻ gian hay thúc ép vào giờ người khác khó hỏi ai.` });
  const n = words(i.note);
  const flag = NOTE_FLAGS.find((f) => n.includes(` ${f} `));
  if (flag) reasons.push({ kind: 'note', weight: 1.5, text: `Nội dung có cụm "${flag}", hay gặp trong các vụ lừa chuyển tiền.` });

  const score = reasons.reduce((s, r) => s + r.weight, 0);
  const ask = big || (flag !== undefined && i.amount >= 1_000_000);
  if (!ask) return { level: 'none', score, reasons: [] };
  const level = (late || flag) && score >= 4 ? 'hold' : 'ask';
  return { level, score, reasons };
}

// ───────── Hỏi chuyện: xếp câu trả lời vào kịch bản lừa ─────────

export const PURPOSES: Record<ScamPurpose, string> = {
  family: 'Người thân, bạn bè nhờ',
  shopping: 'Mua hàng, đặt cọc',
  invest: 'Đầu tư, kiếm thêm',
  job: 'Việc làm, làm nhiệm vụ',
  authority: 'Cơ quan nhà nước yêu cầu',
  account: 'Hoàn tiền, mở khoá tài khoản',
  other: 'Việc khác',
};

/** Từ khoá theo kịch bản (so không dấu), xét theo thứ tự này: kịch bản nguy hiểm và cụ thể hơn đứng trước. */
const SCENARIO_WORDS: [ScamScenario, string[]][] = [
  ['police', ['cong an', 'canh sat', 'vien kiem sat', 'toa an', 'dieu tra', 'rua tien', 'trong sach', 'lenh bat', 'vu an', 'ma tuy']],
  ['account', ['hoan tien', 'khoa tai khoan', 'mo khoa', 'nang cap', 'cat dien', 'cat song', 'no tien dien', 'dinh danh', 'vneid', 'xac thuc tai khoan', 'sim']],
  ['investment', ['dau tu', 'loi nhuan', 'sinh loi', 'lai cao', 'tien ao', 'coin', 'crypto', 'forex', 'nhan doi', 'san giao dich', 'chung khoan']],
  ['job', ['viec lam', 'viec nhe', 'nhiem vu', 'chot don', 'hoa hong', 'cong tac vien', 'ctv', 'tuyen dung', 'phi ho so', 'lam them']],
  ['family', ['cap cuu', 'tai nan', 'benh vien', 'nhap vien', 'muon gap', 'can gap', 'mat dien thoai', 'so moi']],
  ['shopping', ['dat coc', 'coc truoc', 'giao hang', 'ship', 'mua hang', 'shop', 'dat hang']],
];
const BY_PURPOSE: Partial<Record<ScamPurpose, ScamScenario>> = {
  authority: 'police',
  account: 'account',
  invest: 'investment',
  job: 'job',
};

export function scenarioFromText(text: string): ScamScenario | null {
  const n = words(text);
  for (const [s, list] of SCENARIO_WORDS) if (list.some((w) => n.includes(` ${w} `))) return s;
  return null;
}

const COPY: Record<ScamScenario, { title: string; why: string; action: string }> = {
  police: {
    title: 'Giống chiêu giả danh công an',
    why: 'Công an, viện kiểm sát, toà án không làm việc qua điện thoại hay mạng xã hội, và không bao giờ bắt chuyển tiền để xác minh hay "chứng minh trong sạch".',
    action: 'Cúp máy. Nếu vẫn lo, tự đến trụ sở công an phường gần nhất để hỏi.',
  },
  account: {
    title: 'Giống chiêu hoàn tiền, mở khoá tài khoản',
    why: 'Ngân hàng, ví điện tử, công ty điện nước không bắt bạn chuyển tiền để được hoàn tiền, mở khoá hay giữ dịch vụ.',
    action: 'Dừng lại. Tự gọi tổng đài in trên thẻ hoặc trong ứng dụng chính thức, không gọi số trong tin nhắn.',
  },
  investment: {
    title: 'Giống chiêu đầu tư lời cao',
    why: 'Nơi hứa lãi cao, chắc chắn, nhân tiền nhanh gần như luôn là lừa. Họ hay cho rút một ít lúc đầu để bạn tin rồi nạp thêm.',
    action: 'Đừng nạp thêm, kể cả khi được bảo nạp để "rút tiền về". Hỏi người thân trước khi quyết.',
  },
  job: {
    title: 'Giống chiêu việc nhẹ lương cao',
    why: 'Việc làm thật không bắt bạn nộp phí, đặt cọc hay ứng tiền làm nhiệm vụ để nhận hoa hồng.',
    action: 'Không chuyển. Nếu đã chuyển trước đó, đừng chuyển thêm để lấy lại tiền cũ.',
  },
  family: {
    title: 'Gọi lại cho người thân trước đã',
    why: 'Kẻ gian hay chiếm tài khoản mạng xã hội hoặc giả giọng người thân để mượn tiền gấp vào một tài khoản lạ.',
    action: 'Gọi đúng số bạn đã lưu của người đó (không gọi số trong tin nhắn) rồi mới chuyển.',
  },
  shopping: {
    title: 'Cẩn thận khi đặt cọc cho người bán lạ',
    why: 'Người bán lạ đòi cọc trước vào tài khoản cá nhân rồi chặn liên lạc là chiêu rất hay gặp.',
    action: 'Chọn trả tiền khi nhận hàng, hoặc thanh toán qua sàn có bảo vệ người mua.',
  },
};
const GUIDED = {
  title: 'Có người đang hướng dẫn bạn chuyển tiền',
  why: 'Người bị lừa thường được chỉ từng bước qua điện thoại và dặn không kể với ai. Đây là dấu hiệu chung của hầu hết các chiêu lừa.',
  action: 'Cúp máy, đợi một lúc và hỏi người thân trước khi chuyển.',
};

export interface CheckAnswers {
  purpose: ScamPurpose;
  guided: boolean;
  secret: boolean;
  text?: string;
}

const LLM_TIMEOUT_MS = 1500;
const SCENARIOS = Object.keys(COPY) as ScamScenario[];

/** Model chỉ chọn một nhãn kịch bản (hoặc null) cho câu người dùng tự kể; không viết lời cảnh báo. */
async function llmScenario(llm: LlmGateway, text: string): Promise<ScamScenario | null> {
  if (llm.providerName === 'mock' || text.length < 4) return null;
  try {
    const { data } = await Promise.race([
      llm.completeJson<{ scenario?: string | null }>({
        tag: 'scam_scenario',
        tier: 'fast',
        system:
          'Người dùng kể lý do họ sắp chuyển tiền cho một tài khoản lạ. Xếp vào đúng một kịch bản lừa nếu khớp: police = giả danh công an, toà án; account = hoàn tiền, mở khoá tài khoản, cắt dịch vụ; investment = đầu tư lời cao; job = việc làm, nhiệm vụ, hoa hồng; family = người thân cần tiền gấp; shopping = đặt cọc mua hàng. Không khớp thì null. Trả JSON {"scenario": "<nhãn>"} hoặc {"scenario": null}.',
        messages: [{ role: 'user', content: text }],
        maxTokens: 30,
        temperature: 0,
        mock: () => '{"scenario":null}',
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), LLM_TIMEOUT_MS)),
    ]);
    const parsed = z.object({ scenario: z.string().nullable().optional() }).safeParse(data);
    const s = parsed.success ? parsed.data.scenario : null;
    return s && SCENARIOS.includes(s as ScamScenario) ? (s as ScamScenario) : null;
  } catch {
    return null;
  }
}

export async function checkAnswers(a: CheckAnswers, recipientName: string, llm?: LlmGateway): Promise<TransferCheckResponse> {
  const text = (a.text ?? '').trim();
  let source: TransferCheckResponse['source'] = null;
  let scenario: ScamScenario | null = text ? scenarioFromText(text) : null;
  if (scenario) source = 'rules';
  if (!scenario && BY_PURPOSE[a.purpose]) {
    scenario = BY_PURPOSE[a.purpose]!;
    source = 'rules';
  }
  if (!scenario && text && llm) {
    scenario = await llmScenario(llm, stripMerchant(text, recipientName));
    if (scenario) source = 'model';
  }
  // Người thân nhờ, mua hàng: chỉ coi là đáng ngờ khi có người hướng dẫn, dặn giữ kín, hoặc câu kể khớp kịch bản.
  if (!scenario && (a.purpose === 'family' || a.purpose === 'shopping') && (a.guided || a.secret)) {
    scenario = a.purpose;
    source = 'rules';
  }
  if (!scenario && !a.guided && !a.secret) {
    return {
      verdict: 'ok',
      scenario: null,
      title: 'Chưa thấy dấu hiệu lừa',
      why: 'Cảm ơn bạn đã trả lời. Khoản này vẫn lớn và tới tài khoản mới, nên kiểm tra lại tên người nhận một lần nữa nhé.',
      action: 'Nếu ai đó gọi lại thúc bạn chuyển gấp, dừng lại và hỏi người thân.',
      holdSeconds: 0,
      source,
    };
  }
  const base = scenario ? COPY[scenario] : GUIDED;
  const extra = [a.guided && scenario ? 'Bạn cho biết đang có người hướng dẫn qua điện thoại hoặc tin nhắn.' : '', a.secret ? 'Họ dặn bạn đừng kể với ai: người làm việc đàng hoàng không cần điều đó.' : '']
    .filter(Boolean)
    .join(' ');
  return { verdict: 'stop', scenario, title: base.title, why: extra ? `${base.why} ${extra}` : base.why, action: base.action, holdSeconds: HOLD_SECONDS, source };
}
