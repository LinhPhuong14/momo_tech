/**
 * Đo "ghi chi bằng lời" trên eval/capture.jsonl (51 câu tiếng Việt: viết tắt k/tr/củ, không dấu, nhiều khoản, ngày).
 *   npm run eval:capture                       # mock = chỉ bộ tách tất định
 *   LLM_PROVIDER=openai npm run eval:capture   # bộ tách + LLM khi bộ tách thiếu khoản
 * Một câu đạt khi đúng số khoản và từng khoản đúng số tiền, danh mục, ngày. Ngưỡng: ≥ 90% câu đạt, số tiền 100%.
 * Hôm nay cố định 2026-11-30 (thứ hai) để ngày tương đối ổn định.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { LlmGateway } from '../src/llm/gateway';
import { addDays } from '../src/lib/time';
import { parseCapture } from '../src/services/capture';

interface Case {
  text: string;
  items: { amount: number; category: string; date: number }[];
}

const TODAY = '2026-11-30';
const CATS = [
  { key: 'food', label: 'Ăn uống' },
  { key: 'transport', label: 'Di chuyển' },
  { key: 'shopping', label: 'Mua sắm' },
  { key: 'entertainment', label: 'Giải trí' },
  { key: 'bills', label: 'Hóa đơn & Tiện ích' },
  { key: 'other', label: 'Khác' },
] as { key: 'food'; label: string }[];

const cfg = loadConfig();
const llm = new LlmGateway(cfg);
const cases: Case[] = readFileSync(new URL('../eval/capture.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

let ok = 0;
let amountItems = 0;
let amountOk = 0;
let catOk = 0;
let dateOk = 0;
const lat: number[] = [];
const fails: string[] = [];
const rows = [];
for (const c of cases) {
  const t0 = Date.now();
  const r = await parseCapture(c.text, { today: TODAY, periodStart: '2026-11-01', categories: CATS, history: [], llm });
  lat.push(Date.now() - t0);
  const got = r.items.map((i) => ({ amount: i.amount, category: i.category, date: i.date }));
  const want = c.items.map((i) => ({ amount: i.amount, category: i.category, date: addDays(TODAY, i.date) }));
  let pass = got.length === want.length;
  want.forEach((w, i) => {
    const g = got[i];
    amountItems++;
    if (g?.amount === w.amount) amountOk++;
    else pass = false;
    if (g?.category === w.category) catOk++;
    else pass = false;
    if (g?.date === w.date) dateOk++;
    else pass = false;
  });
  if (pass) ok++;
  else fails.push(`✗ "${c.text}" → ${JSON.stringify(got)} (cần ${JSON.stringify(want)})`);
  rows.push({ text: c.text, pass, source: r.source, got, want });
}
lat.sort((a, b) => a - b);
const p95 = lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)] ?? 0;
const pct = (a: number, b: number) => `${((a / Math.max(1, b)) * 100).toFixed(1)}%`;
console.log(`provider=${llm.providerName} n=${cases.length}`);
for (const f of fails) console.log(f);
console.log(`câu đạt: ${pct(ok, cases.length)} | số tiền: ${pct(amountOk, amountItems)} | danh mục: ${pct(catOk, amountItems)} | ngày: ${pct(dateOk, amountItems)} | p95: ${p95} ms`);
mkdirSync(new URL('../eval/results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../eval/results/capture-${llm.providerName}-${Date.now()}.json`, import.meta.url), JSON.stringify({ provider: llm.providerName, ok, n: cases.length, amountOk, catOk, dateOk, amountItems, p95, rows }, null, 2));
process.exit(ok / cases.length >= 0.9 && amountOk === amountItems ? 0 : 1);
