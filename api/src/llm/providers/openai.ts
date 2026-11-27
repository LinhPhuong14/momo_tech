import OpenAI from 'openai';
import type { LlmProvider, LlmRequest } from '../types';

export class OpenAIProvider implements LlmProvider {
  readonly name = 'openai';
  private client: OpenAI;

  constructor(
    apiKey: string,
    timeoutMs: number,
    private sendTemperature = true,
  ) {
    // SDK tự retry 429/5xx; giới hạn 1 lần để giữ p95 < 5s.
    this.client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 1 });
  }

  async complete(model: string, req: LlmRequest) {
    const res = await this.client.chat.completions.create({
      model,
      messages: [{ role: 'system', content: req.system }, ...req.messages],
      max_completion_tokens: req.maxTokens ?? 300,
      ...(this.sendTemperature && req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.json ? { response_format: { type: 'json_object' as const } } : {}),
    });
    return {
      text: res.choices[0]?.message?.content ?? '',
      inputTokens: res.usage?.prompt_tokens ?? null,
      outputTokens: res.usage?.completion_tokens ?? null,
    };
  }
}
