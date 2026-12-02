import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().default(8080),
  DATA_SOURCE: z.enum(['memory', 'postgres']).default('memory'),
  DATABASE_URL: z.string().optional(),
  /** Provider chính. vllm = server tự host tương thích OpenAI (chỉ để test, xem VLLM_*). */
  LLM_PROVIDER: z.enum(['mock', 'openai', 'anthropic', 'vllm']).default('mock'),
  /** Provider dự phòng khi provider chính lỗi/timeout. Dùng LLM_MODEL_FAST/SMART và key của chính nó. */
  LLM_FALLBACK: z.enum(['none', 'openai', 'anthropic']).default('none'),
  /** Sau một lần provider chính lỗi, bỏ qua nó trong khoảng này và gọi thẳng dự phòng. */
  LLM_FALLBACK_COOLDOWN_MS: z.coerce.number().int().min(0).default(60_000),
  VLLM_BASE_URL: z.string().url().optional(),
  VLLM_API_KEY: z.string().optional(),
  VLLM_MODEL_FAST: z.string().default('momo-llm'),
  VLLM_MODEL_SMART: z.string().default('momo-llm'),
  /** Ngắn hơn LLM_TIMEOUT_MS để còn thời gian gọi dự phòng mà vẫn giữ p95 < 5s. */
  VLLM_TIMEOUT_MS: z.coerce.number().default(3000),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_MODEL_FAST: z.string().default('gpt-4o-mini'),
  LLM_MODEL_SMART: z.string().default('gpt-4o'),
  LLM_TIMEOUT_MS: z.coerce.number().default(8000),
  /** true nếu model không nhận tham số temperature (một số model reasoning). */
  LLM_OMIT_TEMPERATURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** true = /api/chat dùng agent có tool (cần provider thật); lỗi/timeout → pipeline tất định. */
  CHAT_AGENT: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** Số tin chat mỗi giờ cho một IP (/chat và /chat/stream). Mặc định 300 cho giai đoạn thử nội bộ (Linh 02/12; trước là 30). */
  CHAT_RATE_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(300),
  /** Tổng thời gian tối đa cho vòng agent, để p95 /api/chat < 5s. */
  AGENT_DEADLINE_MS: z.coerce.number().int().min(500).default(4000),
  /** Số lượt gọi model tối đa trong một tin nhắn. */
  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(8).default(4),
  /**
   * true = chỉ gửi cho model các tool hợp với câu hỏi (agent/toolSelect.ts), câu chưa rõ thì vẫn gửi cả bộ.
   * false = luôn gửi cả bộ như trước. Đặt false nếu eval:agent cho thấy chọn tool kém đi.
   */
  AGENT_TOOL_SUBSET: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /** Tool get_exchange_rate (tỷ giá Vietcombank, dự phòng currency-api; cache 3 giờ). Cần mạng ra ngoài. */
  FX_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** Tool web_search: chỉ tìm trong WEB_SEARCH_DOMAINS (mặc định báo chính thống + cơ quan nhà nước). none = tắt. */
  WEB_SEARCH_PROVIDER: z.enum(['none', 'tavily', 'brave']).default('none'),
  WEB_SEARCH_API_KEY: z.string().optional(),
  /** "vnexpress.net=VnExpress,cafef.vn=CafeF"; bỏ trống = danh sách mặc định. */
  WEB_SEARCH_DOMAINS: z.string().optional(),
  /** true = bật đọc ảnh hoá đơn (POST /api/transactions/parse-receipt) bằng model tier smart; chỉ bật khi model nhận ảnh. */
  RECEIPT_VISION: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** true = /api/chat?debug=1 trả kèm mode/tool/lý do lui. Chỉ bật khi dev/eval: lộ tên tool và lý do chặn giúp người dò luật. */
  CHAT_DEBUG: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** Đọc câu trả lời bằng giọng tiếng Việt ở máy chủ (POST /api/tts). none = chỉ dùng giọng có sẵn của trình duyệt. */
  TTS_PROVIDER: z.enum(['none', 'google', 'openai']).default('none'),
  /** google: API key Cloud Text-to-Speech. openai: bỏ trống thì dùng OPENAI_API_KEY. */
  TTS_API_KEY: z.string().optional(),
  /** google: vi-VN-Neural2-A (mặc định), vi-VN-Neural2-D, vi-VN-Wavenet-A…; openai: nova (mặc định), alloy, shimmer… */
  TTS_VOICE: z.string().optional(),
  /** openai: gpt-4o-mini-tts (mặc định) hoặc tts-1. */
  TTS_MODEL: z.string().optional(),
  JWT_SECRET: z.string().min(16).default('dev-secret-dev-secret-dev-secret'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DEMO_MODE: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /** Số bản demo mỗi IP được tạo trong 10 phút (QC 30/11, DEMO-CLONE-RL); 0 = không giới hạn. */
  DEMO_CLONE_PER_10MIN: z.coerce.number().int().min(0).default(5),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = EnvSchema.parse(env);
  if (cfg.DATA_SOURCE === 'postgres' && !cfg.DATABASE_URL) {
    throw new Error('DATA_SOURCE=postgres cần DATABASE_URL');
  }
  for (const [key, value] of [
    ['LLM_PROVIDER', cfg.LLM_PROVIDER],
    ['LLM_FALLBACK', cfg.LLM_FALLBACK],
  ] as const) {
    if (value === 'openai' && !cfg.OPENAI_API_KEY) throw new Error(`${key}=openai cần OPENAI_API_KEY`);
    if (value === 'anthropic' && !cfg.ANTHROPIC_API_KEY) throw new Error(`${key}=anthropic cần ANTHROPIC_API_KEY`);
  }
  if (cfg.LLM_PROVIDER === 'vllm' && !cfg.VLLM_BASE_URL) {
    throw new Error('LLM_PROVIDER=vllm cần VLLM_BASE_URL');
  }
  if (cfg.LLM_FALLBACK !== 'none' && (cfg.LLM_PROVIDER === 'mock' || cfg.LLM_PROVIDER === cfg.LLM_FALLBACK)) {
    throw new Error(`LLM_FALLBACK=${cfg.LLM_FALLBACK} phải khác LLM_PROVIDER và LLM_PROVIDER không được là mock`);
  }
  if (cfg.WEB_SEARCH_PROVIDER !== 'none' && !cfg.WEB_SEARCH_API_KEY) {
    throw new Error(`WEB_SEARCH_PROVIDER=${cfg.WEB_SEARCH_PROVIDER} cần WEB_SEARCH_API_KEY`);
  }
  return cfg;
}
