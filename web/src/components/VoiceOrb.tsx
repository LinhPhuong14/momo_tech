import type { CSSProperties } from 'react';
import { useVoiceLevel } from '../voice/useVoiceLevel';
import type { VoiceState } from './ViAvatar';
import './voice.css';

/**
 * Vòng sáng của voice agent: quầng màu MoMo xoay quanh Ví, phồng theo âm lượng micro khi nghe và theo nhịp nói khi Ví
 * đọc câu trả lời. Chỉ trang trí (aria-hidden); trạng thái đã có chữ mô tả bên cạnh.
 */
export function VoiceOrb({ state, size, className = '' }: { state: VoiceState; size: number; className?: string }) {
  const ref = useVoiceLevel<HTMLSpanElement>(state);
  return (
    <span
      ref={ref}
      aria-hidden
      data-state={state}
      className={`voice-orb pointer-events-none absolute left-1/2 top-1/2 ${className}`}
      style={{ width: size, height: size, '--lvl': 0.1, '--spin': '0deg' } as CSSProperties}
    >
      <span className="orb-glow" />
      <span className="orb-ring" />
      <span className="orb-ring orb-ring-2" />
    </span>
  );
}
