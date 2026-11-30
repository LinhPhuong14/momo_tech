import { defineConfig } from 'tsup';

export default defineConfig({
  // index: server thường (Render, Docker; listen PORT). app: entry cho Vercel (export default app); Vercel tìm app.js trước
  // trong thư mục output, nên khi Output Directory = dist nó chạy bản đã bundle sẵn @app/shared, không tự biên dịch TS.
  entry: { index: 'src/index.ts', app: 'server.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // Không tách chunk chung: mỗi entry tự chứa import 'express' (Vercel dò entry theo chuỗi này).
  splitting: false,
  // shared là TS thuần trong workspace → bundle thẳng vào dist
  noExternal: ['@app/shared'],
});
