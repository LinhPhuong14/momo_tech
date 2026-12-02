import { describe, expect, it } from 'vitest';
import { voiceCommand } from '@app/shared';

describe('voiceCommand: lệnh nói ngắn trong chat', () => {
  it('"dừng" và biến thể: bỏ câu vừa nói', () => {
    for (const t of ['dừng', 'Dừng lại.', 'ngừng đi', 'không gửi', 'Ví dừng lại nhé', 'DỪNG!']) expect(voiceCommand(t), t).toBe('stop');
  });
  it('"nhắc lại" và biến thể: đọc lại câu trả lời', () => {
    for (const t of ['nhắc lại', 'Nói lại đi', 'đọc lại giúp mình', 'lặp lại lần nữa', 'Ví nhắc lại câu vừa rồi']) expect(voiceCommand(t), t).toBe('repeat');
  });
  it('câu thường, "thôi"/"huỷ" (huỷ thẻ đang chờ) và câu có lệnh ở giữa không phải lệnh', () => {
    for (const t of ['thôi', 'huỷ', 'cà phê 35 nghìn', 'dừng ghi khoản cà phê', 'nhắc lại giúp mình ngân sách ăn uống', '', 'dừng xe 10k'])
      expect(voiceCommand(t), t).toBeNull();
  });
});
