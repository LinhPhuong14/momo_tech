import { describe, expect, it } from 'vitest';
import { speakableVI } from '@app/shared';

describe('speakableVI: đọc số tiền thành lời', () => {
  it.each([
    ['Ăn uống còn 240.000đ.', 'Ăn uống còn 240 nghìn đồng.'],
    ['Đã chi 1.760.000đ / 2.000.000đ', 'Đã chi 1 triệu 760 nghìn đồng / 2 triệu đồng'],
    ['Vượt 1.050đ', 'Vượt 1 nghìn 50 đồng'],
    ['Mua sắm 200k?', 'Mua sắm 200 nghìn?'],
    ['Chiếm 42% chi tiêu', 'Chiếm 42 phần trăm chi tiêu'],
    ['vượt vào ngày 26/11', 'vượt vào ngày 26 tháng 11'],
    ['Từ 10/11 tới nay', 'Từ ngày 10 tháng 11 tới nay'],
    ['Còn -150.000đ', 'Còn âm 150 nghìn đồng'],
  ])('%s', (input, out) => {
    expect(speakableVI(input)).toBe(out);
  });
});
