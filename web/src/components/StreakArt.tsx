import { useEffect, useId, type CSSProperties } from 'react';
import { badgeVoucherReward, formatVND } from '@app/shared';
import { Icon } from './Icon';

/**
 * Đồ hoạ streak: ngọn lửa động, huy hiệu mốc ngày, và màn chúc mừng khi chạm mốc.
 * Một SVG mỗi hình, chuyển động bằng CSS (`index.css` · Streak art). Giảm chuyển động → hình đứng yên.
 */

/** Ngọn lửa ba lớp (vàng khoá → cam → lõi sáng), mỗi lớp lay theo nhịp riêng. `lit = false`: lửa tắt, chỉ còn viền. */
export function Flame({ size = 28, lit = true, className = '' }: { size?: number; lit?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 32 40" width={size * 0.8} height={size} className={`flame ${lit ? 'flame-lit' : ''} shrink-0 overflow-visible ${className}`} aria-hidden>
      <defs>
        <linearGradient id={`fo${id}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#F2661B" />
          <stop offset="0.55" stopColor="#FF9A3C" />
          <stop offset="1" stopColor="#FFC14D" />
        </linearGradient>
        <linearGradient id={`fi${id}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#FFC14D" />
          <stop offset="1" stopColor="#FFE7A6" />
        </linearGradient>
        <radialGradient id={`fg${id}`} cx="0.5" cy="0.7" r="0.6">
          <stop offset="0" stopColor="#FFC14D" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFC14D" stopOpacity="0" />
        </radialGradient>
      </defs>
      {lit ? (
        <>
          <ellipse className="flame-glow" cx="16" cy="27" rx="16" ry="14" fill={`url(#fg${id})`} />
          <path className="flame-outer" d="M16 2c1.5 6 8.5 9.5 10.5 16.5C28.6 26 24 38 16 38S3.4 26 5.6 18.6C6.8 14.6 10 12.6 11 8.5c1.6 2.6 2.4 5 2.2 7.6C15.8 13 16.6 8 16 2Z" fill={`url(#fo${id})`} />
          <path className="flame-inner" d="M16.5 15c1 4 5.5 6.5 5.5 12.2C22 32 19.4 35 16 35s-6-3-6-7.3c0-3.3 2.2-5 3.2-7.6.8 1.4 1.2 2.6 1.1 4 1.6-1.6 2.6-4.8 2.2-9.1Z" fill={`url(#fi${id})`} />
          <ellipse className="flame-core" cx="16" cy="31" rx="3" ry="3.6" fill="#FFF6E0" />
        </>
      ) : (
        <path d="M16 2c1.5 6 8.5 9.5 10.5 16.5C28.6 26 24 38 16 38S3.4 26 5.6 18.6C6.8 14.6 10 12.6 11 8.5c1.6 2.6 2.4 5 2.2 7.6C15.8 13 16.6 8 16 2Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/**
 * Huy hiệu mốc ngày: mề đay vàng khoá có dải ruy băng magenta, số ngày khắc giữa mặt.
 * Chưa đạt: mặt xám, viền đứt, ổ khoá nhỏ. `fresh`: vừa đạt hôm nay → bật lên, tia sáng toả một lần.
 */
export function Medal({ days, earned, fresh = false, size = 64 }: { days: number; earned: boolean; fresh?: boolean; size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <span className={`medal relative inline-grid place-items-center ${fresh ? 'medal-fresh' : ''}`} style={{ width: size, height: size * 1.18 }} aria-hidden>
      {fresh && (
        <span className="medal-burst pointer-events-none absolute inset-0">
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} style={{ '--a': `${i * 45}deg` } as CSSProperties} />
          ))}
        </span>
      )}
      <svg viewBox="0 0 64 76" width={size} height={size * 1.18} className="relative overflow-visible">
        <defs>
          <linearGradient id={`mr${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FFE7A6" />
            <stop offset="0.45" stopColor="#FFC14D" />
            <stop offset="1" stopColor="#D9901A" />
          </linearGradient>
          <linearGradient id={`mf${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFF6DE" />
            <stop offset="1" stopColor="#FFE2A0" />
          </linearGradient>
        </defs>
        {/* ruy băng */}
        <path d="M20 44 12 72l10-5 6 8 6-29Z" fill={earned ? '#A50064' : '#D9CDD4'} />
        <path d="M44 44l8 28-10-5-6 8-6-29Z" fill={earned ? '#6B0040' : '#C9BAC3'} />
        {/* mặt mề đay */}
        <circle cx="32" cy="30" r="27" fill={earned ? `url(#mr${id})` : '#EFE8EC'} />
        <circle cx="32" cy="30" r="21" fill={earned ? `url(#mf${id})` : '#F8F4F6'} stroke={earned ? '#D9901A' : '#C9BAC3'} strokeWidth="1.5" strokeDasharray={earned ? undefined : '3 3'} />
        {earned && <path className="medal-gleam" d="M14 20a20 20 0 0 1 13-9" stroke="#fff" strokeOpacity="0.85" strokeWidth="2.5" strokeLinecap="round" fill="none" />}
        <text x="32" y={earned ? 36 : 34} textAnchor="middle" fontSize={days >= 100 ? 15 : 19} fontWeight="800" fill={earned ? '#7A4E00' : '#9A8893'} style={{ fontFamily: 'Manrope, system-ui, sans-serif' }}>
          {days}
        </text>
        {!earned && (
          <g transform="translate(26 39)" stroke="#9A8893" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1" y="4.5" width="10" height="7" rx="1.5" />
            <path d="M3.5 4.5V3a2.5 2.5 0 0 1 5 0v1.5" />
          </g>
        )}
      </svg>
    </span>
  );
}

/**
 * Màn chúc mừng khi vừa chạm một mốc: mề đay rơi vào giữa, pháo giấy toả ra, tự tắt sau ~2,6 giây.
 * Không chặn thao tác (pointer-events: none), có thông báo cho trình đọc màn hình.
 */
export function MilestoneBurst({ days, onDone }: { days: number; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2600);
    return () => clearTimeout(t);
  }, [onDone]);
  const colors = ['#FFC14D', '#D4007A', '#7FDDBF', '#A50064', '#FF9A3C'];
  return (
    <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center" role="status" aria-live="polite">
      <div className="burst-scrim absolute inset-0" />
      <div className="burst-card relative flex flex-col items-center rounded-[28px] bg-white px-8 pb-6 pt-7 text-center shadow-lift">
        <span className="burst-confetti pointer-events-none absolute left-1/2 top-1/3">
          {Array.from({ length: 18 }, (_, i) => (
            <i
              key={i}
              style={{ '--a': `${(i * 360) / 18}deg`, '--d': `${70 + (i % 3) * 26}px`, '--c': colors[i % colors.length], '--r': `${(i % 2 ? 1 : -1) * (120 + i * 20)}deg` } as CSSProperties}
            />
          ))}
        </span>
        <Medal days={days} earned fresh size={88} />
        <p className="num mt-3 text-[22px] font-extrabold tracking-[-0.02em]">Chuỗi {days} ngày!</p>
        <p className="mt-1 text-[14px] text-body">Bạn vừa mở khoá huy hiệu mốc {days} ngày.</p>
        <p className="num mt-2 inline-flex items-center gap-1.5 rounded-full bg-goldsoft px-3 py-1 text-[13px] font-semibold text-goldink">
          <Icon name="gift" size={14} /> Kèm voucher giảm {formatVND(badgeVoucherReward(days).value)}
        </p>
      </div>
    </div>
  );
}
