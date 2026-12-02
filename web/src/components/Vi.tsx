import { lazy, Suspense, useState } from 'react';
import { MOOD_LABELS, type Mood } from '@app/shared';
import { hasWebGL } from './mascot3d/gl';

/** three.js chỉ tải khi trang có Ví (tách chunk riêng). */
const Vi3D = lazy(() => import('./mascot3d/Vi3D'));

interface Props {
  mood: Mood;
  size?: number;
  className?: string;
  /** false khi câu nói bên cạnh đã mô tả trạng thái (tránh đọc trùng). */
  labelled?: boolean;
  /** Chế độ avatar: đang nghe / đang nghĩ / đang nói. Khi nói, miệng nhép theo `--lvl` của phần tử cha. */
  activity?: 'listening' | 'thinking' | 'speaking' | null;
  /** Chỉ dùng ảnh tĩnh, không tải three.js (trang giới thiệu: nhẹ và không tốn GPU, QC bắt bẻ 01/12, NT-042). */
  flat?: boolean;
}

/**
 * Ví: chiếc ví khoá bấm sống, model 3D dựng bằng code (components/mascot3d). Thở, chớp mắt, nhìn theo con trỏ,
 * tạo dáng theo tâm trạng (vẫy tay, chắp tay lo, ôm má hoảng, nhảy tung xu) và nhép miệng khi nói.
 * Máy không có WebGL, hoặc lúc đang tải, hiện ảnh tĩnh chụp từ chính model đó.
 */
export function Vi({ mood, size = 96, className = '', labelled = true, activity = null, flat = false }: Props) {
  const [gl] = useState(() => !flat && hasWebGL());
  const still = <img src={`/mascot/vi-${mood}.webp`} width={size} height={size} alt="" draggable={false} className="block" />;
  return (
    <span
      className={`vi relative block shrink-0 ${className}`}
      style={{ width: size, height: size }}
      data-mood={mood}
      data-activity={activity ?? undefined}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? `Ví đang ${MOOD_LABELS[mood]}` : undefined}
      aria-hidden={labelled ? undefined : true}
    >
      {gl ? (
        <Suspense fallback={still}>
          <Vi3D mood={mood} activity={activity} size={size} />
        </Suspense>
      ) : (
        still
      )}
    </span>
  );
}
