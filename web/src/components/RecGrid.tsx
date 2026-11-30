import { formatVND, type RecommendationCard, type SuggestionsResponse } from '@app/shared';
import { Icon } from './Icon';
import { VoucherBadge } from './VoucherCard';

/**
 * Màn /suggestions (US-04 standalone): lưới 2 cột, card dọc kèm rating ★ và tag. Bấm bất kỳ đâu trên card → tab mới,
 * tab app giữ nguyên (FLOW 4.2). Carousel trong chat vẫn dùng RecCards.tsx.
 */
export function RecGrid({ cards }: { cards: RecommendationCard[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3">
      {cards.map((c) => (
        <li key={c.id} className={c.type === 'combo' ? 'col-span-2' : undefined}>
          {c.type === 'combo' ? <ComboTile card={c} /> : <RecTile card={c} />}
        </li>
      ))}
    </ul>
  );
}

function PlatformBadge({ name }: { name: string }) {
  return <span className="absolute right-2 top-2 rounded-full bg-white/95 px-2 py-0.5 text-[11.5px] font-semibold text-heading shadow-panel">{name}</span>;
}

function RecTile({ card }: { card: RecommendationCard }) {
  return (
    <a
      href={card.deeplink}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${card.name}, ${card.price_display}, xem trên ${card.platform} (mở tab mới)`}
      className="group flex h-full flex-col overflow-hidden rounded-panel border border-line bg-white shadow-panel transition-[border-color,transform] duration-200 hover:-translate-y-px hover:border-primary/40"
    >
      <div className="relative aspect-[4/3] bg-well">
        <img src={card.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
        <PlatformBadge name={card.platform} />
      </div>
      <div className="flex flex-1 flex-col p-3">
        <p className="line-clamp-2 text-[15px] font-semibold leading-snug text-heading">{card.name}</p>
        <p className="num mt-1 flex flex-wrap items-center gap-1.5 text-[14px] font-bold text-primary">
          {card.price_display}
          {card.voucher && <VoucherBadge v={card.voucher} />}
        </p>
        {(card.rating || card.tag) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {card.rating ? (
              <span className="num inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-heading">
                <Icon name="star" size={13} className="text-warning" /> {card.rating.toFixed(1)}
              </span>
            ) : null}
            {card.tag && <span className="rounded-full bg-well px-2 py-0.5 text-[11.5px] font-semibold text-body">{card.tag}</span>}
          </div>
        )}
        <span className="mt-auto inline-flex items-center gap-1 pt-2.5 text-[13px] font-bold text-primary group-hover:text-accent">
          Xem trên {card.platform} <Icon name="external" size={13} />
        </span>
      </div>
    </a>
  );
}

function ComboTile({ card }: { card: RecommendationCard }) {
  return (
    <div className="rounded-panel border border-line bg-white p-4 shadow-panel">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] font-bold text-heading">{card.name}</p>
        {card.tag && <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-[11.5px] font-semibold text-success">{card.tag}</span>}
      </div>
      <ul className="mt-2 divide-y divide-line">
        {card.combo_items?.map((i) => (
          <li key={i.name}>
            <a href={i.deeplink} target="_blank" rel="noopener noreferrer" className="num flex items-baseline justify-between gap-2 py-2 text-[14px] hover:text-primary">
              <span className="underline decoration-line underline-offset-2">{i.name}</span>
              <span className="font-semibold">{formatVND(i.price)}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
        <p className="num text-[15px] font-extrabold text-heading">Tổng: {card.price_display}</p>
        <a href={card.deeplink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-bold text-primary">
          Xem trên {card.platform} <Icon name="external" size={13} />
        </a>
      </div>
    </div>
  );
}

/** Danh mục chưa có danh sách tuyển (Di chuyển, Giải trí) hoặc không món nào vừa: mở thẳng ứng dụng (spec 5.6). */
export function PlatformLinks({ links }: { links: SuggestionsResponse['platformLinks'] }) {
  return (
    <ul className="space-y-2">
      {links.map((l) => (
        <li key={l.url}>
          <a
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[52px] items-center justify-between gap-3 rounded-well border border-line bg-white px-4 text-[15px] font-bold text-heading shadow-panel hover:border-primary/40 hover:text-primary"
          >
            {l.label}
            <Icon name="external" size={18} className="text-body" />
          </a>
        </li>
      ))}
    </ul>
  );
}
