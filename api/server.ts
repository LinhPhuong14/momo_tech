import express, { type Express } from 'express';
import { ZodError } from 'zod';
import { bootstrap } from './src/bootstrap';

/**
 * Entry cho Vercel (framework express). Vercel chọn file đầu tiên trong app / index / server / src/app / src/index /
 * src/server có import 'express'; file này đứng trước src/app.ts (chỉ export createApp, không có app để phục vụ).
 * Export app, không listen. Chạy thường (Render, Docker, dev) vẫn dùng src/index.ts.
 */

// TẠM THỜI (debug deploy): env sai thì không crash im lặng mà ghi lỗi vào Runtime Logs và trả JSON 500 nêu tên biến
// sai. Chỉ lộ tên biến và lý do, không lộ giá trị. Xoá khối này khi deploy đã ổn định.
function configErrorApp(err: unknown): Express {
  const issues =
    err instanceof ZodError
      ? err.issues.map((i) => `${i.path.join('.') || '(env)'}: ${i.message}`)
      : [err instanceof Error ? err.message : String(err)];
  console.error('[startup] Không khởi động được API:', issues.join(' | '));
  if (err instanceof Error && err.stack) console.error(err.stack);
  const app = express();
  app.use((_req, res) => {
    res.status(500).json({ error: { code: 'config_error', message: 'API chưa cấu hình đúng biến môi trường', issues } });
  });
  return app;
}

let app: Express;
try {
  app = bootstrap().app;
} catch (err) {
  app = configErrorApp(err);
}

export default app;
