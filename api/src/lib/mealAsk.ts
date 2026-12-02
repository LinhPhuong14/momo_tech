/**
 * Nhận ra câu xin kế hoạch ăn uống nhiều bữa ("lên kế hoạch ăn uống một ngày", "thực đơn 3 bữa với 150k",
 * "cả ngày nên ăn gì"). Chỉ dùng regex trên chữ đã bỏ dấu, không phụ thuộc dữ liệu hay LLM, nên dùng được cả ở bộ
 * phân loại ý định (llm/intent.ts) lẫn router (chat/mealPlanReply.ts, có thêm bước loại câu kể chi).
 */

const MULTI_MEAL = String.raw`(ca ngay|mot ngay|1 ngay|ca 3 bua|3 bua|ba bua|cac bua|moi bua|tung bua|(bua )?sang (va )?(bua )?trua (va )?(bua )?(chieu (va )?)?(bua )?toi)`;
const ASK_FOOD = String.raw`(an gi|an uong the nao|an uong sao|an uong ra sao|an the nao|an sao|nen an|goi y|sap xep|xep|chon mon|len lich)`;

/** Chữ chỉ có nghĩa là xin kế hoạch ăn uống: "lên kế hoạch ăn uống", "lập kế hoạch cho các bữa ăn", "thực đơn". */
const PLAN_WORDS: RegExp[] = [
  /\b(ke hoach|lich an|lich trinh an|plan)( cho)?( viec)? (an uong|an|bua an|cac bua|ba bua|3 bua|do an|mon an|com nuoc)\b/,
  /\bthuc don\b/,
  /\bmeal ?plan\b/,
  /\bmenu\b.{0,20}\b(an|bua|ngay)\b/,
];
/** Hỏi ăn gì cho nhiều bữa / cả ngày: "cả ngày nên ăn gì", "sắp xếp bữa sáng, trưa, tối". Dễ trùng câu kể chi hơn. */
const MULTI_MEAL_ASK: RegExp[] = [
  new RegExp(String.raw`\b${ASK_FOOD}\b.{0,30}\b${MULTI_MEAL}\b`),
  new RegExp(String.raw`\b${MULTI_MEAL}\b.{0,30}\b${ASK_FOOD}\b`),
  // "mai muốn ăn ba bữa đàng hoàng"
  /\b(muon|can|phai|nen|de) an (du |ca )?(3|ba) bua\b/,
];
/** Câu về chuyện đã qua ("hôm qua ăn 3 bữa…") không phải xin kế hoạch. */
export const MEAL_PAST = /\b(hom qua|hom kia|tuan truoc|thang truoc|ky truoc|vua roi|luc nay)\b/;
/** Hỏi tiền đã chi ("hôm qua 3 bữa ăn hết bao nhiêu"): không phải xin kế hoạch. */
export const MEAL_NOT_PLAN = /\b(da chi|da tieu|het bao nhieu|ton bao nhieu|chi bao nhieu|tieu bao nhieu|chi het|tieu het)\b/;
/** Tự nấu, đi chợ: kế hoạch ba bữa nấu ở nhà từ combo đi chợ (services/mealPlan.ts, planHomeMeals). */
export const MEAL_COOK = /\b(tu nau|nau an|nau com|nau o nha|di cho)\b/;

/** Chuẩn hoá câu đã bỏ dấu cho các regex ở đây: bỏ dấu câu, gộp khoảng trắng. */
export function mealText(normalized: string): string {
  return normalized.replace(/[,;.!?…]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface MealPlanShape {
  /** Có dạng xin kế hoạch nhiều bữa. */
  plan: boolean;
  /** Có chữ chỉ mang nghĩa kế hoạch ("kế hoạch ăn uống", "thực đơn"); không thì chỉ là hỏi ăn gì cho nhiều bữa. */
  strong: boolean;
  /** Nói tự nấu / đi chợ. */
  cook: boolean;
}

/**
 * Câu (đã qua normalizeVN) có dạng xin kế hoạch ăn uống. Không loại câu kể chi ("ăn uống cả ngày hết 200k"):
 * router làm bước đó bằng isSpendStatement.
 */
/** Nêu đúng một bữa ("bữa tối", "tối nay", "ăn trưa"): hỏi một bữa, không phải kế hoạch ba bữa (QC 02/12 vòng 5, Q01/Q02). */
const ONE_MEAL = /\b(bua (?:sang|trua|toi|chieu|xe)|an (?:sang|trua|toi)|sang nay|trua nay|toi nay|chieu nay|1 bua|mot bua)\b/;
const MANY_MEALS = new RegExp(String.raw`\b${MULTI_MEAL}\b|\b(\d|hai|ba|bon|nam|sau|bay) (bua|ngay)\b|\b(ca tuan|tuan|cac ngay)\b`);
export function singleMealAsk(normalized: string): boolean {
  const n = mealText(normalized);
  return ONE_MEAL.test(n) && !MANY_MEALS.test(n);
}

export function mealPlanShape(normalized: string): MealPlanShape {
  const n = mealText(normalized);
  const cook = MEAL_COOK.test(n);
  if (!n || MEAL_NOT_PLAN.test(n) || singleMealAsk(n)) return { plan: false, strong: false, cook };
  if (PLAN_WORDS.some((re) => re.test(n))) return { plan: true, strong: true, cook };
  return { plan: MULTI_MEAL_ASK.some((re) => re.test(n)) && !MEAL_PAST.test(n), strong: false, cook };
}
