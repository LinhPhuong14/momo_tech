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
      },
    },
  },
  plugins: [],
};
