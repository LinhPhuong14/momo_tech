import type { StageCopy } from '../components/DeviceStage';

/** Chú thích hai bên khung máy trên desktop, theo màn đang mở. Chỉ nói điều app đang làm được. */
export const STAGE_COPY: Record<string, StageCopy> = {
  '/dashboard': {
    title: 'Biết ngay hôm nay còn ổn không',
    caption: 'Mỗi danh mục có một thanh tiến độ. Chạm 90% hạn mức là có cảnh báo, vượt 100% là có gợi ý chuyển tiền từ danh mục ít quan trọng hơn.',
    tips: [
      { icon: 'plus', title: 'Thêm một khoản chi', body: 'Bấm nút + giữa thanh dưới. Bấm "Tính thử" để xem trước khoản đó ảnh hưởng thế nào rồi mới lưu.' },
      { icon: 'trophy', title: 'Nhận thử thách tuần', body: 'Một mức chi vừa sức cho danh mục bạn hay vượt, tính từ chính lịch sử của bạn.' },
      { icon: 'receipt', title: 'Xem lại giao dịch', body: 'Sửa hoặc xoá khoản đã ghi, số liệu Tổng quan cập nhật ngay.' },
    ],
  },
  '/suggestions': {
    title: 'Gợi ý vừa túi tiền',
    caption: 'Chọn danh mục và số tiền muốn chi, Ví lọc ra những lựa chọn vừa số tiền đó.',
    tips: [{ icon: 'tag', title: 'Đổi danh mục', body: 'Mỗi danh mục có bộ gợi ý riêng.' }],
  },
  '/chat': {
    title: 'Hỏi bằng tiếng Việt, trả lời bằng số thật',
    caption: 'Trợ lý đọc số liệu ngân sách của bạn để trả lời. Con số do hệ thống tính, trợ lý chỉ diễn đạt lại.',
    tips: [
      { icon: 'chat', title: 'Hỏi tình hình', body: '"Ngân sách tháng này?" hoặc "Chi nhiều nhất ở đâu?"' },
      { icon: 'receipt', title: 'Ghi chi bằng một câu', body: '"Sáng nay cà phê 45k, grab 30k": Ví soạn sẵn từng khoản, bạn bấm Lưu. "Xoá khoản vừa rồi" cũng được.' },
      { icon: 'edit', title: 'Đổi ngân sách', body: '"Tăng ngân sách giải trí thêm 200k": xem trước thay đổi, xác nhận rồi mới áp dụng.' },
    ],
  },
  '/simulate': {
    title: 'Thử trước khi chi, bằng một câu nói',
    caption: 'Ví mô phỏng tới cuối kỳ theo nhịp chi của chính bạn: cuối tuần, ngày sau lương, ngày không chi. Nhắn "bớt ăn uống 20%" hay "mua tai nghe 2 triệu ngày 20" là thấy kết quả đổi ngay.',
    tips: [
      { icon: 'chat', title: 'Hỏi bằng lời hoặc chạm gợi ý', body: 'Mỗi lần thử, Ví trả thẻ trước và sau: dự kiến chi, còn dư hay vượt, khả năng giữ trong ngân sách.' },
      { icon: 'calendar', title: 'Kỳ lương này và kỳ lương sau', body: 'Kỳ sau chưa đặt ngân sách thì Ví ước theo chi thực tế 3 kỳ gần nhất và nói rõ điều đó.' },
      { icon: 'trend', title: 'Bật Tự cập nhật', body: 'Tài khoản demo có khoản chi mới theo khung giờ, cứ 15 giây một lần; mô phỏng tính lại ngay.' },
    ],
  },
  '/streak': {
    title: 'Thử thách tuần: mỗi ngày một mức riêng',
    caption: 'Thử thách tuần và chuỗi ngày gộp làm một. Giữ được mức của ngày là thêm một ngày vào chuỗi; khoản chi sắp tới ghi ở màn Mô phỏng được cộng vào đúng ngày đó.',
    tips: [
      { icon: 'calendar', title: 'Báo cáo hôm qua', body: 'Sáng nào cũng biết hôm qua giữ được hay vượt, và trả bằng MoMo có thể bớt bao nhiêu.' },
      { icon: 'tag', title: 'Mua sắm vừa túi', body: 'Gợi ý món vừa phần còn lại của hôm nay để không làm đứt chuỗi.' },
      { icon: 'flame', title: 'Giữ chuỗi', body: 'Ngày không chi không làm đứt chuỗi. Chỉ vượt mức của ngày mới đứt.' },
    ],
  },
  '/reallocation': {
    title: 'Vượt rồi thì cân lại, một chạm',
    caption: 'Ví đề xuất lấy bớt từ danh mục có ưu tiên thấp và còn dư để bù cho danh mục vừa vượt.',
    tips: [
      { icon: 'transfer', title: 'Chọn một phương án', body: 'Mỗi phương án ghi rõ lấy từ danh mục nào và bao nhiêu.' },
      { icon: 'settings', title: 'Đổi mức ưu tiên', body: 'Danh mục ưu tiên thấp sẽ được lấy bớt trước.' },
    ],
  },
  '/budget/setup': {
    title: 'Đặt hạn mức cho từng danh mục',
    caption: 'Hạn mức theo tháng hoặc theo kỳ lương. Mức ưu tiên quyết định danh mục nào bị lấy bớt trước khi cần cân lại.',
    tips: [
      { icon: 'settings', title: 'Bớt trước, bớt sau, giữ lại', body: 'Chọn ngay trên từng mục: mục nào được lấy bớt tiền trước khi cần.' },
      { icon: 'tag', title: 'Thêm danh mục riêng', body: 'Đặt tên và biểu tượng cho khoản chi của riêng bạn.' },
    ],
  },
  '/onboarding': {
    title: 'Bắt đầu trong một phút',
    caption: 'Đặt hạn mức cho vài danh mục chính là đủ để Ví bắt đầu canh chừng giúp bạn.',
    tips: [{ icon: 'upload', title: 'Nhập từ file Excel (.csv)', body: 'Đã có lịch sử chi tiêu thì nhập một lần, khỏi gõ lại.' }],
  },
  '/transactions': {
    title: 'Mọi khoản chi, theo từng ngày',
    caption: 'Xem lại 12 tháng gần nhất. Khoản chi trong kỳ hiện tại sửa hoặc xoá được, có nút hoàn tác.',
    tips: [
      { icon: 'tag', title: 'Lọc theo danh mục', body: 'Chạm vào một danh mục để chỉ xem khoản của nó.' },
      { icon: 'edit', title: 'Sửa nhanh', body: 'Chạm vào một khoản để đổi số tiền, danh mục hay ghi chú.' },
    ],
  },
  '/settings': {
    title: 'Cài đặt',
    caption: 'Tài khoản, ngày lương và nhập dữ liệu.',
    tips: [{ icon: 'refresh', title: 'Ngày lương', body: 'Đặt ngày nhận lương để ngân sách và mục tiêu ngày chạy theo kỳ lương.' }],
  },
  '/settings/account': {
    title: 'Tài khoản của bạn',
    caption: 'Đổi tên, đổi mật khẩu hoặc xoá tài khoản cùng toàn bộ dữ liệu.',
    tips: [{ icon: 'lock', title: 'Xoá là xoá hẳn', body: 'Ngân sách, giao dịch và huy hiệu đều bị xoá, không khôi phục được.' }],
  },
  '/wrapped': {
    title: 'Tổng kết tháng',
    caption: 'Một tháng chi tiêu gói trong vài con số. Ảnh chia sẻ chỉ có phần trăm, không có số tiền hay tên.',
    tips: [
      { icon: 'chevron-right', title: 'Chuyển thẻ', body: 'Chạm nửa phải, bấm mũi tên hoặc dùng phím ← →.' },
      { icon: 'download', title: 'Lưu ảnh', body: 'Thẻ cuối có nút lưu ảnh để chia sẻ.' },
    ],
  },
  '/group': {
    title: 'Giữ chuỗi chi tiêu cùng nhau',
    caption: 'Cả nhóm có chung một mức chi mỗi ngày. Ngày nào ai cũng giữ được, thú cưng của nhóm sẽ lớn thêm.',
    tips: [
      { icon: 'bell', title: 'Nhắc nhẹ', body: 'Mỗi ngày nhắc mỗi người một lần bằng câu soạn sẵn.' },
      { icon: 'shield', title: 'Xin miễn khi có lý do', body: 'Mời bạn bè hay việc gấp: cả nhóm duyệt thì chuỗi vẫn giữ.' },
      { icon: 'gift', title: 'Xu và cửa hàng', body: 'Chi trong mức mỗi ngày để nhận xu. Xu dùng để tặng bạn trong nhóm hoặc mua đồ cho thú cưng.' },
    ],
  },
};

export const DEMO_STAGE_COPY: StageCopy = {
  title: 'Bản demo chạy trên số liệu thật của máy chủ',
  caption: 'Mỗi lần chọn tài khoản là một bản sao riêng, bạn bấm thoải mái mà không ảnh hưởng người khác.',
  tips: [
    { icon: 'utensils', title: 'Minh Anh', body: 'Thêm 390.000đ vào Ăn uống. Ví hoảng, rồi gợi ý chuyển tiền từ Giải trí.' },
    { icon: 'flame', title: 'Quang Huy', body: '6 ngày liền chi đúng mục tiêu, Ví đang ăn mừng.' },
    { icon: 'chat', title: 'Trợ lý', body: 'Hỏi "Ngân sách tháng này?" hoặc "Hôm nay ăn gì với 150k?".' },
  ],
};

/** Chú thích hai bên khung máy ở /auth, theo tab đăng nhập hoặc tạo tài khoản. */
export const AUTH_STAGE_COPY: Record<'login' | 'register', StageCopy> = {
  login: {
    title: 'Sổ chi tiêu của bạn, mở lại đúng chỗ cũ',
    caption: 'Đăng nhập để xem tháng này còn bao nhiêu, chuỗi ngày đang ở đâu và trò chuyện với Ví bằng chính số liệu của bạn.',
    tips: [
      { icon: 'users', title: 'Chưa có tài khoản?', body: 'Dùng tài khoản mẫu bên dưới: mỗi lần vào là một bản sao dữ liệu riêng, thử thoải mái.' },
      { icon: 'utensils', title: 'Minh Anh', body: 'Vừa ăn lẩu 390.000đ, Ăn uống vượt hạn mức. Xem Ví gợi ý cân lại ngân sách.' },
      { icon: 'flame', title: 'Quang Huy', body: '6 ngày liền chi đúng mục tiêu. Giữ thêm hôm nay là lên 7 ngày.' },
    ],
  },
  register: {
    title: 'Chưa tới một phút để bắt đầu',
    caption: 'Tạo tài khoản rồi đặt ngân sách tháng theo ngày lương của bạn. Ví chia sẵn theo danh mục, bạn chỉnh lại cho vừa.',
    tips: [
      { icon: 'calendar', title: 'Kỳ theo ngày lương', body: 'Tháng chi tiêu bắt đầu từ ngày bạn nhận lương, không phải ngày 1.' },
      { icon: 'tag', title: 'Danh mục quen thuộc', body: 'Ăn uống, di chuyển, mua sắm, giải trí, hóa đơn. Thêm danh mục riêng khi cần.' },
      { icon: 'lock', title: 'Số liệu là của bạn', body: 'Trợ lý chỉ đọc số tổng, không gửi tên, email hay tên nơi chi đi đâu.' },
    ],
  },
};
