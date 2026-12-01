import type { CSSProperties, ReactNode } from 'react';
import type { WrappedCardKind } from '@app/shared';

/**
 * Họa tiết cho Tổng kết tháng: khối màu và hình lớn tràn mép như các bản "wrapped" theo mùa, nhưng vẽ từ đồ vật của Ví
 * (đồng xu vàng, hai hạt khoá ví, thẻ ló ra, dải lượn, sao bốn cánh, lưới lịch). Mỗi loại thẻ có một cảnh riêng ăn theo
 * nội dung; màu nền xoay giữa magenta, mận và orchid của MoMo. Chỉ trang trí: aria-hidden, đặt sát mép để chữ ở giữa
 * luôn đọc rõ. Chuyển động: hình bay vào khi đổi thẻ rồi trôi chậm; prefers-reduced-motion thì đứng yên (index.css).
 */

export type WrappedScene = 'intro' | WrappedCardKind | 'outro';

/** Nền từng cảnh: cùng họ màu MoMo, đổi sắc để mỗi thẻ là một "trang" mới. */
export const SCENE_BG: Record<WrappedScene, string> = {
  intro: 'linear-gradient(155deg, #D4007A 0%, #A50064 55%, #6B0040 100%)',
  top_category: 'linear-gradient(160deg, #6B0040 0%, #4A002C 100%)',
  biggest_day: 'linear-gradient(150deg, #E0369A 0%, #B3006F 60%, #85004F 100%)',
  reallocations: 'linear-gradient(165deg, #A50064 0%, #7A004B 100%)',
  longest_streak: 'linear-gradient(160deg, #3E0026 0%, #6B0040 70%, #8A0052 100%)',
  vs_prev: 'linear-gradient(150deg, #C2107F 0%, #A50064 50%, #5C0037 100%)',
  outro: 'linear-gradient(155deg, #D4007A 0%, #A50064 45%, #4A002C 100%)',
};

const GOLD = '#FFC14D';
const MINT = '#7FDDBF';
const ORCHID = '#FF7AC6';
const W = 'rgba(255,255,255,0.14)';

/** Bọc một hình: vị trí tuyệt đối theo % khung, bay vào theo thứ tự `i`. */
function Piece({ style, i = 0, drift = 'a', children }: { style: CSSProperties; i?: number; drift?: 'a' | 'b' | 'c'; children: ReactNode }) {
  return (
    <div className={`wm-piece wm-drift-${drift}`} style={{ position: 'absolute', ...style, '--i': i } as CSSProperties}>
      {children}
    </div>
  );
}

const Coin = ({ size, ring = true }: { size: number; ring?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 100 100">
    <circle cx="50" cy="50" r="48" fill={GOLD} />
    {ring && <circle cx="50" cy="50" r="34" fill="none" stroke="#E09A1A" strokeWidth="5" />}
    {/* ánh sáng trên mặt xu */}
    <path d="M28 40a24 24 0 0 1 16-14" stroke="#FFE3A3" strokeWidth="7" strokeLinecap="round" fill="none" />
  </svg>
);

/** Hai hạt khoá trên miệng Ví. */
const Clasp = ({ size, color = GOLD }: { size: number; color?: string }) => (
  <svg width={size * 1.9} height={size} viewBox="0 0 190 100">
    <circle cx="50" cy="50" r="46" fill={color} />
    <circle cx="140" cy="50" r="46" fill={color} />
  </svg>
);

const Star = ({ size, color = '#fff' }: { size: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 100 100">
    <path d="M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z" fill={color} />
  </svg>
);

const Squiggle = ({ width, color = ORCHID, stroke = 26 }: { width: number; color?: string; stroke?: number }) => (
  <svg width={width} height={width * 0.32} viewBox="0 0 500 160" fill="none">
    <path d="M10 110C70 20 130 20 170 80S270 150 320 70S430 10 490 60" stroke={color} strokeWidth={stroke} strokeLinecap="round" />
  </svg>
);

/** Thẻ ngân hàng ló ra khỏi Ví. */
const Card = ({ width, color, chip = GOLD }: { width: number; color: string; chip?: string }) => (
  <svg width={width} height={width * 0.63} viewBox="0 0 320 200">
    <rect x="0" y="0" width="320" height="200" rx="26" fill={color} />
    <rect x="28" y="56" width="58" height="42" rx="9" fill={chip} />
    <rect x="28" y="140" width="150" height="14" rx="7" fill="rgba(255,255,255,0.35)" />
  </svg>
);

const Rings = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 200 200" fill="none">
    <circle cx="100" cy="100" r="92" stroke={W} strokeWidth="14" />
    <circle cx="100" cy="100" r="62" stroke={W} strokeWidth="14" />
    {/* cung vàng: phần "chiếm nhiều nhất" */}
    <path d="M100 8a92 92 0 0 1 87 120" stroke={GOLD} strokeWidth="14" strokeLinecap="round" />
    <circle cx="100" cy="100" r="30" fill={W} />
  </svg>
);

/** Lưới lịch 5×7 chấm, một ô sáng vàng (ngày chi đậm nhất). */
const CalendarDots = ({ size }: { size: number }) => (
  <svg width={size} height={size * (5 / 7)} viewBox="0 0 280 200">
    {Array.from({ length: 35 }, (_, k) => {
      const x = (k % 7) * 40 + 20;
      const y = Math.floor(k / 7) * 40 + 20;
      return k === 17 ? <rect key={k} x={x - 17} y={y - 17} width="34" height="34" rx="10" fill={GOLD} /> : <circle key={k} cx={x} cy={y} r="7" fill={W} />;
    })}
  </svg>
);

/** Bậc thang: so với tháng trước. */
const Steps = ({ width }: { width: number }) => (
  <svg width={width} height={width * 0.7} viewBox="0 0 300 210">
    {[50, 95, 140, 190].map((h, k) => (
      <rect key={k} x={k * 75} y={210 - h} width="62" height={h} rx="14" fill={k === 3 ? MINT : W} />
    ))}
  </svg>
);

/** Ngọn lửa ghép từ ba giọt chồng nhau: chuỗi ngày. */
const Flame = ({ size }: { size: number }) => (
  <svg width={size} height={size * 1.2} viewBox="0 0 100 120">
    <path d="M50 4C66 30 92 46 92 78a42 42 0 0 1-84 0C8 54 26 44 34 22c6 14 12 18 16 20C52 30 50 18 50 4Z" fill={GOLD} />
    <path d="M50 54c9 12 22 20 22 36a22 22 0 0 1-44 0c0-12 10-18 14-28 3 6 6 8 8 8 1-6 0-10 0-16Z" fill="#FF8A3D" />
  </svg>
);

/** Cảnh họa tiết cho thẻ đang xem. Đổi `scene` thì các hình bay vào lại. */
export function WrappedMotifs({ scene }: { scene: WrappedScene }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" key={scene}>
      {scene === 'intro' && (
        <>
          <Piece style={{ top: '7%', right: '-18%' }} i={0} drift="a">
            <Squiggle width={360} />
          </Piece>
          <Piece style={{ top: '18%', left: '-6%', rotate: '-18deg' }} i={1} drift="b">
            <Coin size={74} />
          </Piece>
          <Piece style={{ bottom: '22%', right: '-6%', rotate: '14deg' }} i={2} drift="c">
            <Coin size={110} />
          </Piece>
          <Piece style={{ bottom: '14%', left: '-14%', rotate: '-6deg' }} i={3} drift="a">
            <Card width={180} color="#6B0040" />
          </Piece>
          <Piece style={{ top: '30%', right: '12%' }} i={4} drift="b">
            <Star size={26} color={GOLD} />
          </Piece>
          <Piece style={{ bottom: '30%', left: '14%' }} i={5} drift="c">
            <Star size={18} />
          </Piece>
        </>
      )}
      {scene === 'top_category' && (
        <>
          <Piece style={{ top: '-14%', right: '-26%' }} i={0} drift="a">
            <Rings size={340} />
          </Piece>
          <Piece style={{ bottom: '18%', right: '-10%', rotate: '-10deg' }} i={1} drift="b">
            <Clasp size={60} />
          </Piece>
          <Piece style={{ bottom: '26%', left: '10%' }} i={2} drift="c">
            <Star size={22} color={ORCHID} />
          </Piece>
        </>
      )}
      {scene === 'biggest_day' && (
        <>
          <Piece style={{ top: '6%', left: '-10%', rotate: '-8deg' }} i={0} drift="a">
            <CalendarDots size={250} />
          </Piece>
          <Piece style={{ bottom: '14%', right: '-22%', rotate: '-14deg' }} i={1} drift="b">
            <Squiggle width={320} color="rgba(255,255,255,0.18)" />
          </Piece>
          <Piece style={{ bottom: '22%', left: '8%' }} i={2} drift="c">
            <Coin size={56} />
          </Piece>
        </>
      )}
      {scene === 'reallocations' && (
        <>
          <Piece style={{ top: '9%', left: '-16%', rotate: '-14deg' }} i={0} drift="a">
            <Card width={200} color={ORCHID} />
          </Piece>
          <Piece style={{ top: '15%', right: '-18%', rotate: '12deg' }} i={1} drift="b">
            <Card width={200} color="#4A002C" chip={MINT} />
          </Piece>
          <Piece style={{ bottom: '16%', left: '-10%' }} i={2} drift="c">
            <Squiggle width={280} color={GOLD} stroke={18} />
          </Piece>
          <Piece style={{ bottom: '26%', right: '10%' }} i={3} drift="a">
            <Star size={22} />
          </Piece>
        </>
      )}
      {scene === 'longest_streak' && (
        <>
          <Piece style={{ top: '4%', right: '-6%', rotate: '10deg' }} i={0} drift="a">
            <Flame size={120} />
          </Piece>
          <Piece style={{ bottom: '18%', left: '-8%', rotate: '-12deg' }} i={1} drift="b">
            <Flame size={72} />
          </Piece>
          {[
            ['18%', '10%', 20],
            ['30%', '82%', 14],
            ['70%', '86%', 24],
            ['80%', '30%', 12],
          ].map(([top, left, s], k) => (
            <Piece key={k} style={{ top: top as string, left: left as string }} i={2 + k} drift={(['a', 'b', 'c'] as const)[k % 3]}>
              <Star size={s as number} color={k % 2 ? '#fff' : GOLD} />
            </Piece>
          ))}
        </>
      )}
      {scene === 'vs_prev' && (
        <>
          <Piece style={{ bottom: '15%', right: '-14%' }} i={0} drift="a">
            <Steps width={200} />
          </Piece>
          <Piece style={{ top: '6%', left: '-20%', rotate: '16deg' }} i={1} drift="b">
            <Squiggle width={320} color={MINT} stroke={20} />
          </Piece>
          <Piece style={{ top: '24%', right: '10%' }} i={2} drift="c">
            <Coin size={48} ring={false} />
          </Piece>
        </>
      )}
      {scene === 'outro' && (
        <>
          <Piece style={{ top: '5%', left: '-14%', rotate: '-16deg' }} i={0} drift="a">
            <Card width={170} color={ORCHID} />
          </Piece>
          <Piece style={{ top: '10%', right: '-8%' }} i={1} drift="b">
            <Coin size={84} />
          </Piece>
          <Piece style={{ bottom: '24%', right: '-18%' }} i={2} drift="c">
            <Squiggle width={260} color={GOLD} stroke={20} />
          </Piece>
          <Piece style={{ bottom: '18%', left: '-8%', rotate: '-8deg' }} i={3} drift="a">
            <Clasp size={48} color={MINT} />
          </Piece>
          {[
            ['26%', '18%', 18, GOLD],
            ['40%', '84%', 22, '#fff'],
            ['70%', '12%', 14, '#fff'],
          ].map(([top, left, s, c], k) => (
            <Piece key={k} style={{ top: top as string, left: left as string }} i={4 + k} drift={(['b', 'c', 'a'] as const)[k]}>
              <Star size={s as number} color={c as string} />
            </Piece>
          ))}
        </>
      )}
    </div>
  );
}
