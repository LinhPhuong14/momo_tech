import type { Express } from 'express';
import { bootstrap } from './src/bootstrap';

/**
 * Entry cho Vercel (framework express). Vercel chọn file đầu tiên trong app / index / server / src/app / src/index /
 * src/server có import 'express'; file này đứng trước src/app.ts (chỉ export createApp, không có app để phục vụ).
 * Export app, không listen. Chạy thường (Render, Docker, dev) vẫn dùng src/index.ts.
 */
const app: Express = bootstrap().app;
export default app;
