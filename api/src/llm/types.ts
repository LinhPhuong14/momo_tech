export type LlmTier = 'fast' | 'smart';

/** Tool mô tả theo JSON Schema; provider tự đổi sang định dạng của SDK. */
export interface LlmToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  /** Đã JSON.parse; undefined nếu model trả JSON hỏng. Luôn validate bằng zod trước khi chạy. */
  arguments: unknown;
}

export type LlmMessage =
  /** images: data URL base64 (đọc hoá đơn); chỉ gửi khi model hỗ trợ ảnh (RECEIPT_VISION). */
  | { role: 'user'; content: string; images?: string[] }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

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
  /** Tool model được phép gọi (agent). Không có → chat thường. */
  tools?: LlmToolSpec[];
  /** 'required': model buộc phải gọi ít nhất 1 tool (OpenAI/vLLM tool_choice=required, Anthropic {type:'any'}). Mặc định 'auto'. */
  toolChoice?: 'auto' | 'required';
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
  /** Tool model muốn gọi ở lượt này (rỗng/undefined = model trả lời xong). */
  toolCalls?: LlmToolCall[];
}

export interface LlmProvider {
  readonly name: string;
  complete(model: string, req: LlmRequest): Promise<Omit<LlmResult, 'provider' | 'model' | 'latencyMs'>>;
  /** Như complete nhưng gọi onText với từng đoạn chữ khi model sinh ra (tool call vẫn trả ở kết quả cuối). */
  stream?(model: string, req: LlmRequest, onText: (delta: string) => void): Promise<Omit<LlmResult, 'provider' | 'model' | 'latencyMs'>>;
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
