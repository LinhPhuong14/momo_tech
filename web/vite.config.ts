import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Dev: gọi /api/* → API local, khỏi lo CORS
    proxy: { '/api': 'http://localhost:8080' },
  },
});
