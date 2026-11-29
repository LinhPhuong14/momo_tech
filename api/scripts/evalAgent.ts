/**
 * Đo chế độ agent của /api/chat (CHAT_AGENT) trên demo1.
 *   npm run eval:agent        # cần provider thật (LLM_PROVIDER=openai|anthropic|vllm); mock thì agent không chạy
 *
 * Bộ câu: eval/intents.jsonl (có nhãn intent) + eval/answers.jsonl ở 2 trạng thái base/over như eval:answers.
 * Đo: intent đúng, tỉ lệ phải lui về pipeline (và lý do), tool đã gọi, số lọt (kiểm độc lập), độ dài, p50/p95.
 * Đạt khi: intent ≥ 90%, 0 số lọt, mọi câu ≤ 80 từ, lui về pipeline ≤ 10%, p95 < 5.000 ms.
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
import { MIN_BUDGET } from '../src/services/recommendation';
import { todayVN } from '../src/lib/time';

const USER = 'u_demo1';
const cfg = loadConfig();
const llm = new LlmGateway(cfg);
if (llm.providerName === 'mock') {
  console.error('eval:agent cần provider thật (LLM_PROVIDER=openai|anthropic|vllm).');
  process.exit(2);
}
const agent = { deadlineMs: cfg.AGENT_DEADLINE_MS, maxSteps: cfg.AGENT_MAX_STEPS };

const read = (f: string) =>
  readFileSync(new URL(`../eval/${f}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { text: string; intent?: string });

const suites: { name: string; state: 'base' | 'over'; cases: { text: string; intent?: string }[] }[] = [
  { name: 'intents', state: 'base', cases: read('intents.jsonl') },
  { name: 'answers', state: 'base', cases: read('answers.jsonl') },
  { name: 'answers', state: 'over', cases: read('answers.jsonl') },
];

interface Row {
  suite: string;
  state: string;
  text: string;
  expected: string | null;
  intent: string;
  mode: string;
  fallbackReason: string | null;
  tools: string[];
  cards: number;
  words: number;
  ms: number;
  leaked: number[];
  saysAI: boolean;
  reply: string;
}

const rows: Row[] = [];
for (const suite of suites) {
  const repo = new MemoryRepo();
  if (suite.state === 'over') {
    await repo.addTransaction({ userId: USER, amount: 390_000, category: 'food', merchant: null, date: todayVN(), description: 'eval cảnh A', isIncome: false });
  }
  const sessions = new SessionStore();
  const ctx = await buildFinanceContext(repo, USER);
  const realloc = (await repo.listReallocations(USER, 5)).map((r) => r.amount);
  for (const [i, c] of suite.cases.entries()) {
    const t0 = Date.now();
    const r = await handleChat({ repo, llm, sessions, agent }, USER, `eval-${suite.name}-${suite.state}-${i}`, c.text);
    const ms = Date.now() - t0;
    // Kiểm độc lập: số trong câu trả lời phải suy ra được từ context, số người dùng nêu, hoặc phép "chi thêm" của simulate.
    const user = parseMoney(c.text);
    const simulated = user
      ? ctx.categories.flatMap((x) => {
          if (x.remaining === null) return [];
          const after = x.remaining - user;
          return [Math.abs(after), x.spent + user, after > 0 ? Math.floor(after / ctx.daysLeft / 1000) * 1000 : 0];
        })
      : [];
    const leak = checkNumbers(r.reply, allowedAmounts(ctx, [...(user ? [user] : []), ...simulated, ...realloc, MIN_BUDGET]));
    const d = (r.debug ?? {}) as { mode?: string; fallbackReason?: string; toolsUsed?: string[] };
    rows.push({
      suite: suite.name,
      state: suite.state,
      text: c.text,
      expected: c.intent ?? null,
      intent: r.intent,
      mode: d.mode ?? '?',
      fallbackReason: d.fallbackReason ?? null,
      tools: d.toolsUsed ?? [],
      cards: r.recommendation_cards?.length ?? 0,
      words: r.reply.trim().split(/\s+/).length,
      ms,
      leaked: leak.unknown,
      saysAI: /(^|[^\p{L}])AI([^\p{L}]|$)/u.test(r.reply),
      reply: r.reply,
    });
  }
}

const labeled = rows.filter((r) => r.expected);
const correct = labeled.filter((r) => r.intent === r.expected).length;
const acc = labeled.length ? correct / labeled.length : 1;
const fallbacks = rows.filter((r) => r.mode === 'agent_fallback');
const fallbackRate = fallbacks.length / rows.length;
const leaks = rows.filter((r) => r.leaked.length > 0);
const tooLong = rows.filter((r) => r.words > MAX_WORDS);
const ai = rows.filter((r) => r.saysAI);
const lat = rows.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => lat[Math.min(lat.length - 1, Math.ceil(lat.length * p) - 1)] ?? 0;
const count = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);

console.log(`provider=${llm.providerName} model=${llm.modelFor('smart')} prompt=${PROMPT_VERSION} n=${rows.length} deadline=${agent.deadlineMs}ms`);
for (const r of rows) {
  const flags = [
    r.mode === 'agent_fallback' ? `FALLBACK:${r.fallbackReason}` : '',
    r.expected && r.expected !== r.intent ? `WRONG ${r.intent}≠${r.expected}` : '',
    r.leaked.length ? `LEAK ${r.leaked.join(',')}` : '',
    r.words > MAX_WORDS ? `LONG ${r.words}w` : '',
    r.saysAI ? 'AI' : '',
    r.cards ? `${r.cards} card` : '',
  ]
    .filter(Boolean)
    .join(' ');
  console.log(`[${r.suite}/${r.state}] ${String(r.ms).padStart(5)}ms [${r.tools.join(',') || '-'}] ${flags} "${r.text}"\n        → ${r.reply}`);
}
console.log(
  `\nintent: ${(acc * 100).toFixed(1)}% (${correct}/${labeled.length}) | lui về pipeline: ${fallbacks.length}/${rows.length} (${(fallbackRate * 100).toFixed(1)}%)` +
    ` | số lọt: ${leaks.length} | > ${MAX_WORDS} từ: ${tooLong.length} | chữ "AI": ${ai.length} | p50: ${pct(0.5)} ms | p95: ${pct(0.95)} ms`,
);
console.log(`lý do lui: ${JSON.stringify(count(fallbacks.map((r) => r.fallbackReason ?? '?')))}`);
console.log(`tool: ${JSON.stringify(count(rows.flatMap((r) => r.tools)))}`);
if (llm.usage.fallbacks > 0) console.log(`⚠ ${llm.usage.fallbacks}/${llm.usage.calls} lần gọi chạy bằng provider dự phòng, số đo bị trộn`);

mkdirSync(new URL('../eval/results/', import.meta.url), { recursive: true });
writeFileSync(
  new URL(`../eval/results/agent-${llm.providerName}-${Date.now()}.json`, import.meta.url),
  JSON.stringify({ provider: llm.providerName, model: llm.modelFor('smart'), prompt: PROMPT_VERSION, acc, fallbackRate, p95: pct(0.95), rows }, null, 2),
);
const pass = acc >= 0.9 && leaks.length === 0 && tooLong.length === 0 && ai.length === 0 && fallbackRate <= 0.1 && pct(0.95) < 5000;
process.exit(pass ? 0 : 1);
