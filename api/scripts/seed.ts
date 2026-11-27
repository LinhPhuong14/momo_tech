import { PgRepo } from '../src/db/pgRepo';

/** Idempotent: chạy bao nhiêu lần cũng ra cùng dữ liệu demo1/demo2 (ngày tính theo hôm nay). */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Cần DATABASE_URL');
const repo = new PgRepo(url);
for (const t of ['demo1', 'demo2'] as const) {
  await repo.loadSeed(t, `u_${t}`);
  console.log(`✓ seed ${t}`);
}
await repo.close();
