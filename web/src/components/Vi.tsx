import { useId } from 'react';
import { MOOD_LABELS, type Mood } from '@app/shared';

/**
 * Ví: nhân vật trợ lý. Một chiếc ví bóp có khóa bấm hai bi, thân hồng tím.
 * Một SVG, 4 nét mặt; mood lấy từ `moodOf()` (status API trả về sẵn).
 * Màu của nhân vật là màu asset, gom ở đây, phái sinh từ palette MoMo.
 */
const C = {
  top: '#E0218A',
  bottom: '#A50064',
  limb: '#8A0054',
  foot: '#6E0040',
  clasp: '#FFC14D',
  claspDark: '#E59A12',
  card: '#7FDDBF',
  ink: '#24091A',
  cheek: '#FF9BC9',
  cheekHot: '#FF5C8F',
  drop: '#8FD3FF',
  white: '#FFFFFF',
};

interface Props {
  mood: Mood;
  size?: number;
  className?: string;
  /** false khi câu nói bên cạnh đã mô tả trạng thái (tránh đọc trùng). */
  labelled?: boolean;
  /** Chế độ avatar: đang nghe / đang nghĩ / đang nói (cử động trong components/voice.css). */
  activity?: 'listening' | 'thinking' | 'speaking' | null;
}

export function Vi({ mood, size = 96, className = '', labelled = true, activity = null }: Props) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={`vi shrink-0 overflow-visible ${className}`}
      data-mood={mood}
      data-activity={activity ?? undefined}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? `Ví đang ${MOOD_LABELS[mood]}` : undefined}
      aria-hidden={labelled ? undefined : true}
    >
      <defs>
        <linearGradient id={`b${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.top} />
          <stop offset="1" stopColor={C.bottom} />
        </linearGradient>
      </defs>
      <ellipse cx="60" cy="113" rx="30" ry="3.5" fill={C.ink} opacity="0.08" />
      <g className="vi-body">
        {mood === 'celebrate' && <Confetti />}
        <Arms mood={mood} />
        {/* thẻ ló ra khỏi ví */}
        <rect x="64" y="22" width="26" height="18" rx="3" fill={C.card} transform="rotate(14 77 31)" />
        <rect x="68" y="27" width="12" height="3" rx="1.5" fill={C.white} opacity="0.7" transform="rotate(14 77 31)" />
        {/* thân */}
        <path
          d="M24 50C24 41 31 36 41 36H79C89 36 96 41 96 50L100 88C101 99 93 106 82 106H38C27 106 19 99 20 88Z"
          fill={`url(#b${id})`}
        />
        <ellipse cx="42" cy="54" rx="10" ry="4" fill={C.white} opacity="0.2" transform="rotate(-18 42 54)" />
        {/* chân */}
        <ellipse cx="45" cy="106.5" rx="7" ry="3.2" fill={C.foot} />
        <ellipse cx="75" cy="106.5" rx="7" ry="3.2" fill={C.foot} />
        {/* khóa bấm */}
        <path d="M30 45Q60 31 90 45" fill="none" stroke={C.clasp} strokeWidth="4.5" strokeLinecap="round" />
        <circle cx="55" cy="32" r="5.5" fill={C.clasp} stroke={C.claspDark} strokeWidth="1" />
        <circle cx="65" cy="32" r="5.5" fill={C.clasp} stroke={C.claspDark} strokeWidth="1" />
        <circle cx="53.5" cy="30.5" r="1.6" fill={C.white} opacity="0.85" />
        <circle cx="63.5" cy="30.5" r="1.6" fill={C.white} opacity="0.85" />
        <g key={mood} className="vi-face">
          <Face mood={mood} />
        </g>
      </g>
    </svg>
  );
}

function Arms({ mood }: { mood: Mood }) {
  const s = { fill: 'none', stroke: C.limb, strokeWidth: 5, strokeLinecap: 'round' as const };
  switch (mood) {
    case 'celebrate':
      return (
        <g>
          <path d="M25 66Q13 55 15 41" {...s} />
          <path d="M95 66Q107 55 105 41" {...s} />
          <circle cx="15" cy="40" r="4.2" fill={C.limb} />
          <circle cx="105" cy="40" r="4.2" fill={C.limb} />
        </g>
      );
    case 'stressed':
      return (
        <g>
          <path d="M23 70Q17 84 32 83" {...s} />
          <path d="M97 70Q103 84 88 83" {...s} />
        </g>
      );
    case 'worried':
      return (
        <g>
          <path d="M24 78Q30 90 44 92" {...s} />
          <path d="M96 78Q90 90 76 92" {...s} />
        </g>
      );
    default:
      return (
        <g>
          <path d="M23 74Q14 82 18 92" {...s} />
          <path d="M97 74Q106 82 102 92" {...s} />
        </g>
      );
  }
}

function Face({ mood }: { mood: Mood }) {
  const stroke = { fill: 'none', stroke: C.ink, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (mood) {
    case 'calm':
      return (
        <g>
          <ellipse cx="47" cy="68" rx="3.6" ry="4.4" fill={C.ink} />
          <ellipse cx="73" cy="68" rx="3.6" ry="4.4" fill={C.ink} />
          <circle cx="48.2" cy="66.4" r="1.2" fill={C.white} />
          <circle cx="74.2" cy="66.4" r="1.2" fill={C.white} />
          <ellipse cx="39" cy="79" rx="5" ry="3" fill={C.cheek} opacity="0.75" />
          <ellipse cx="81" cy="79" rx="5" ry="3" fill={C.cheek} opacity="0.75" />
          <path d="M53 79Q60 85 67 79" {...stroke} strokeWidth="2.6" />
        </g>
      );
    case 'worried':
      return (
        <g>
          <path d="M40 60L51 56" {...stroke} strokeWidth="2.4" />
          <path d="M80 60L69 56" {...stroke} strokeWidth="2.4" />
          <ellipse cx="47" cy="68" rx="4" ry="4.8" fill={C.ink} />
          <ellipse cx="73" cy="68" rx="4" ry="4.8" fill={C.ink} />
          <circle cx="45.8" cy="66.6" r="1.4" fill={C.white} />
          <circle cx="71.8" cy="66.6" r="1.4" fill={C.white} />
          <path d="M51 82q4.5-3.5 9 0t9 0" {...stroke} strokeWidth="2.4" />
          <path className="vi-drop" d="M92 44C95 49 97 52 97 55A5 5 0 0 1 87 55C87 52 89 49 92 44Z" fill={C.drop} />
        </g>
      );
    case 'stressed':
      return (
        <g>
          <path d="M40 55Q46 51 52 54" {...stroke} strokeWidth="2.4" />
          <path d="M68 54Q74 51 80 55" {...stroke} strokeWidth="2.4" />
          <circle cx="47" cy="67" r="6.5" fill={C.white} stroke={C.ink} strokeWidth="1.6" />
          <circle cx="73" cy="67" r="6.5" fill={C.white} stroke={C.ink} strokeWidth="1.6" />
          <circle cx="47" cy="67.5" r="2.4" fill={C.ink} />
          <circle cx="73" cy="67.5" r="2.4" fill={C.ink} />
          <ellipse cx="38" cy="80" rx="5" ry="3" fill={C.cheekHot} opacity="0.85" />
          <ellipse cx="82" cy="80" rx="5" ry="3" fill={C.cheekHot} opacity="0.85" />
          <ellipse cx="60" cy="85" rx="4.5" ry="5.5" fill={C.ink} />
          <circle cx="32" cy="83" r="4.2" fill={C.limb} />
          <circle cx="88" cy="83" r="4.2" fill={C.limb} />
          <path d="M100 30l4-7M104 37l8-3M20 30l-4-7" {...stroke} stroke={C.limb} strokeWidth="2.6" />
        </g>
      );
    case 'celebrate':
      return (
        <g>
          <path d="M42 70Q47 63 52 70" {...stroke} strokeWidth="2.8" />
          <path d="M68 70Q73 63 78 70" {...stroke} strokeWidth="2.8" />
          <ellipse cx="39" cy="79" rx="5" ry="3" fill={C.cheek} opacity="0.85" />
          <ellipse cx="81" cy="79" rx="5" ry="3" fill={C.cheek} opacity="0.85" />
          <path d="M50 77Q60 79 70 77Q68 91 60 91Q52 91 50 77Z" fill={C.ink} />
          <path d="M54.5 86.5Q60 83 65.5 86.5Q63 90 60 90Q57 90 54.5 86.5Z" fill={C.cheekHot} />
        </g>
      );
  }
}

function Confetti() {
  return (
    <g className="vi-confetti">
      <rect x="8" y="20" width="5" height="9" rx="1.5" fill={C.clasp} transform="rotate(-24 10 24)" />
      <rect x="104" y="18" width="5" height="9" rx="1.5" fill={C.card} transform="rotate(28 106 22)" />
      <circle cx="30" cy="12" r="2.6" fill={C.top} />
      <circle cx="92" cy="8" r="2.6" fill={C.clasp} />
      <rect x="112" y="40" width="4" height="7" rx="1.5" fill={C.top} transform="rotate(-12 114 43)" />
      <rect x="2" y="46" width="4" height="7" rx="1.5" fill={C.card} transform="rotate(18 4 49)" />
      <path d="M60 4l1.8 4.2L66 10l-4.2 1.8L60 16l-1.8-4.2L54 10l4.2-1.8Z" fill={C.clasp} />
    </g>
  );
}
