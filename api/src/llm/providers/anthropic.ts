import Anthropic from '@anthropic-ai/sdk';
import type { LlmMessage, LlmProvider, LlmRequest, LlmToolCall } from '../types';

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

  private params(model: string, req: LlmRequest) {
    const system = req.json
      ? `${req.system}\n\nChỉ trả về đúng 1 object JSON hợp lệ, không có chữ nào khác ngoài JSON.`
      : req.system;
    return {
      model,
      system,
      messages: toAnthropicMessages(req.messages),
      max_tokens: req.maxTokens ?? 300,
      ...(this.sendTemperature && req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.tools?.length
        ? {
            tools: req.tools.map(
              (t): Anthropic.Tool => ({
                name: t.name,
                description: t.description,
                input_schema: t.parameters as Anthropic.Tool.InputSchema,
              }),
            ),
            tool_choice: req.toolChoice === 'required' ? { type: 'any' as const } : { type: 'auto' as const },
          }
        : {}),
    };
  }

  async stream(model: string, req: LlmRequest, onText: (delta: string) => void) {
    const s = this.client.messages.stream(this.params(model, req));
    s.on('text', (t) => onText(t));
    return toResult(await s.finalMessage());
  }

  async complete(model: string, req: LlmRequest) {
    return toResult(await this.client.messages.create(this.params(model, req)));
  }
}

function toResult(res: Anthropic.Message) {
  const text = res.content
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
  const toolCalls: LlmToolCall[] = res.content.flatMap((b) =>
    b.type === 'tool_use' ? [{ id: b.id, name: b.name, arguments: b.input }] : [],
  );
  return {
    text,
    inputTokens: res.usage?.input_tokens ?? null,
    outputTokens: res.usage?.output_tokens ?? null,
    ...(toolCalls.length ? { toolCalls } : {}),
  };
}

/** Kết quả tool liên tiếp phải gom vào MỘT user message chứa các tool_result. */
export function toAnthropicMessages(messages: LlmMessage[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const block: Anthropic.ToolResultBlockParam = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      if (last?.role === 'user' && Array.isArray(last.content) && last.content.every((b) => b.type === 'tool_result')) {
        last.content.push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: [
          ...(m.content ? [{ type: 'text' as const, text: m.content }] : []),
          ...m.toolCalls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.arguments ?? {} })),
        ],
      });
    } else if (m.role === 'user' && m.images?.length) {
      out.push({
        role: 'user',
        content: [
          ...m.images.flatMap((url) => {
            const mm = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(url);
            return mm ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: mm[1] as 'image/jpeg', data: mm[2]! } }] : [];
          }),
          { type: 'text' as const, text: m.content },
        ],
      });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}
