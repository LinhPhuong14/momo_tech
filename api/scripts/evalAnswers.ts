/**
 * L3 (T32): kiểm câu trả lời tài chính của /api/chat trên demo1.
 *   npm run eval:answers                        # theo LLM_PROVIDER trong .env (mock = câu mẫu)
 *   LLM_PROVIDER=openai npm run eval:answers    # đo LLM thật
 *
 * Mỗi câu chạy ở 2 trạng thái: "base" (seed demo1, Ăn uống 88%) và "over" (sau khi thêm 390.000đ
 * ăn uống như cảnh A → vượt 150.000đ), mỗi câu một phiên riêng.
 * Ghi usedLlm, guardBlocked, số từ, độ trễ; kiểm lại độc lập rằng không có số tiền lạ nào lọt ra.
 * Đạt khi: 0 số lọt, mọi câu ≤ 80 từ, không chữ "AI", và (provider thật) tỉ lệ bị chặn ≤ 10%.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { allowedAmounts, buildFinanceContext } from '../src/chat/context';
import { handleChat } from '../src/chat/orchestrator';
import { SessionStore } from '../src/chat/session';
import { loadConfig } from '../src/config';
import { MemoryRepo } from '../src/data/memoryRepo';
import { MAX_WORDS } from '../src/llm/answer';
import { LlmGateway } from '../src/llm/gateway';
import { checkNumbers } from '../src/llm/numberGuard';
import { PROMPT_VERSION } from '../src/llm/prompts';
import { parseMoney } from '../src/lib/money';
import { todayVN } from '../src/lib/time';

const USER = 'u_demo1';
const cfg = loadConfig();
const llm = new LlmGateway(cfg);
const cases: { text: string }[] = readFileSync(new URL('../eval/answers.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

async function makeRepo(state: 'base' | 'over'): Promise<MemoryRepo> {
  const repo = new MemoryRepo();
  if (state === 'over') {
    await repo.addTransaction({ userId: USER, amount: 390_000, category: 'food', merchant: null, date: todayVN(), description: 'eval cảnh A', isIncome: false });
  }
  return repo;
}

interface Row {
  state: string;
  text: string;
  intent: string;
  usedLlm: boolean;
  guardBlocked: boolean;
  words: number;
  ms: number;
  leaked: number[];
  saysAI: boolean;
  reply: string;
}

const rows: Row[] = [];
for (const state of ['base', 'over'] as const) {
  const repo = await makeRepo(state);
  const sessions = new SessionStore();
  const ctx = await buildFinanceContext(repo, USER);
  for (const [i, c] of cases.entries()) {
    const t0 = Date.now();
    const r = await handleChat({ repo, llm, sessions }, USER, `eval-${state}-${i}`, c.text);
    const ms = Date.now() - t0;
    const userAmount = parseMoney(c.text);
    const leak = checkNumbers(r.reply, allowedAmounts(ctx, userAmount ? [userAmount] : []));
    rows.push({
      state,
      text: c.text,
      intent: r.intent,
      usedLlm: r.debug?.usedLlm === true,
      guardBlocked: r.debug?.guardBlocked === true,
      words: r.reply.trim().split(/\s+/).length,
      ms,
      leaked: leak.unknown,
      saysAI: /\bAI\b/.test(r.reply),
      reply: r.reply,
    });
  }
}

const fin = rows.filter((r) => r.intent === 'financial_query');
const blocked = fin.filter((r) => r.guardBlocked).length;
const blockRate = fin.length ? blocked / fin.length : 0;
const leaks = rows.filter((r) => r.leaked.length > 0);
const tooLong = rows.filter((r) => r.words > MAX_WORDS);
const ai = rows.filter((r) => r.saysAI);
const notFin = rows.filter((r) => r.intent !== 'financial_query');
const lat = rows.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => lat[Math.min(lat.length - 1, Math.ceil(lat.length * p) - 1)] ?? 0;

console.log(`provider=${llm.providerName} model=${llm.modelFor('smart')} prompt=${PROMPT_VERSION} n=${rows.length}`);
if (llm.usage.fallbacks > 0) console.log(`⚠ ${llm.usage.fallbacks}/${llm.usage.calls} lần gọi chạy bằng provider dự phòng, số đo bị trộn`);
for (const r of rows) {
  const flags = [
    r.usedLlm ? 'llm' : 'tpl',
    r.guardBlocked ? 'BLOCKED' : '',
    r.leaked.length ? `LEAK ${r.leaked.join(',')}` : '',
    r.words > MAX_WORDS ? `LONG ${r.words}w` : '',
    r.saysAI ? 'AI' : '',
    r.intent !== 'financial_query' ? `intent=${r.intent}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  console.log(`[${r.state}] ${String(r.ms).padStart(5)}ms ${String(r.words).padStart(3)}w ${flags.padEnd(14)} "${r.text}"\n        → ${r.reply}`);
}
console.log(
  `\nusedLlm: ${fin.filter((r) => r.usedLlm).length}/${fin.length} | bị chặn: ${blocked}/${fin.length} (${(blockRate * 100).toFixed(1)}%)` +
    ` | số lọt: ${leaks.length} | > ${MAX_WORDS} từ: ${tooLong.length} | chữ "AI": ${ai.length}` +
    ` | không phải financial_query: ${notFin.length} | p50: ${pct(0.5)} ms | p95: ${pct(0.95)} ms`,
);

mkdirSync(new URL('../eval/results/', import.meta.url), { recursive: true });
writeFileSync(
  new URL(`../eval/results/answers-${llm.providerName}-${Date.now()}.json`, import.meta.url),
  JSON.stringify({ provider: llm.providerName, model: llm.modelFor('smart'), fallbacks: llm.usage.fallbacks, prompt: PROMPT_VERSION, blockRate, rows }, null, 2),
);

const pass = leaks.length === 0 && tooLong.length === 0 && ai.length === 0 && blockRate <= 0.1;
process.exit(pass ? 0 : 1);
