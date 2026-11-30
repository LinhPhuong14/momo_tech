import { useId } from 'react';
import type { PetMood, PetStage } from '@app/shared';

/**
 * Thú nuôi của nhóm: "Mầm", một sinh vật tròn màu bạc hà có mầm lá, tách hẳn khỏi Ví (ví magenta) để không lẫn vai.
 * Lớn theo XP tích luỹ (trứng → non → lớn → trưởng thành → dạng hiếm), nét mặt theo tâm trạng, đeo phụ kiện đã mua.
 * Một SVG, chuyển động bằng CSS (`index.css` · Group pet); giảm chuyển động thì đứng yên.
 */
export function GroupPet({ stage, mood, accessories = [], size = 140 }: { stage: PetStage; mood: PetMood; accessories?: string[]; size?: number }) {
  const id = useId().replace(/:/g, '');
  const has = (a: string) => accessories.includes(a);
  const label = stage === 'egg' ? 'Trứng thú nuôi của nhóm' : `Thú nuôi của nhóm, ${MOOD_LABEL[mood]}`;

  if (stage === 'egg') {
    return (
      <svg viewBox="0 0 120 120" width={size} height={size} className={`pet pet-egg mood-${mood}`} role="img" aria-label={label}>
        <defs>
          <radialGradient id={`eg${id}`} cx="0.38" cy="0.32" r="0.8">
            <stop offset="0" stopColor="#FFFFFF" />
            <stop offset="0.55" stopColor="#E2F6EF" />
            <stop offset="1" stopColor="#A9E8D3" />
          </radialGradient>
        </defs>
        <ellipse cx="60" cy="108" rx="26" ry="5" fill="#6B0040" opacity="0.12" />
        <g className="pet-body">
          <path d="M60 18c18 0 32 26 32 50 0 20-14 36-32 36S28 88 28 68c0-24 14-50 32-50Z" fill={`url(#eg${id})`} stroke="#7FDDBF" strokeWidth="2" />
          <circle cx="48" cy="52" r="4" fill="#7FDDBF" opacity="0.7" />
          <circle cx="70" cy="44" r="3" fill="#FFC14D" opacity="0.8" />
          <circle cx="72" cy="74" r="5" fill="#7FDDBF" opacity="0.55" />
          <circle cx="50" cy="82" r="3" fill="#FFC14D" opacity="0.7" />
        </g>
      </svg>
    );
  }

  const scale = stage === 'baby' ? 0.78 : stage === 'young' ? 0.9 : 1;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className={`pet pet-${stage} mood-${mood} overflow-visible`} role="img" aria-label={label}>
      <defs>
        <radialGradient id={`bd${id}`} cx="0.38" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#C9F3E4" />
          <stop offset="0.6" stopColor="#7FDDBF" />
          <stop offset="1" stopColor="#3FB894" />
        </radialGradient>
        <radialGradient id={`au${id}`} cx="0.5" cy="0.55" r="0.5">
          <stop offset="0" stopColor="#FFC14D" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFC14D" stopOpacity="0" />
        </radialGradient>
      </defs>
      {stage === 'rare' && <circle className="pet-aura" cx="60" cy="66" r="58" fill={`url(#au${id})`} />}
      <ellipse cx="60" cy="110" rx={30 * scale} ry="5" fill="#6B0040" opacity="0.12" />
      <g className="pet-body" style={{ transformOrigin: '60px 108px', transform: `scale(${scale})` }}>
        {/* mầm lá trên đầu: lớn dần theo giai đoạn */}
        <g className="pet-sprout" style={{ transformOrigin: '60px 34px' }}>
          <path d="M60 36c0-8 0-12 1-16" stroke="#0B5E48" strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M61 22c6-9 16-9 20-6-4 7-12 10-20 6Z" fill="#3FB894" />
          {stage !== 'baby' && <path d="M60 26c-6-7-15-7-18-4 4 6 11 8 18 4Z" fill="#7FDDBF" />}
        </g>
        {/* tai */}
        <ellipse cx="34" cy="46" rx="9" ry="12" fill="#7FDDBF" transform="rotate(-24 34 46)" />
        <ellipse cx="86" cy="46" rx="9" ry="12" fill="#7FDDBF" transform="rotate(24 86 46)" />
        {/* thân */}
        <path d="M60 32c27 0 42 20 42 44 0 22-18 34-42 34S18 98 18 76c0-24 15-44 42-44Z" fill={`url(#bd${id})`} />
        <ellipse cx="60" cy="88" rx="22" ry="16" fill="#E2F6EF" opacity="0.9" />
        {/* chân */}
        <ellipse cx="44" cy="108" rx="8" ry="4" fill="#3FB894" />
        <ellipse cx="76" cy="108" rx="8" ry="4" fill="#3FB894" />
        {/* má */}
        <ellipse cx="36" cy="74" rx="6" ry="4" fill="#F7A8C8" opacity="0.75" />
        <ellipse cx="84" cy="74" rx="6" ry="4" fill="#F7A8C8" opacity="0.75" />
        <Face mood={mood} />
        {has('scarf') && (
          <g>
            <path d="M30 92c18 8 42 8 60 0l-2 9c-18 7-38 7-56 0Z" fill="#D4007A" />
            <path d="M78 96l6 14-8-2-2-11Z" fill="#A50064" />
          </g>
        )}
        {has('hat') && (
          <g>
            <path d="M36 44c2-14 12-22 24-22s22 8 24 22Z" fill="#FFC14D" />
            <rect x="33" y="41" width="54" height="8" rx="4" fill="#D9901A" />
            <circle cx="60" cy="20" r="6" fill="#FFF3D6" />
          </g>
        )}
        {has('crown') && (
          <path d="M42 38l5-16 8 10 5-14 5 14 8-10 5 16Z" fill="#FFC14D" stroke="#D9901A" strokeWidth="1.5" strokeLinejoin="round" />
        )}
      </g>
      {mood === 'sleepy' && (
        <g className="pet-zzz" fill="#6B0040" fontWeight="800" style={{ fontFamily: 'Manrope, system-ui, sans-serif' }}>
          <text x="92" y="34" fontSize="12">z</text>
          <text x="100" y="22" fontSize="9">z</text>
        </g>
      )}
      {stage === 'rare' && <path className="pet-star" d="M100 58l2 5 5 1-4 3 1 5-4-3-4 3 1-5-4-3 5-1Z" fill="#FFC14D" />}
    </svg>
  );
}

const MOOD_LABEL: Record<PetMood, string> = { happy: 'đang vui', calm: 'bình thường', sleepy: 'đang buồn ngủ' };

function Face({ mood }: { mood: PetMood }) {
  const stroke = { stroke: '#2B1622', strokeWidth: 3, strokeLinecap: 'round' as const, fill: 'none' };
  return (
    <g className="pet-face">
      {mood === 'happy' ? (
        <>
          <path d="M42 66q5-6 10 0" {...stroke} />
          <path d="M68 66q5-6 10 0" {...stroke} />
          <path d="M53 76q7 7 14 0" {...stroke} />
        </>
      ) : mood === 'sleepy' ? (
        <>
          <path d="M42 67h10" {...stroke} />
          <path d="M68 67h10" {...stroke} />
          <ellipse cx="60" cy="78" rx="3" ry="2.5" fill="#2B1622" />
        </>
      ) : (
        <>
          <circle className="pet-eye" cx="47" cy="66" r="4" fill="#2B1622" />
          <circle className="pet-eye" cx="73" cy="66" r="4" fill="#2B1622" />
          <path d="M55 76q5 4 10 0" {...stroke} />
        </>
      )}
    </g>
  );
}
