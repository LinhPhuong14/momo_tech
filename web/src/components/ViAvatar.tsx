import type { CSSProperties } from 'react';
import type { Mood } from '@app/shared';
import { useVoiceLevel } from '../voice/useVoiceLevel';
import { Icon } from './Icon';
import { Vi } from './Vi';
import { VoiceOrb } from './VoiceOrb';
import './voice.css';

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

const STATE_TEXT: Record<VoiceState, string> = {
  idle: 'Chạm mic rồi hỏi Ví',
  listening: 'Ví đang nghe…',
  thinking: 'Ví đang xem sổ…',
  speaking: 'Ví đang trả lời',
};

/**
 * Chế độ avatar của trợ lý: Ví cỡ lớn ở giữa, cử động theo trạng thái (nghe / nghĩ / nói), câu đang nghe hoặc câu trả lời
 * gần nhất làm phụ đề, và một nút mic lớn. Hội thoại vẫn đi qua cùng phiên chat; mọi số liệu vẫn do API tính.
 */
export function ViAvatar({
  mood,
  state,
  caption,
  heard,
  canListen,
  onMic,
  onStop,
  status = null,
}: {
  mood: Mood;
  state: VoiceState;
  /** Câu trả lời gần nhất của Ví. */
  caption: string;
  /** Chữ đang nghe được (tạm thời). */
  heard: string;
  canListen: boolean;
  onMic: () => void;
  onStop: () => void;
  /** Bước đang chạy khi trợ lý tra số liệu (caption stream). */
  status?: string | null;
}) {
  const level = useVoiceLevel<HTMLDivElement>(state);
  return (
    <div className="flex flex-1 flex-col items-center justify-between overflow-y-auto px-5 py-6 text-center">
      <div className="flex w-full flex-1 flex-col items-center justify-center">
        {/* --lvl/--spin ghi trên khung này: vòng sáng và nhân vật bên trong cùng đọc một mức âm lượng (nhép miệng). */}
        <div ref={level} className="relative grid h-56 w-56 place-items-center" style={{ '--lvl': 0.1, '--spin': '0deg' } as CSSProperties}>
          <VoiceOrb state={state} size={300} inherit />
          <span className="vi-halo relative">
            <Vi mood={mood} size={188} labelled={false} activity={state === 'idle' ? null : state} />
          </span>
        </div>
        <p className="mt-4 text-[13px] font-semibold text-body" aria-live="polite">
          {state === 'thinking' && status ? status : STATE_TEXT[state]}
        </p>
        <p className="num mt-3 min-h-[3.5rem] max-w-[320px] text-[17px] font-bold leading-snug text-heading" aria-live="polite">
          {state === 'listening' ? heard || '…' : caption}
        </p>
      </div>
      <div className="mt-4 flex flex-col items-center gap-2">
        {canListen ? (
          <button
            onClick={state === 'listening' || state === 'speaking' ? onStop : onMic}
            disabled={state === 'thinking'}
            aria-label={state === 'listening' ? 'Dừng nghe' : state === 'speaking' ? 'Dừng đọc' : 'Bắt đầu nói'}
            className={`press grid h-20 w-20 place-items-center rounded-full text-white shadow-cta transition-colors disabled:opacity-50 ${
              state === 'listening' ? 'mic-live bg-danger' : 'bg-primary hover:bg-accent'
            }`}
          >
            <Icon name={state === 'speaking' ? 'volume-off' : 'mic'} size={34} duo={false} />
          </button>
        ) : (
          <p className="max-w-[300px] rounded-well bg-well px-3 py-2 text-[13px] text-body">
            Trình duyệt này chưa hỗ trợ nhận dạng giọng nói. Dùng Chrome hoặc Edge, hoặc gõ câu hỏi ở chế độ chat.
          </p>
        )}
        <p className="max-w-[300px] text-[11.5px] leading-snug text-body">
          Giọng nói được trình duyệt chuyển thành chữ, có thể qua máy chủ nhận dạng của trình duyệt. Không đọc số tài khoản hay mật khẩu.
        </p>
      </div>
    </div>
  );
}
