import { PgRepo } from '../src/db/pgRepo';

/**
 * Idempotent: chạy bao nhiêu lần cũng ra cùng dữ liệu demo1/demo2 (ngày tính theo hôm nay).
 *   npm run db:seed -w api                 # nạp lại (ghi đè) demo1, demo2
 *   npm run db:seed -w api -- --if-missing # chỉ nạp tài khoản chưa có (dùng khi khởi động trên Render)
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Cần DATABASE_URL');
const ifMissing = process.argv.includes('--if-missing');
const repo = new PgRepo(url);
for (const t of ['demo1', 'demo2'] as const) {
  const id = `u_${t}`;
  if (ifMissing && (await repo.getUser(id))) {
    console.log(`· seed ${t}: đã có, bỏ qua`);
    continue;
  }
  await repo.loadSeed(t, id);
  console.log(`✓ seed ${t}`);
}
await repo.close();
