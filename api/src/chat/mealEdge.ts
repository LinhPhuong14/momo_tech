import { formatVND } from '@app/shared';
import { extractMoneyAmounts } from '../lib/money';
import { normalizeVN } from '../lib/text';
import { MIN_BUDGET } from '../services/recommendation';

/**
 * Hai kiểu hỏi món mà danh sách món mẫu không đáp ứng được (QC 02/12 vòng 2). Trả lời thật, không đưa món sai:
 * - ăn chay: danh sách mẫu chưa đánh dấu món chay, trước đây gợi ý bánh mì thịt nướng, gỏi cuốn tôm thịt;
 * - bữa sáng dưới 30.000đ: trước đây từ chối "chưa đủ để gợi ý", trong khi bữa sáng 25k là bình thường.
 */
const VEG = /\b(an chay|do chay|mon chay|com chay|thuan chay|vegan|vegetarian|chay truong|an kieng thit)\b|\bminh an chay\b/;
const FOOD_ASK = /\b(goi y|an gi|mon gi|nen an|bua|an sang|an trua|an toi|quan|mon)\b/;
const BREAKFAST = /\b(an sang|bua sang|diem tam)\b/;

export function mealEdgeReply(message: string): string | null {
  const n = normalizeVN(message);
  const amount = extractMoneyAmounts(n)[0] ?? null;
  if (VEG.test(n) && FOOD_ASK.test(n)) {
    return `Danh sách món mẫu của Ví chưa đánh dấu món chay, nên mình không đưa thẻ món để tránh gợi ý nhầm món có thịt.${amount ? ` Với ${formatVND(amount)}, bạn` : ' Bạn'} tìm "cơm chay" hoặc "bún chay" trên ShopeeFood hay GrabFood, lọc giá${amount ? ` dưới ${formatVND(amount)}` : ''} là ra quán gần bạn.`;
  }
  if (BREAKFAST.test(n) && !/\b(ghi|da an|vua an|het|mat|tra)\b/.test(n) && amount !== null && amount >= 5000 && amount < MIN_BUDGET) {
    return `Bữa sáng ${formatVND(amount)} là bình thường: bánh mì, xôi, bánh bao hay bánh cuốn ở quán gần nhà thường vừa mức này. Danh sách món mẫu của Ví chỉ có món giao tận nơi từ khoảng 30.000đ, nên mình không đưa thẻ món. Ăn xong bạn nhắn "ghi ăn sáng ${Math.round(amount / 1000)}k" để mình ghi nhé.`;
  }
  return null;
}
