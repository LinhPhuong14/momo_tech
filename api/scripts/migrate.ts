import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PgRepo } from '../src/db/pgRepo';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Cần DATABASE_URL');
const repo = new PgRepo(url);
await migrate(repo.db, { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
console.log('✓ migrate xong');
await repo.close();
