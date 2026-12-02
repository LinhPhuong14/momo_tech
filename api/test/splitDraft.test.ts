import { describe, expect, it } from 'vitest';
import { routeMessage } from '../src/agent/router';
import { splitAsk, splitDraftOf } from '../src/chat/everyday';

describe('chia tiền từ chat: bản nháp cho màn Chia tiền nhóm', () => {
  it.each([
    ['chia tiền lẩu 4 người 1tr2', { title: 'Lẩu', total: 1_200_000, people: 4, names: [] }],
    ['Chia bill karaoke tối qua 6 người 900k', { title: 'Karaoke tối qua', total: 900_000, people: 6, names: [] }],
    ['chia 1tr2 tiền lẩu với Nam, Hùng và Lan', { title: 'Lẩu', total: 1_200_000, people: 4, names: ['Nam', 'Hùng', 'Lan'] }],
    ['chia tiền nướng 450k với Minh và Thảo nhé', { title: 'Nướng', total: 450_000, people: 3, names: ['Minh', 'Thảo'] }],
    ['chia tiền với Anh và Chi 600k', { title: 'Chia tiền nhóm', total: 600_000, people: 3, names: ['Anh', 'Chi'] }],
    ['chia đều 100k cho 3 đứa', { title: 'Chia tiền nhóm', total: 100_000, people: 3, names: [] }],
    ['Chia tiền đi Đà Lạt 5 người 10 triệu', { title: 'Đà Lạt', total: 10_000_000, people: 5, names: [] }],
    ['chia 1.200.000đ tiền nhậu 4 người', { title: 'Nhậu', total: 1_200_000, people: 4, names: [] }],
  ])('%s', (text, want) => {
    expect(splitAsk(text)).toEqual(want);
    expect(routeMessage(text, [])).toBe('split');
  });

  it('"với cả nhóm", "với mình" không phải tên; thiếu số người thì không đoán', () => {
    expect(splitAsk('chia tiền 300k với cả nhóm')).toBeNull();
    expect(splitAsk('chia tien an 3 nguoi 1tr5 voi minh')).toMatchObject({ people: 3, names: [] });
    expect(splitAsk('lẩu 1tr2')).toBeNull();
  });

  it('chia đều làm tròn lên nghìn cho người khác, phần lẻ là của người dùng; tổng luôn khớp', () => {
    const d = splitDraftOf({ title: 'Chia tiền nhóm', total: 100_000, people: 3, names: [] });
    expect(d.members).toEqual([
      { name: 'Người 2', amount: 34_000 },
      { name: 'Người 3', amount: 34_000 },
    ]);
    expect(d.own_share).toBe(32_000);
    const tight = splitDraftOf({ title: 'x', total: 30_500, people: 30, names: [] });
    expect(tight.members.every((m) => m.amount === 1_000)).toBe(true);
    expect(tight.own_share).toBe(1_500);
    expect(splitAsk('chia 20k cho 30 người')).toBeNull();
  });
});
