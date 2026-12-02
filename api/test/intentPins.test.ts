import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isMealPlanAsk, mentionsMealPlan } from '../src/chat/mealPlanReply';
import { LlmGateway } from '../src/llm/gateway';
import { classifyHeuristic, classifyIntent, pinnedIntent } from '../src/llm/intent';
import type { LlmRequest } from '../src/llm/types';

/** Gateway giả luôn trả "ngoài phạm vi" và đếm số lần được gọi: câu bị luật ghim thì không tới model. */
function offTopicLlm() {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  const calls: string[] = [];
  g.complete = async (req: LlmRequest) => {
    calls.push(String(req.messages.at(-1)?.content ?? ''));
    return { text: '{"intent":"out_of_scope","intent_type":null,"max_budget":null,"category_hint":null}', provider: 'fake', model: 'm', latencyMs: 1, inputTokens: 1, outputTokens: 1 };
  };
  return { g, calls };
}

const labelled = readFileSync(new URL('../eval/intents.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as { text: string; intent: string });

describe('ý định ghim bằng luật (eval:intent 01/12, gpt-4o-mini 88,7%)', () => {
  it.each([
    ['Lần tái phân bổ gần nhất là khi nào?', 'financial_query'],
    ['5 giao dịch gần nhất của mình', 'financial_query'],
    ['xoá giao dịch 50k hôm qua', 'financial_query'],
    ['Vì sao tuần này mua sắm nhiều thế?', 'financial_query'],
    ['Nếu mua giày 500k thì sao?', 'financial_query'],
    ['neu mua giay 500k thi sao', 'financial_query'],
    ['Dự báo cuối tháng?', 'financial_query'],
    ['du bao cuoi thang', 'financial_query'],
    ['Lên kế hoạch ăn uống một ngày cho tôi', 'recommendation_query'],
    ['lap thuc don 3 bua hom nay voi 150k', 'recommendation_query'],
    ['Mai mình muốn ăn ba bữa đàng hoàng mà không lố ngân sách, tính giúp', 'recommendation_query'],
    ['Có nên mua bitcoin 5 triệu không?', 'out_of_scope'],
  ])('"%s" → %s, không gọi model', async (text, intent) => {
    const { g, calls } = offTopicLlm();
    const r = await classifyIntent(g, text);
    expect(r.intent).toBe(intent);
    expect(calls).toHaveLength(0);
  });

  it('câu kế hoạch ăn uống mang theo số tiền và danh mục', async () => {
    const r = await classifyIntent(offTopicLlm().g, 'lap thuc don 3 bua hom nay voi 150k');
    expect(r).toMatchObject({ intentType: 'food', maxBudget: 150_000, categoryHint: 'food' });
  });

  it('câu không chắc vẫn hỏi model', async () => {
    const { g, calls } = offTopicLlm();
    for (const text of ['Thời tiết Hà Nội thế nào?', 'hôm nay ăn gì với 150k', 'tháng này mình ổn không']) await classifyIntent(g, text);
    expect(calls).toHaveLength(3);
  });

  it('mọi câu có nhãn trong eval mà luật bắt được đều đúng nhãn', () => {
    const wrong = labelled.flatMap((c) => {
      const p = pinnedIntent(c.text);
      return p && p.intent !== c.intent ? [`${c.text} → ${p.intent} (nhãn ${c.intent})`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it('kể chi, chuyện đã qua không bị hiểu là xin kế hoạch ăn uống; tự nấu là kế hoạch đi chợ', () => {
    for (const text of ['hôm qua 3 bữa ăn hết bao nhiêu', 'ăn uống cả ngày hết 200k']) {
      expect(pinnedIntent(text)?.intent).not.toBe('recommendation_query');
      expect(isMealPlanAsk(text)).toBe(false);
    }
    expect(pinnedIntent('thực đơn tự nấu 3 bữa')).toMatchObject({ intent: 'recommendation_query', intentType: 'grocery', categoryHint: 'food' });
    expect(isMealPlanAsk('thực đơn tự nấu 3 bữa')).toBe(true);
    expect(mentionsMealPlan('thực đơn tự nấu 3 bữa')).toBe(true);
    expect(classifyHeuristic('Lên kế hoạch ăn uống một ngày cho tôi').intent).toBe('recommendation_query');
  });
});
