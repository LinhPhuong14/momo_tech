import { formatVND, type ReminderTone } from '@app/shared';
import { outputViolation } from '../agent/policy';
import type { LlmGateway } from './gateway';

/**
 * Tin nhắn nhắc bạn trả tiền nhóm, theo giọng (lịch sự / thân thiện / vui). Model KHÔNG thấy tên người, số tài khoản
 * hay số tiền: chỉ viết khung câu có chỗ trống {TEN}, {SO_TIEN}, {NOI_DUNG}, {TAI_KHOAN}; code điền vào sau. Câu trả về
 * phải có đủ chỗ trống bắt buộc và không có chữ số nào (mọi số đi qua chỗ trống), sai → mẫu câu có sẵn.
 */

export const REMIND_TIMEOUT_MS = 2500;

export interface RemindInput {
  tone: ReminderTone;
  /** Tên khoản chia (vd "Trà sữa chiều thứ 6"). */
  title: string;
  /** Món của người đó (nếu có). */
  items: string | null;
  /** Số ngày từ lúc chia, số lần đã nhắc (để đổi giọng). */
  days: number;
  name: string;
  owed: number;
  memo: string;
  account: string;
}

const TEMPLATES: Record<ReminderTone, string> = {
  polite: '{TEN} ơi, mình gửi lại phần {MON}trong "{TIEU_DE}" là {SO_TIEN} nhé. Bạn chuyển giúp mình vào {TAI_KHOAN}, nội dung "{NOI_DUNG}" hoặc quét mã QR mình gửi. Cảm ơn bạn!',
  friendly: '{TEN} ơi, nhắc nhẹ phần {MON}"{TIEU_DE}" của bạn là {SO_TIEN} nha. Chuyển vào {TAI_KHOAN}, ghi "{NOI_DUNG}" là mình nhận được liền. Thanks bạn nhiều!',
  funny: '{TEN} ơi, ví của mình đang nhớ {SO_TIEN} phần {MON}"{TIEU_DE}" lắm rồi đó. Cho nó về nhà qua {TAI_KHOAN}, nội dung "{NOI_DUNG}" nha. Hứa lần sau mời lại!',
};
const TONE_HINT: Record<ReminderTone, string> = {
  polite: 'lịch sự, nhẹ nhàng, như nhắn đồng nghiệp',
  friendly: 'thân thiện, gần gũi, như nhắn bạn thân',
  funny: 'vui vẻ, dí dỏm một chút nhưng không khó chịu, như nhắn hội bạn',
};
const REQUIRED = ['{TEN}', '{SO_TIEN}', '{NOI_DUNG}', '{TAI_KHOAN}'];

function fill(tpl: string, i: RemindInput): string {
  return tpl
    .replaceAll('{TEN}', i.name)
    .replaceAll('{SO_TIEN}', formatVND(i.owed))
    .replaceAll('{NOI_DUNG}', i.memo)
    .replaceAll('{TAI_KHOAN}', i.account)
    .replaceAll('{MON}', i.items ? `${i.items} ` : '')
    .replaceAll('{TIEU_DE}', i.title)
    .replace(/\s+/g, ' ')
    .trim();
}

export function reminderTemplate(i: RemindInput): string {
  return fill(TEMPLATES[i.tone], i);
}

const cache = new Map<string, string>();

export async function writeReminder(llm: LlmGateway, i: RemindInput, timeoutMs = REMIND_TIMEOUT_MS): Promise<{ message: string; source: 'llm' | 'template' }> {
  const fallback = { message: reminderTemplate(i), source: 'template' as const };
  if (llm.providerName === 'mock') return fallback;
  const key = `${i.tone}|${i.title}|${i.items ?? ''}|${i.days > 2 ? 'late' : 'new'}`;
  let tpl = cache.get(key);
  if (!tpl) {
    try {
      const res = await Promise.race([
        llm.complete({
          tag: 'split-remind',
          tier: 'fast',
          system: `Bạn viết MỘT tin nhắn ngắn (tối đa 45 từ) nhắc bạn bè trả phần tiền đã chia, giọng ${TONE_HINT[i.tone]}.
Bắt buộc dùng nguyên văn các chỗ trống: {TEN} (tên người), {SO_TIEN} (số tiền), {TAI_KHOAN} (tài khoản nhận), {NOI_DUNG} (nội dung chuyển khoản, đặt trong ngoặc kép).
Có thể dùng {MON} (món của họ) và {TIEU_DE} (tên khoản). Không viết bất kỳ chữ số nào. Tiếng Việt, không emoji. Chỉ trả về tin nhắn.`,
          messages: [{ role: 'user', content: `Khoản: ${i.title}. ${i.items ? 'Có món riêng.' : ''} ${i.days > 2 ? 'Đã chia vài ngày, đây là lần nhắc lại.' : 'Mới chia.'}` }],
          maxTokens: 160,
          temperature: 0.7,
          mock: () => TEMPLATES[i.tone],
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
      ]);
      const t = res.text.replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim();
      const ok = t.length > 0 && t.length <= 400 && REQUIRED.every((p) => t.includes(p)) && !/\d/.test(t) && outputViolation(t.replace(/\{[A-Z_]+\}/g, ''), []) === null;
      if (!ok) return fallback;
      tpl = t;
      if (cache.size > 200) cache.clear();
      cache.set(key, tpl);
    } catch {
      return fallback;
    }
  }
  return { message: fill(tpl, i), source: 'llm' };
}
