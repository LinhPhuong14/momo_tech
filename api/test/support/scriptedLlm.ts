import { LlmGateway } from '../../src/llm/gateway';
import type { LlmRequest, LlmResult, LlmToolCall } from '../../src/llm/types';

export type Turn = { text?: string; calls?: Omit<LlmToolCall, 'id'>[] } | Error | (() => Promise<never>);

/** Gateway giả theo kịch bản: mỗi lần complete() trả lượt kế tiếp; ghi lại request để kiểm. */
export function scripted(turns: Turn[]) {
  const g = new LlmGateway({ LLM_PROVIDER: 'mock', LLM_MODEL_FAST: 'f', LLM_MODEL_SMART: 's', LLM_TIMEOUT_MS: 1000 });
  const requests: LlmRequest[] = [];
  Object.defineProperty(g, 'providerName', { get: () => 'fake' });
  g.complete = async (req: LlmRequest): Promise<LlmResult> => {
    requests.push(structuredClone({ ...req, mock: undefined }) as unknown as LlmRequest);
    const t = turns.shift();
    if (!t) throw new Error('kịch bản hết lượt');
    if (t instanceof Error) throw t;
    if (typeof t === 'function') return t();
    const toolCalls = t.calls?.map((c, i) => ({ ...c, id: `call_${requests.length}_${i}` }));
    return { text: t.text ?? '', provider: 'fake', model: 's', latencyMs: 1, inputTokens: 1, outputTokens: 1, ...(toolCalls ? { toolCalls } : {}) };
  };
  return { llm: g, requests };
}
