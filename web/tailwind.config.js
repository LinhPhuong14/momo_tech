/** Palette MoMo theo spec 2.4 — dùng tên token, KHÔNG hard-code hex trong component. */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#A50064',
        accent: '#D4007A',
        page: '#F5F5F5',
        ink: '#333333',
        success: '#00B14F',
        warning: '#FFA500',
        danger: '#E53935',
        muted: '#757575',
        // Trung tính phái sinh từ primary (landing + demo)
        canvas: '#F7F4F6', // nền trang: trung tính ngả mận rất nhẹ, để magenta nổi lên thay vì chìm trong hồng
        heading: '#24091A', // tiêu đề, gần đen ngả mận
        body: '#5A4752', // chữ thân, 7:1 trên canvas
        line: '#ECE3E8', // viền panel
        well: '#F3EEF1', // panel lồng
        blush: '#FCE4F1', // nền nhấn nhẹ
        warnink: '#8F5600', // chữ trên nền warning (4.5:1)
        caution: '#F2661B', // ≥ 90%: cam đậm, khác hẳn màu thương hiệu
        cautionink: '#A63D00', // chữ/icon trên nền caution nhạt
        successink: '#08703A', // chữ trên nền success nhạt (4.5:1)
        dangerink: '#B3261E', // chữ trên nền danger nhạt (4.5:1)
        // Màu phụ lấy từ chính Ví (khoá vàng, thẻ bạc hà): tạo nhịp màu cạnh magenta, không mang nghĩa trạng thái
        gold: '#FFC14D',
        goldsoft: '#FFF3D6',
        goldink: '#7A4E00',
        mint: '#7FDDBF',
        mintsoft: '#E2F6EF',
        mintink: '#0B5E48',
        plum: '#6B0040', // đáy gradient của dải header
      },
      fontFamily: {
        sans: ['Manrope', 'system-ui', '-apple-system', 'Segoe UI', 'Arial', 'sans-serif'],
      },
      borderRadius: {
        panel: '20px',
        well: '12px',
      },
      boxShadow: {
        panel: '0 1px 2px rgba(36,9,26,0.05), 0 12px 32px -18px rgba(107,0,64,0.16)',
        lift: '0 2px 4px rgba(36,9,26,0.06), 0 24px 48px -20px rgba(165,0,100,0.32)',
        cta: '0 2px 6px rgba(165,0,100,0.25), 0 12px 24px -10px rgba(212,0,122,0.45)',
        phone: '0 4px 12px rgba(36,9,26,0.08), 0 40px 80px -30px rgba(165,0,100,0.35)',
      },
      maxWidth: { content: '1120px' },
    },
  },
  plugins: [],
};
