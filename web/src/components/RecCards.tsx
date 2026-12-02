import { formatVND, type RecommendationCard } from '@app/shared';
import { Icon } from './Icon';
import { VoucherBadge } from './VoucherCard';

/**
 * T35: card gợi ý ~124×176 (chữ ≥ 11.5px theo DESIGN.md), carousel hiện ~2,5 card. Click → tab mới, giữ nguyên tab app.
 * Combo (FLOW 5.5) không vào carousel mà nằm full-width dưới câu trả lời.
 */
export function RecCarousel({ cards }: { cards: RecommendationCard[] }) {
  const combos = cards.filter((c) => c.type === 'combo');
  const singles = cards.filter((c) => c.type !== 'combo');
  return (
    <>
      {combos.map((c) => (
        <ComboCard key={c.id} card={c} />
      ))}
      {singles.length > 0 && (
        <div className="scroll-fade-x -mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-1">
          {singles.map((c) => (
            <RecCard key={c.id} card={c} />
          ))}
        </div>
      )}
    </>
  );
}

export function RecCard({ card }: { card: RecommendationCard }) {
  return (
    <a
      href={card.deeplink}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${card.meal ? `${card.meal}: ` : ''}${card.name}, ${card.price_display}, xem trên ${card.platform} (mở tab mới)`}
      className="press group relative flex h-[196px] w-[132px] shrink-0 snap-start flex-col overflow-hidden rounded-well border border-line bg-white shadow-panel hover:border-primary/40"
    >
      <div className="h-[92px] w-full shrink-0 bg-well bg-cover bg-center" style={{ backgroundImage: `url(${card.thumbnail_url})` }} />
      {/* Nhãn sàn một mình trên ảnh; ưu đãi MoMo nằm trong phần chữ để không chồng lên nhau (UAT 30/11) */}
      <span className="absolute right-1.5 top-1.5 max-w-[calc(100%-12px)] truncate rounded-full bg-white/95 px-1.5 py-px text-[12px] font-semibold text-heading shadow-panel">{card.platform}</span>
      {/* Kế hoạch ăn uống một ngày: bữa của món nằm ở góc dưới ảnh, không chồng nhãn sàn ở góc trên */}
      {card.meal && (
        <span className="absolute left-1.5 top-[68px] rounded-full bg-primary px-2 py-px text-[12px] font-bold text-white shadow-panel">{card.meal}</span>
      )}
      <div className="flex flex-1 flex-col justify-between gap-1 px-2.5 pb-2 pt-1.5">
        <p className="line-clamp-2 text-[12.5px] font-bold leading-snug text-heading">{card.name}</p>
        {card.voucher && (
          <span className="self-start">
            <VoucherBadge v={card.voucher} />
          </span>
        )}
        <div className="flex items-end justify-between gap-1">
          <span className="num min-w-0 text-[12.5px] font-bold leading-tight text-primary">{card.price_display}</span>
          <Icon name="external" size={14} className="mb-px text-body transition-colors group-hover:text-primary" />
        </div>
      </div>
    </a>
  );
}

/** Combo đi chợ (US-04 rule 6): từng món có link riêng, tổng tiền, và "Xem tất cả trên <nền tảng>" (spec US-04 Screen elements). */
export function ComboCard({ card }: { card: RecommendationCard }) {
  return (
    <div className="mt-2 w-full max-w-[360px] rounded-well border border-line bg-white p-3 shadow-panel">
      {/* Thực đơn tự nấu: combo của bữa nào */}
      {card.meal && <span className="mb-1.5 inline-block rounded-full bg-primary px-2 py-px text-[11.5px] font-bold text-white">{card.meal}</span>}
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] font-bold leading-snug text-heading">{card.name}</p>
        {card.tag && <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-[12px] font-semibold text-success">{card.tag}</span>}
      </div>
      <ul className="mt-1.5 divide-y divide-line">
        {card.combo_items?.map((i) => (
          <li key={i.name} className="flex items-center justify-between gap-2 py-1.5 text-[14px]">
            <a
              href={i.deeplink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${i.name}, ${formatVND(i.price)}, xem trên ${card.platform} (mở tab mới)`}
              className="min-w-0 truncate text-heading underline decoration-primary/30 underline-offset-2 hover:text-primary"
            >
              {i.name}
            </a>
            <span className="num shrink-0 text-body">{formatVND(i.price)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline justify-between border-t border-line pt-2">
        <span className="text-[13px] font-semibold text-body">Tổng</span>
        <span className="num text-[17px] font-extrabold text-primary">{card.price_display}</span>
      </div>
      <a
        href={card.deeplink}
        target="_blank"
        rel="noopener noreferrer"
        className="press mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-well bg-primary text-[15px] font-bold text-white transition-colors hover:bg-accent"
      >
        Xem tất cả trên {card.platform} <Icon name="external" size={16} />
        <span className="sr-only">(mở tab mới)</span>
      </a>
      <p className="mt-2 text-[12px] leading-snug text-body">Ví dụ minh hoạ từ danh sách món mẫu, ảnh minh hoạ. Giá chỉ mang tính tham khảo, có thể thay đổi trên ứng dụng bên thứ ba.</p>
    </div>
  );
}
