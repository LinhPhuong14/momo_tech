import Anthropic from '@anthropic-ai/sdk';
import type { LlmProvider, LlmRequest } from '../types';

export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic';
  private client: Anthropic;

  constructor(
    apiKey: string,
    timeoutMs: number,
    private sendTemperature = true,
  ) {
    this.client = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 1 });
  }

  async complete(model: string, req: LlmRequest) {
    const system = req.json
      ? `${req.system}\n\nChỉ trả về đúng 1 object JSON hợp lệ, không có chữ nào khác ngoài JSON.`
      : req.system;
    const res = await this.client.messages.create({
      model,
      system,
      messages: req.messages,
      max_tokens: req.maxTokens ?? 300,
      ...(this.sendTemperature && req.temperature !== undefined ? { temperature: req.temperature } : {}),
    });
    const text = res.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
      .trim();
    return {
      text,
      inputTokens: res.usage?.input_tokens ?? null,
      outputTokens: res.usage?.output_tokens ?? null,
    };
  }
}
