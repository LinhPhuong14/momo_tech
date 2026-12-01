import { randomUUID } from 'node:crypto';
import type { GroupDayStatus } from '@app/shared';
import type { Repo, UserRow } from '../data/types';
import { addDays } from '../lib/time';
import { dayXp } from './group';

const CAP = 200_000;
/** 12 ngày đã chốt, cũ → mới: đứt một lần ở ngày thứ 3, rồi giữ liền 9 ngày tới hôm qua. */
const HISTORY: GroupDayStatus[] = ['kept', 'kept', 'broken', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept'];
/** Xu mỗi ngày giữ chuỗi của [bạn, Vy, Đức Anh] (≤ COIN_MAX_EARN_PER_DAY). */
const COINS_PER_DAY = [6, 9, 5];

/**
 * Nhóm mẫu cho tài khoản demo, để người xem thấy ngay chuỗi chung, thú nuôi, xu, lời nhắc và một yêu cầu xin miễn
 * đang chờ chính họ duyệt, khỏi phải tự lập nhóm với người thứ hai.
 * - Hai người bạn là user demo riêng (demoTemplate giống chủ, không đăng nhập được, không lộ qua tìm email).
 * - Các ngày đã qua được chốt sẵn nên lần đọc nhóm đầu tiên không chốt lại theo giao dịch.
 * - Không làm gì nếu user đã ở một nhóm (khôi phục demo không tạo nhóm thứ hai).
 */
export async function seedDemoGroup(repo: Repo, user: UserRow, today: string): Promise<void> {
  const g = repo.groups;
  if (!user.demoTemplate || (await g.getMembership(user.id))) return;

  const tag = randomUUID().slice(0, 8);
  const friend = (name: string, n: number): UserRow => ({ id: `${user.id}_f${n}_${tag}`, name, email: `${user.id}_f${n}_${tag}@demo.invalid`, passwordHash: null, demoTemplate: user.demoTemplate });
  const vy = friend('Thảo Vy', 1);
  const anh = friend('Đức Anh', 2);
  // Ít lượt đi về DB nhất có thể (prod: hàm và DB khác vùng, ~200ms mỗi lượt): hai user song song, rồi một giao dịch
  // ghi cả nhóm và lịch sử, song song với giao dịch chi tiêu hôm nay của hai người bạn.
  await Promise.all([repo.createUser(vy), repo.createUser(anh)]);

  const createdOn = addDays(today, -HISTORY.length);
  const groupId = randomUUID();
  const members = [user.id, vy.id, anh.id];
  let streak = 0;
  const days = HISTORY.map((status, i) => {
    streak = status === 'kept' ? streak + 1 : 0;
    return {
      day: { groupId, date: addDays(createdOn, i), status },
      xp: status === 'kept' ? dayXp(streak) : 0,
      coins: members.map((userId, k) => ({ userId, amount: status === 'kept' ? COINS_PER_DAY[k]! : 0 })),
    };
  });
  const exceptionId = randomUUID();

  await Promise.all([
    repo.groups.seedGroup({
      group: { id: groupId, name: 'Phòng 302', dailyCap: CAP, ownerId: vy.id, inviteCode: tag.slice(0, 6).toUpperCase(), inviteExpires: addDays(today, 7), createdOn, petXp: 0 },
      members: [
        { groupId, userId: vy.id, cap: CAP, shareAmounts: true, joinedOn: createdOn },
        { groupId, userId: anh.id, cap: CAP, shareAmounts: false, joinedOn: createdOn },
        { groupId, userId: user.id, cap: CAP, shareAmounts: false, joinedOn: createdOn },
      ],
      days,
      items: [
        { item: { groupId, itemCode: 'scarf', boughtBy: vy.id, date: addDays(today, -4) }, price: 40 },
        { item: { groupId, itemCode: 'berry', boughtBy: anh.id, date: addDays(today, -1) }, price: 10 },
      ],
      // Hôm nay: Vy vượt vì mời cả phòng, đã xin miễn; Đức Anh đồng ý rồi, chỉ còn chờ phiếu của bạn.
      exceptions: [{ id: exceptionId, groupId, userId: vy.id, date: today, reasonCode: 'treat', reasonText: 'Sinh nhật mình, mời cả phòng trà sữa', status: 'pending' }],
      votes: [{ exceptionId, userId: anh.id, approve: true }],
      nudges: [{ groupId, fromUser: anh.id, toUser: user.id, date: today, seen: false }],
    }),
    repo.addTransactions([
      { userId: vy.id, amount: 265_000, category: 'food', merchant: null, date: today, description: 'Trà sữa sinh nhật', isIncome: false },
      { userId: anh.id, amount: 85_000, category: 'food', merchant: null, date: today, description: 'Cơm trưa', isIncome: false },
    ]),
  ]);
}
