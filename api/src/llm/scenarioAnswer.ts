import { formatVND, type ScenarioExplainRequest } from '@app/shared';
import { normalizeVN } from '../lib/text';

/**
 * Trả lời đúng câu hỏi trên màn Mô phỏng (QC 02/12 vòng 7, G1): trước đây mọi câu hỏi nhận cùng một đoạn 7 câu. Phân loại câu
 * hỏi, câu đầu trả lời thẳng ("Có, vượt X", "Còn X", "13 ngày, hết 14/12"), thêm tối đa một câu. Chỉ "giải thích chi tiết"
 * mới dùng đoạn dài (null ở đây để explainDraft lo). Mọi số lấy từ cùng một cơ sở: tổng cuối tháng là endBalance của kịch bản,
 * số của một mục là số của mục đó, không trừ chéo giữa hai cơ sở (G3).
 */
export type SimQuestionKind = 'days' | 'detail' | 'saved' | 'cut' | 'why' | 'which' | 'category' | 'over' | 'left' | 'overview';

export function simQuestionKind(question: string, labels: string[] = []): SimQuestionKind {
  const n = normalizeVN(question);
  if (/\b(bao nhieu|may) (ngay|hom)\b|\b(bao gio|khi nao|ngay nao|hom nao)\b.*\bhet (ky|thang)\b|\bhet (ky|thang)\b.*\b(khi nao|bao gio|ngay nao|ngay may)\b/.test(n)) return 'days';
  if (/\bchi tiet\b|\bgiai thich (ro|ky|cu the)\b|\bnoi ro\b|\bcu the hon\b/.test(n)) return 'detail';
  if (/\b(tiet kiem|giu lai|do|bot|du ra) (duoc|them duoc) (bao nhieu|may)\b|\bduoc bao nhieu tien\b/.test(n)) return 'saved';
  if (/\b(bot|giam|cat|tiet kiem)( them)? (bao nhieu|muc nao|cai nao|o dau|gi)\b|\bbao nhieu thi (du|vua|khong vuot)\b|\b(phai|can|nen) (bot|giam|cat)\b/.test(n)) return 'cut';
  if (/\b(tai sao|vi sao|sao lai|tai vi sao|do dau|vi dau|li do|ly do)\b|^\s*sao\b/.test(n)) return 'why';
  if (/\b(muc nao|cai nao|nhung muc|con muc)\b/.test(n)) return 'which';
  if (labels.some((l) => l && n.includes(normalizeVN(l)))) return 'category';
  if (/\b(vuot|lo|qua tay|du khong|co du|thieu)\b/.test(n)) return 'over';
  if (/\b(con|du|du ra|thua) (lai )?(bao nhieu|duoc bao nhieu)\b|\bcon lai\b|\bdu bao nhieu\b/.test(n)) return 'left';
  return 'overview';
}

type Cat = { label: string; limit: number | null; projected: number; spent?: number };
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const round1k = (v: number) => Math.round(v / 1000) * 1000;

const join = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} và ${xs.at(-1)}`);

/** Mục vượt, nhiều nhất trước (bỏ mục không có ngân sách). */
function overs(cats: Cat[]) {
  return cats
    .filter((c) => c.limit !== null && c.limit > 0 && c.projected > c.limit)
    .map((c) => ({ ...c, over: c.projected - c.limit! }))
    .sort((a, b) => b.over - a.over);
}

export function answerSimQuestion(r: ScenarioExplainRequest): string | null {
  if (!r.question) return null;
  const cats: Cat[] = r.detail?.categories ?? r.categories ?? [];
  const changed = r.changes.length > 0;
  // Câu có thay đổi ("nếu bỏ trà sữa thì cuối tháng còn bao nhiêu"): phần hỏi là vế sau "thì" (QC vòng 7, S09, S16–S18)
  const asked = changed ? (r.question.split(/\bthì\b|\bthi\b/i).at(-1) ?? r.question) : r.question;
  const kind = simQuestionKind(asked, cats.map((c) => c.label));
  // Lệnh không kèm câu hỏi ("bớt ăn uống 20%"): giữ lời nhận xét đầy đủ của kịch bản
  const asks = /\?|\b(bao nhieu|muc nao|cai nao|tai sao|vi sao|sao lai|the nao|ra sao|thi sao|co duoc|duoc khong)\b|\b(khong|ko|chua)\s*$/.test(normalizeVN(asked).replace(/[?!.…\s]+$/, '')) || /\?/.test(asked);
  if (kind === 'detail' || (changed && (kind === 'overview' || !asks))) return null;
  const saved = r.base.projected - r.scenario.projected;
  const keep = !changed || saved === 0 ? '' : saved > 0 ? `với thay đổi này bạn giữ lại ${formatVND(saved)}` : `với thay đổi này bạn chi thêm ${formatVND(-saved)}`;
  const days = r.detail?.days_left ?? null;
  const end = r.detail?.end ?? null;
  const b = r.scenario.endBalance;
  const ov = overs(cats);
  const top = ov[0];
  const overList = join(ov.slice(0, 3).map((o) => `${o.label} (vượt ${formatVND(o.over)})`));
  const noBudget = 'Bạn chưa đặt ngân sách tháng này nên mình chưa so được.';

  switch (kind) {
    case 'days':
      if (days === null) return null;
      return days === 0 ? 'Hôm nay là ngày cuối của tháng ngân sách này.' : `${days} ngày${end ? `, tháng này hết ${ddmm(end)}` : ' nữa là hết tháng'}.`;
    case 'saved':
      if (!changed) return null;
      if (b === null) return `${keep[0]!.toUpperCase()}${keep.slice(1)}.`;
      return `${saved >= 0 ? `Giữ lại ${formatVND(saved)}` : `Chi thêm ${formatVND(-saved)}`} so với nhịp hiện tại; cuối tháng ${b < 0 ? `vẫn vượt ${formatVND(-b)}` : `còn dư ${formatVND(b)}`}.`;
    case 'over':
      if (b === null) return noBudget;
      if (changed) return b < 0 ? `Có, ${keep ? `${keep}, ` : ''}cuối tháng vẫn vượt ${formatVND(-b)}${top ? `, chủ yếu ở ${top.label}` : ''}.` : `Không, ${keep ? `${keep}, ` : ''}cuối tháng còn dư ${formatVND(b)}.`;
      // Hỏi "có đủ không" thì trả "Đủ / Chưa đủ"; hỏi "có vượt không" thì "Có / Không" (đúng chiều câu hỏi, QC vòng 7 G9)
      if (/\b(du|du tien)\b/.test(normalizeVN(asked)) && !/\bvuot\b/.test(normalizeVN(asked)))
        return b < 0 ? `Chưa đủ. Cuối tháng vượt ${formatVND(-b)}${top ? `, chủ yếu ở ${top.label}` : ''}.` : `Đủ. Cuối tháng bạn còn dư ${formatVND(b)}.`;
      return b < 0 ? `Có, cuối tháng vượt ${formatVND(-b)}${top ? `, chủ yếu ở ${top.label}` : ''}.` : `Không, cuối tháng bạn còn dư ${formatVND(b)}.`;
    case 'left':
      if (b === null) return noBudget;
      if (changed) return b < 0 ? `Vẫn không còn: ${keep ? `${keep}, ` : ''}cuối tháng vẫn vượt ${formatVND(-b)}.` : `Còn ${formatVND(b)} tới cuối tháng${keep ? `; ${keep}` : ''}.`;
      return b < 0
        ? `Không còn: theo nhịp chi hiện tại, cuối tháng bạn vượt ${formatVND(-b)}.${top ? ` Vượt nhiều nhất ở ${top.label} (${formatVND(top.over)}).` : ''}`
        : `Còn ${formatVND(b)} tới cuối tháng, theo nhịp chi hiện tại.`;
    case 'which': {
      if (ov.length === 0) return b !== null && b < 0 ? `Từng mục chưa vượt, nhưng cộng lại cả tháng vẫn vượt ${formatVND(-b)}.` : 'Không mục nào vượt ngân sách theo nhịp chi hiện tại.';
      const near = cats.filter((c) => c.limit && c.projected <= c.limit && c.projected >= c.limit * 0.95);
      return `${overList}.${near.length > 0 ? ` ${join(near.map((c) => c.label))} sát mức (${near.map((c) => `${formatVND(c.projected)} / ${formatVND(c.limit!)}`).join('; ')}).` : ''}`;
    }
    case 'category': {
      const n = normalizeVN(r.question);
      const c = cats.filter((x) => n.includes(normalizeVN(x.label))).sort((a, b2) => b2.label.length - a.label.length)[0]!;
      if (c.limit === null || c.limit <= 0) return `${c.label} chưa có ngân sách; theo nhịp hiện tại cả tháng chi ${formatVND(c.projected)}.`;
      const verdict = c.projected > c.limit ? `vượt ${formatVND(c.projected - c.limit)}` : `còn dư ${formatVND(c.limit - c.projected)}`;
      if (c.spent !== undefined && days !== null && days > 0) {
        const room = Math.max(0, c.limit - c.spent);
        return `${c.label} còn ${formatVND(room)} cho ${days} ngày, tức ${formatVND(round1k(room / days))} mỗi ngày. Theo nhịp hiện tại cả tháng sẽ chi ${formatVND(c.projected)}, ${verdict}.`;
      }
      return `${c.label}: theo nhịp hiện tại cả tháng chi ${formatVND(c.projected)} trên ngân sách ${formatVND(c.limit)}, ${verdict}.`;
    }
    case 'why': {
      if (b === null) return noBudget;
      if (b >= 0 && !top) return `Không vượt: theo nhịp chi hiện tại cuối tháng còn dư ${formatVND(b)}.`;
      if (!top) return `Từng mục chưa vượt, nhưng cộng lại cả tháng vượt ${formatVND(-b)}.`;
      if (top.spent !== undefined && days !== null && days > 0) {
        const pace = round1k((top.projected - top.spent) / days);
        const room = round1k(Math.max(0, top.limit! - top.spent) / days);
        return `Vì ${top.label}: ${days} ngày tới theo nhịp hiện tại bạn chi ${formatVND(pace)} mỗi ngày, trong khi ${top.label} chỉ còn ${formatVND(room)} mỗi ngày. Cả tháng ${top.label} sẽ là ${formatVND(top.projected)} trên ngân sách ${formatVND(top.limit!)}.`;
      }
      return `Vì ${top.label}: theo nhịp hiện tại cả tháng chi ${formatVND(top.projected)} trên ngân sách ${formatVND(top.limit!)}, vượt ${formatVND(top.over)}.`;
    }
    case 'cut': {
      if (b === null) return noBudget;
      if (b >= 0) return `Không cần bớt: theo nhịp chi hiện tại cuối tháng bạn còn dư ${formatVND(b)}.`;
      const need = -b;
      const perDay = days && days > 0 ? `, tức ${formatVND(Math.ceil(need / days / 1000) * 1000)} mỗi ngày trong ${days} ngày tới,` : '';
      return `Bớt thêm ${formatVND(need)}${perDay} thì vừa ngân sách.${top ? ` Nên bớt ở ${top.label} trước, mục đang vượt nhiều nhất (${formatVND(top.over)}).` : ''}`;
    }
    case 'overview': {
      if (b === null) return `Cuối tháng bạn chi ${formatVND(r.scenario.projected)}. ${noBudget}`;
      if (b >= 0) return `Cuối tháng bạn chi ${formatVND(r.scenario.projected)}, còn dư ${formatVND(b)} trong ngân sách.`;
      return `Cuối tháng bạn chi ${formatVND(r.scenario.projected)}, vượt ngân sách ${formatVND(-b)}.${ov.length > 0 ? ` Vượt ở ${overList}.` : ''}`;
    }
  }
}
