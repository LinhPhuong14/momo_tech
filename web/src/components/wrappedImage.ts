import type { WrappedShare } from '@app/shared';

/**
 * Ảnh chia sẻ tổng kết tháng, vẽ bằng canvas thuần (không thêm thư viện). Chỉ dùng `WrappedShare`: phần trăm và số đếm,
 * không có số tiền tuyệt đối, tên người hay merchant.
 */
const W = 1080;
const H = 1350;

export async function renderWrappedImage(s: WrappedShare): Promise<Blob> {
  await document.fonts?.ready;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;

  // Nền: cùng công thức với .band
  const lin = g.createLinearGradient(0, 0, W * 0.45, H);
  lin.addColorStop(0, '#B5006D');
  lin.addColorStop(0.48, '#A50064');
  lin.addColorStop(1, '#6B0040');
  g.fillStyle = lin;
  g.fillRect(0, 0, W, H);
  glow(g, W, 0, W * 0.9, 'rgba(240,58,160,0.55)');
  glow(g, 0, H, W * 0.75, 'rgba(255,193,77,0.22)');

  const [y, m] = s.month.split('-');
  const font = (w: number, px: number) => `${w} ${px}px Manrope, system-ui, sans-serif`;
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  g.font = font(600, 40);
  g.globalAlpha = 0.8;
  g.fillText(`Tổng kết tháng ${Number(m)}/${y}`, 90, 150);
  g.globalAlpha = 1;
  g.font = font(800, 84);
  g.fillText('Tháng của tôi', 90, 250);
  g.fillText('với Ví Nhỏ', 90, 345);

  const rows: [string, string][] = [];
  if (s.top_category) rows.push([`${s.top_category.pct}%`, `chi tiêu dành cho ${s.top_category.label}`]);
  rows.push([`${s.longest_streak} ngày`, 'chuỗi dài nhất chi trong mục tiêu']);
  if (s.reallocations > 0) rows.push([`${s.reallocations} lần`, 'cân lại ngân sách thay vì để vượt']);
  if (s.change_pct !== null) rows.push([`${s.change_pct > 0 ? '+' : ''}${s.change_pct}%`, 'chi hằng ngày so với tháng trước']);
  if (s.biggest_day_ratio !== null && s.biggest_day_ratio > 1) rows.push([`×${String(s.biggest_day_ratio).replace('.', ',')}`, 'ngày chi lớn nhất so với ngày thường']);

  const top = 470;
  const rowH = 190;
  rows.slice(0, 4).forEach(([value, label], i) => {
    const ry = top + i * rowH;
    g.fillStyle = 'rgba(255,255,255,0.12)';
    round(g, 90, ry, W - 180, rowH - 30, 36);
    g.fill();
    g.fillStyle = '#FFC14D';
    g.font = font(800, 72);
    g.fillText(value, 140, ry + 102);
    const vw = g.measureText(value).width;
    g.fillStyle = '#fff';
    g.font = font(600, 36);
    wrap(g, label, 140 + vw + 36, ry + 72, W - 180 - (vw + 36) - 90, 44);
  });

  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.font = font(600, 32);
  g.fillText('Ví Nhỏ · trợ lý ngân sách theo danh mục', 90, H - 90);

  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}

/** Chia sẻ qua Web Share nếu được, không thì tải về. Trả 'shared' | 'downloaded' | 'cancelled'. */
export async function shareWrapped(s: WrappedShare): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await renderWrappedImage(s);
  const file = new File([blob], `vi-nho-tong-ket-${s.month}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Tổng kết tháng với Ví Nhỏ' });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

function glow(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const rg = g.createRadialGradient(x, y, 0, x, y, r);
  rg.addColorStop(0, color);
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, W, H);
}

function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number) {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > max && line) {
      g.fillText(line, x, yy);
      line = w;
      yy += lh;
    } else line = test;
  }
  g.fillText(line, x, yy);
}
