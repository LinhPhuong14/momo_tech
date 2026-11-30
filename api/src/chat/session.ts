import { CHAT_MAX_TURNS } from '@app/shared';
import type { LlmMessage } from '../llm/types';

interface Session {
  turns: number;
  history: LlmMessage[];
  updatedAt: number;
}

const TTL_MS = 6 * 60 * 60 * 1000;

/** Phiên chat trong RAM (đủ cho demo; restart là mất, chấp nhận được). */
export class SessionStore {
  private map = new Map<string, Session>();

  constructor(private maxTurns = CHAT_MAX_TURNS) {}

  private key(userId: string, sessionId: string) {
    return `${userId}|${sessionId}`;
  }

  get(userId: string, sessionId: string): Session {
    this.gc();
    const k = this.key(userId, sessionId);
    let s = this.map.get(k);
    if (!s) {
      s = { turns: 0, history: [], updatedAt: Date.now() };
      this.map.set(k, s);
    }
    return s;
  }

  isFull(s: Session): boolean {
    return s.turns >= this.maxTurns;
  }

  record(s: Session, user: string, assistant: string): void {
    s.turns += 1;
    this.note(s, user, assistant);
  }

  /** Ghi vào lịch sử mà không tính lượt (ví dụ người dùng bấm Xác nhận trên thẻ). */
  note(s: Session, user: string, assistant: string): void {
    s.history.push({ role: 'user', content: user }, { role: 'assistant', content: assistant });
    if (s.history.length > 12) s.history.splice(0, s.history.length - 12);
    s.updatedAt = Date.now();
  }

  private gc() {
    const now = Date.now();
    for (const [k, s] of this.map) if (now - s.updatedAt > TTL_MS) this.map.delete(k);
  }
}
