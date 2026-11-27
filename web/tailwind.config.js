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
        canvas: '#FBF6F9', // nền trang, ngả hồng rất nhẹ
        heading: '#24091A', // tiêu đề, gần đen ngả mận
        body: '#5A4752', // chữ thân, 7:1 trên canvas
        line: '#EEDDE7', // viền panel
        well: '#F8EEF4', // panel lồng
        blush: '#FCE4F1', // nền nhấn nhẹ
        warnink: '#8F5600', // chữ trên nền warning (4.5:1)
        caution: '#F2661B', // ≥ 90%: cam đậm, khác hẳn màu thương hiệu
        cautionink: '#A63D00', // chữ/icon trên nền caution nhạt
      },
      fontFamily: {
        sans: ['Manrope', 'system-ui', '-apple-system', 'Segoe UI', 'Arial', 'sans-serif'],
      },
      borderRadius: {
        panel: '20px',
        well: '12px',
      },
      boxShadow: {
        panel: '0 1px 2px rgba(36,9,26,0.04), 0 12px 32px -16px rgba(165,0,100,0.18)',
        lift: '0 2px 4px rgba(36,9,26,0.06), 0 24px 48px -20px rgba(165,0,100,0.32)',
        cta: '0 2px 6px rgba(165,0,100,0.25), 0 12px 24px -10px rgba(212,0,122,0.45)',
        phone: '0 4px 12px rgba(36,9,26,0.08), 0 40px 80px -30px rgba(165,0,100,0.35)',
      },
      maxWidth: { content: '1120px' },
    },
  },
  plugins: [],
};
