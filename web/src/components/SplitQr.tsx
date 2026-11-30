import { useMemo } from 'react';
import { renderSVG } from 'uqr';

/**
 * Vẽ mã VietQR (chuỗi do API dựng) thành SVG ngay trên máy, không gọi dịch vụ ngoài. Nền trắng, mô-đun gần đen để
 * camera ngân hàng nào cũng đọc được; viền trắng 2 ô theo khuyến nghị.
 */
export function SplitQr({ payload, size = 220, label }: { payload: string; size?: number; label: string }) {
  const svg = useMemo(() => renderSVG(payload, { ecc: 'M', border: 2, blackColor: '#1A0612', whiteColor: '#FFFFFF' }), [payload]);
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-hidden rounded-well bg-white p-1 ring-1 ring-line [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
