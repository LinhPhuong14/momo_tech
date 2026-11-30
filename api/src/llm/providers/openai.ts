import OpenAI from 'openai';
import type { LlmMessage, LlmProvider, LlmRequest, LlmToolCall } from '../types';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export interface OpenAIProviderOptions {
  /** Tên hiện ở log và /api/health: 'openai' hoặc 'vllm'. */
  name?: string;
  /** Ghi rõ để SDK không tự đọc biến môi trường OPENAI_BASE_URL. */
  baseURL?: string;
  maxRetries?: number;
}

/** Dùng cho OpenAI và mọi server tương thích OpenAI (vLLM). */
export class OpenAIProvider implements LlmProvider {
  readonly name: string;
  private client: OpenAI;

  constructor(
    apiKey: string,
    timeoutMs: number,
    private sendTemperature = true,
    opts: OpenAIProviderOptions = {},
  ) {
    this.name = opts.name ?? 'openai';
    // SDK tự retry 429/5xx; mặc định giới hạn 1 lần để giữ p95 < 5s.
    this.client = new OpenAI({
      apiKey,
      baseURL: opts.baseURL ?? OPENAI_BASE_URL,
      timeout: timeoutMs,
      maxRetries: opts.maxRetries ?? 1,
    });
  }

  private params(model: string, req: LlmRequest) {
    return {
      model,
      messages: [{ role: 'system' as const, content: req.system }, ...req.messages.map(toOpenAIMessage)],
      max_completion_tokens: req.maxTokens ?? 300,
      ...(this.sendTemperature && req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.json ? { response_format: { type: 'json_object' as const } } : {}),
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              type: 'function' as const,
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
            tool_choice: req.toolChoice ?? ('auto' as const),
          }
        : {}),
    };
  }

  async stream(model: string, req: LlmRequest, onText: (delta: string) => void) {
    const s = await this.client.chat.completions.create({ ...this.params(model, req), stream: true, stream_options: { include_usage: true } });
    let text = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    const calls: { id: string; name: string; args: string }[] = [];
    for await (const chunk of s) {
      const d = chunk.choices[0]?.delta;
      if (d?.content) {
        text += d.content;
        onText(d.content);
      }
      for (const tc of d?.tool_calls ?? []) {
        const c = (calls[tc.index] ??= { id: '', name: '', args: '' });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name += tc.function.name;
        if (tc.function?.arguments) c.args += tc.function.arguments;
      }
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? null;
        outputTokens = chunk.usage.completion_tokens ?? null;
      }
    }
    const toolCalls: LlmToolCall[] = calls.filter(Boolean).map((c) => ({ id: c.id, name: c.name, arguments: safeParse(c.args) }));
    return { text, inputTokens, outputTokens, ...(toolCalls.length ? { toolCalls } : {}) };
  }

  async complete(model: string, req: LlmRequest) {
    const res = await this.client.chat.completions.create(this.params(model, req));
    const msg = res.choices[0]?.message;
    const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? []).flatMap((tc) =>
      tc.type === 'function' ? [{ id: tc.id, name: tc.function.name, arguments: safeParse(tc.function.arguments) }] : [],
    );
    return {
      text: msg?.content ?? '',
      inputTokens: res.usage?.prompt_tokens ?? null,
      outputTokens: res.usage?.completion_tokens ?? null,
      ...(toolCalls.length ? { toolCalls } : {}),
    };
  }
}

export function toOpenAIMessage(m: LlmMessage): OpenAI.Chat.ChatCompletionMessageParam {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function' as const,
        function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) },
      })),
    };
  }
  if (m.role === 'user' && m.images?.length) {
    return {
      role: 'user',
      content: [{ type: 'text', text: m.content }, ...m.images.map((url) => ({ type: 'image_url' as const, image_url: { url } }))],
    };
  }
  return { role: m.role, content: m.content };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return undefined;
  }
}
