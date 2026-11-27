export type LlmTier = 'fast' | 'smart';

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  /** Nhãn để log/đo: 'intent' | 'answer' | 'explain' … */
  tag: string;
  tier: LlmTier;
  system: string;
  messages: LlmMessage[];
  /** Yêu cầu trả về 1 object JSON. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  /** Kết quả giả lập khi LLM_PROVIDER=mock (test/CI/offline). Bắt buộc để mọi đường đi test được. */
  mock: () => string;
}

export interface LlmResult {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface LlmProvider {
  readonly name: string;
  complete(model: string, req: LlmRequest): Promise<Omit<LlmResult, 'provider' | 'model' | 'latencyMs'>>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly code: 'timeout' | 'rate_limited' | 'provider_error' | 'bad_output',
    readonly cause?: unknown,
  ) {
    super(message);
  }
}
