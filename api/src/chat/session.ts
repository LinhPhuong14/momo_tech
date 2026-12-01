import { CHAT_MAX_TURNS } from '@app/shared';
import { CHAT_SESSION_TTL_MS, type ChatSessionRepo, type ChatSessionRow } from '../data/types';
import type { LlmMessage } from '../llm/types';

export interface Session {
  readonly userId: string;
  readonly sessionId: string;
  turns: number;
  history: LlmMessage[];
  updatedAt: number;
}

/** Số tin (user + assistant) giữ lại; agent chỉ đọc 6 tin cuối. */
const MAX_HISTORY = 12;

/** Kho phiên trong RAM của tiến trình: dùng khi không truyền repo (test, script). */
class ProcessSessions implements ChatSessionRepo {
  private map = new Map<string, ChatSessionRow>();

  async getChatSession(userId: string, sessionId: string) {
    const r = this.map.get(`${userId}|${sessionId}`);
    return r && Date.parse(r.updatedAt) > Date.now() - CHAT_SESSION_TTL_MS ? r : null;
  }

  async saveChatSession(row: ChatSessionRow) {
    const cutoff = Date.now() - CHAT_SESSION_TTL_MS;
    for (const [k, v] of this.map) if (Date.parse(v.updatedAt) <= cutoff) this.map.delete(k);
    this.map.set(`${row.userId}|${row.sessionId}`, row);
  }
}

/**
 * Phiên chat (lịch sử ngắn + số lượt), đọc và ghi qua repo mỗi lượt. Trên serverless (Vercel) hai tin liên tiếp có thể
 * chạy ở hai instance khác nhau, nên phiên không được chỉ nằm trong RAM: mất lịch sử thì lượt nối tiếp ("tại sao?",
 * "còn giải trí thì sao?"), cách xưng hô và giới hạn 20 tin đều sai.
 */
export class SessionStore {
  private readonly repo: ChatSessionRepo;

  constructor(
    repo?: ChatSessionRepo,
    private maxTurns = CHAT_MAX_TURNS,
  ) {
    this.repo = repo ?? new ProcessSessions();
  }

  async get(userId: string, sessionId: string): Promise<Session> {
    const r = await this.repo.getChatSession(userId, sessionId);
    return {
      userId,
      sessionId,
      turns: r?.turns ?? 0,
      history: (r?.history ?? []).map((m) => ({ role: m.role, content: m.content })),
      updatedAt: r ? Date.parse(r.updatedAt) : Date.now(),
    };
  }

  isFull(s: Session): boolean {
    return s.turns >= this.maxTurns;
  }

  /** Ghi một lượt hỏi đáp và tính vào giới hạn tin của phiên. */
  async record(s: Session, user: string, assistant: string): Promise<void> {
    s.turns += 1;
    await this.note(s, user, assistant);
  }

  /** Ghi vào lịch sử mà không tính lượt (ví dụ người dùng bấm Xác nhận trên thẻ). */
  async note(s: Session, user: string, assistant: string): Promise<void> {
    s.history.push({ role: 'user', content: user }, { role: 'assistant', content: assistant });
    if (s.history.length > MAX_HISTORY) s.history.splice(0, s.history.length - MAX_HISTORY);
    s.updatedAt = Date.now();
    await this.repo.saveChatSession({
      userId: s.userId,
      sessionId: s.sessionId,
      turns: s.turns,
      history: s.history.flatMap((m) => (m.role === 'user' || m.role === 'assistant' ? [{ role: m.role, content: m.content }] : [])),
      updatedAt: new Date(s.updatedAt).toISOString(),
    });
  }
}
