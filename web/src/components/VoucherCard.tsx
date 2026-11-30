import { formatVND, type MomoVoucher } from '@app/shared';
import { Icon } from './Icon';

/** "Ví dụ minh hoạ" cho dữ liệu mẫu (vouchers.json, verified=false): không để người dùng tưởng là ưu đãi thật. */
export function SampleTag({ v }: { v: Pick<MomoVoucher, 'sample'> }) {
  return v.sample ? <span className="rounded-full bg-well px-1.5 py-px text-[11px] font-semibold text-body">Ví dụ minh hoạ</span> : null;
}

/** Nhãn nhỏ trên thẻ gợi ý: "MoMo −15k". */
export function VoucherBadge({ v }: { v: MomoVoucher }) {
  return (
    <span className="num inline-flex items-center gap-1 rounded-full bg-primary px-1.5 py-px text-[11px] font-bold text-white" title={`${v.title}${v.sample ? ' (ví dụ minh hoạ)' : ''}`}>
      MoMo {v.saving ? `−${Math.round(v.saving / 1000)}k` : 'ưu đãi'}
    </span>
  );
}

/** Danh sách ưu đãi thanh toán bằng MoMo; số tiền giảm do API tính theo ngân sách hoặc khoản sắp chi. */
export function VoucherList({ vouchers, title = 'Ưu đãi khi trả bằng MoMo', compact = false }: { vouchers: MomoVoucher[]; title?: string; compact?: boolean }) {
  if (vouchers.length === 0) return null;
  return (
    <section aria-label={title} className={compact ? 'mt-2' : 'mt-4'}>
      <p className={`font-bold text-heading ${compact ? 'text-[12.5px]' : 'text-[15px]'}`}>{title}</p>
      <ul className="mt-1.5 space-y-1.5">
        {vouchers.map((v) => (
          <li key={v.id}>
            <a
              href={v.deeplink}
              target="_blank"
              rel="noopener noreferrer"
              className="press flex items-center gap-3 rounded-well border border-dashed border-primary/40 bg-blush/40 px-3 py-2 hover:border-primary"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-white" aria-hidden>
                <Icon name="tag" size={18} duo={false} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-bold text-heading">{v.title}</span>
                  <SampleTag v={v} />
                </span>
                {!compact && <span className="block text-[12.5px] leading-snug text-body">{v.description}</span>}
              </span>
              {v.saving !== null && v.saving > 0 && (
                <span className="num shrink-0 text-right text-[13px] font-extrabold text-primary">
                  −{formatVND(v.saving)}
                  <span className="sr-only"> (mở trang ưu đãi MoMo, tab mới)</span>
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
      {vouchers.some((v) => v.sample) && !compact && (
        <p className="mt-1.5 text-[11.5px] leading-snug text-body">Ưu đãi minh hoạ để thử tính năng, chưa lấy từ chương trình khuyến mãi thật của MoMo.</p>
      )}
    </section>
  );
}
