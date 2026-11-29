/**
 * Đo intent classifier trên eval/intents.jsonl.
 *   npm run eval:intent                       # theo LLM_PROVIDER trong .env (mock = heuristic)
 *   LLM_PROVIDER=openai npm run eval:intent   # đo LLM thật
 * Ngưỡng đạt (T31): accuracy intent ≥ 90%, p95 latency ≤ 2.500 ms.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { LlmGateway } from '../src/llm/gateway';
import { classifyIntent } from '../src/llm/intent';
import { PROMPT_VERSION } from '../src/llm/prompts';

interface Case {
  text: string;
  intent: string;
  intent_type?: string;
  max_budget?: number;
  category_hint?: string;
}

const cfg = loadConfig();
const llm = new LlmGateway(cfg);
const cases: Case[] = readFileSync(new URL('../eval/intents.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const rows: { text: string; ok: boolean; slotsOk: boolean; got: unknown; ms: number }[] = [];
for (const c of cases) {
  const t0 = Date.now();
  const r = await classifyIntent(llm, c.text);
  const ms = Date.now() - t0;
  const ok = r.intent === c.intent;
  const slotsOk =
    ok &&
    (c.intent_type === undefined || r.intentType === c.intent_type) &&
    (c.max_budget === undefined || r.maxBudget === c.max_budget) &&
    (c.category_hint === undefined || r.categoryHint === c.category_hint);
  rows.push({ text: c.text, ok, slotsOk, got: r, ms });
}

const acc = rows.filter((r) => r.ok).length / rows.length;
const slotAcc = rows.filter((r) => r.slotsOk).length / rows.length;
const lat = rows.map((r) => r.ms).sort((a, b) => a - b);
const p95 = lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)] ?? 0;

console.log(`provider=${llm.providerName} model=${llm.modelFor('fast')} prompt=${PROMPT_VERSION}`);
if (llm.usage.fallbacks > 0) console.log(`⚠ ${llm.usage.fallbacks}/${llm.usage.calls} lần gọi chạy bằng provider dự phòng, số đo bị trộn`);
for (const r of rows.filter((x) => !x.slotsOk)) {
  console.log(`${r.ok ? '~ slot' : '✗ intent'}  "${r.text}" → ${JSON.stringify(r.got)}`);
}
console.log(`intent accuracy: ${(acc * 100).toFixed(1)}%  | intent+slot: ${(slotAcc * 100).toFixed(1)}%  | p95: ${p95} ms  | n=${rows.length}`);

mkdirSync(new URL('../eval/results/', import.meta.url), { recursive: true });
writeFileSync(
  new URL(`../eval/results/${llm.providerName}-${Date.now()}.json`, import.meta.url),
  JSON.stringify({ provider: llm.providerName, model: llm.modelFor('fast'), fallbacks: llm.usage.fallbacks, prompt: PROMPT_VERSION, acc, slotAcc, p95, rows }, null, 2),
);
process.exit(acc >= 0.9 ? 0 : 1);
