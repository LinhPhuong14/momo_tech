import { describe, expect, it } from 'vitest';
import { speakableVI, takeSentences } from '@app/shared';

describe('speakableVI: đọc số tiền thành lời', () => {
  it.each([
    ['Ăn uống còn 240.000đ.', 'Ăn uống còn 240 nghìn đồng.'],
    ['Đã chi 1.760.000đ / 2.000.000đ', 'Đã chi 1 triệu 760 nghìn đồng trên 2 triệu đồng'],
    ['khoảng 18.000đ/ngày', 'khoảng 18 nghìn đồng mỗi ngày'],
    ['Hóa đơn & Tiện ích sắp hết', 'Hóa đơn và Tiện ích sắp hết'],
    ['Chia 1tr2 cho 4 người, mỗi người 300k', 'Chia 1 triệu 2 cho 4 người, mỗi người 300 nghìn'],
    ['Nạp 2tr vào ví', 'Nạp 2 triệu vào ví'],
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

describe('takeSentences: tách câu để đọc dần', () => {
  it('cắt sau dấu câu có khoảng trắng, không cắt trong số tiền', () => {
    const r = takeSentences('Ăn uống còn 1.760.000đ cho 5 ngày tới. Cuối tuần nhớ chi vừa phải nhé! Còn', false);
    expect(r.out).toEqual(['Ăn uống còn 1.760.000đ cho 5 ngày tới.', 'Cuối tuần nhớ chi vừa phải nhé!']);
    expect(r.rest).toBe(' Còn');
  });
  it('câu ngắn gộp với câu sau; final đẩy phần còn lại', () => {
    expect(takeSentences('Dạ. Bạn còn 240.000đ cho Ăn uống. ', false).out).toEqual(['Dạ. Bạn còn 240.000đ cho Ăn uống.']);
    expect(takeSentences('Hết rồi', true)).toEqual({ out: ['Hết rồi'], rest: '' });
    expect(takeSentences('Một câu chưa có dấu kết', false)).toEqual({ out: [], rest: 'Một câu chưa có dấu kết' });
  });
  it('nhận chữ từng mẩu như stream', () => {
    let buf = '';
    const out: string[] = [];
    for (const piece of ['Tháng này bạn còn ', '240.000đ cho Ăn uống', '. Hãy chi ', 'cẩn thận nhé.']) {
      const r = takeSentences(buf + piece, false);
      out.push(...r.out);
      buf = r.rest;
    }
    out.push(...takeSentences(buf, true).out);
    expect(out).toEqual(['Tháng này bạn còn 240.000đ cho Ăn uống.', 'Hãy chi cẩn thận nhé.']);
  });
});
