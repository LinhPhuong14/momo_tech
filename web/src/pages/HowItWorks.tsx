import type { ReactNode } from 'react';
import { APP_NAME } from '../components/Budget';
import { Icon } from '../components/Icon';
import { Link } from '../router';

/**
 * /vi-va-momo: trang đọc ngắn cho ban giám khảo và đối tác. Trả lời ba câu: Ví khác gì tính năng Quản lý Chi tiêu MoMo
 * đã có, mô hình ngôn ngữ làm được gì mà luật cố định không làm được, và lộ trình đưa vào MoMo cùng cách đo tác động.
 * Chỉ nêu điều đã có trong sản phẩm hoặc nói rõ là kế hoạch; không có số liệu bịa.
 */

const DIFF: { icon: string; title: string; body: string }[] = [
  { icon: 'transfer', title: 'Cảnh báo đi kèm cách sửa', body: 'Chạm 90% hay vượt hạn mức là có ngay nguồn bù từ danh mục còn dư, theo thứ tự ưu tiên bạn đặt. Một chạm là xong, không phải tự mở màn ngân sách.' },
  { icon: 'calendar', title: 'Kỳ theo ngày lương', body: 'Ngân sách, mục tiêu ngày và chuỗi ngày tính từ ngày lương thật của bạn thay vì ngày 1 dương lịch.' },
  { icon: 'trend', title: 'Mô phỏng theo nhịp chi của chính bạn', body: 'Mỗi ngày tới được lấy mẫu từ những ngày cùng thứ, cùng giai đoạn sau lương trong lịch sử. Hỏi "nếu…" bằng lời rồi thấy cuối kỳ còn bao nhiêu, đổi ngay khi bấm.' },
  { icon: 'users', title: 'Chia tiền nhóm tự đối chiếu', body: 'Dán tin nhắn chốt đơn, Ví tách ai nợ bao nhiêu, tạo VietQR cho từng người, rồi tự đánh dấu khi tiền về khớp tên, số tiền, nội dung.' },
  { icon: 'mic', title: 'Trợ lý nói chuyện được', body: 'Hỏi bằng giọng, Ví đọc trả lời từng câu và dừng ngay khi bạn nói chen, như nói chuyện với người.' },
  { icon: 'flame', title: 'Thử thách tuần', body: 'Mỗi ngày từ Thứ hai tới Chủ nhật có mức riêng theo nhịp chi thật và cả khoản sắp chi; sáng hôm sau có báo cáo hôm qua, kèm ưu đãi vừa mức chi hôm nay.' },
];

const JOURNEY: { title: string; body: string }[] = [
  { title: 'Đặt ngân sách', body: 'Ví đề xuất hạn mức từng danh mục theo các kỳ trước.' },
  { title: 'Tình trạng', body: 'Danh mục nào ổn, sắp chạm, đã vượt; vượt thì có nguồn bù một chạm.' },
  { title: 'Mô phỏng', body: 'Cuối kỳ còn bao nhiêu, thử kịch bản bằng thanh kéo hoặc nói với Ví.' },
  { title: 'Thử thách tuần', body: 'Mức chi riêng cho từng ngày, tính cả khoản sắp chi.' },
  { title: 'Trợ lý mua sắm', body: 'Ưu đãi và quán vừa mức chi hôm nay, ưu tiên đối tác có voucher MoMo.' },
  { title: 'Báo cáo hôm qua', body: 'Sáng hôm sau: giữ được mức chưa, tiết kiệm nhờ ưu đãi, tiến độ tuần.' },
];

const LLM_ROWS: { task: string; rule: string; llm: string; guard: string }[] = [
  {
    task: 'Câu hỏi tự do, nhiều bước',
    rule: 'Chỉ trả lời được câu đúng mẫu trong menu.',
    llm: 'Agent tự chọn và ghép 25 công cụ chỉ đọc, vd so tuần này với tuần trước rồi đề xuất danh mục nên cắt.',
    guard: 'Số trong câu trả lời phải khớp số công cụ trả về, lệch tối đa 1% hoặc 1.000đ; câu lệch bị chặn trước khi hiện.',
  },
  {
    task: 'Hỏi "nếu…" để mô phỏng',
    rule: 'Người dùng tự kéo từng nút.',
    llm: '"Bớt ăn ngoài 20%, mua tai nghe 2 triệu ngày 15" thành kịch bản; các nút tự chỉnh.',
    guard: 'Kịch bản bị kẹp vào danh mục có thật và ngày trong kỳ; kết quả mô phỏng do code tính.',
  },
  {
    task: 'Đọc ảnh và lời nói',
    rule: 'Phải gõ từng khoản.',
    llm: 'Đọc ảnh hoá đơn, ảnh tin nhắn chốt đơn, câu "sáng cà phê 35k, trưa cơm 50k" thành các khoản chi.',
    guard: 'Chỉ đề xuất; người dùng bấm Lưu mới ghi.',
  },
  {
    task: 'Nội dung không khớp từ khoá',
    rule: 'Xếp vào "Khác".',
    llm: 'Đọc nội dung chuyển khoản để đoán nhãn khi không có dấu hiệu nào khác.',
    guard: 'Bỏ tên người nhận trước khi gửi; người dùng đổi nhãn thì lần sau Ví theo lựa chọn đó.',
  },
  {
    task: 'Lời lẽ',
    rule: 'Một câu mẫu cho mọi người.',
    llm: 'Nhận xét kịch bản, nhắc nợ theo giọng lịch sự / thân thiện / vui, giọng đọc tiếng Việt tự nhiên.',
    guard: 'Mô hình chỉ thấy chỗ trống {TEN} {SO_TIEN}, không thấy tên, số tiền hay số tài khoản.',
  },
];

const TECH: { term: string; body: string }[] = [
  { term: 'Tool calling', body: 'Mô hình lập kế hoạch rồi gọi các công cụ chỉ đọc trên dữ liệu của đúng người dùng; tham số công cụ được kiểm bằng schema.' },
  { term: 'Bộ tính tất định', body: 'Mọi con số tài chính do code tính từ giao dịch thật. Mô hình chỉ diễn đạt lại kết quả công cụ trả về.' },
  { term: 'Number guard', body: 'Đối chiếu mọi số tiền trong câu trả lời với số công cụ trả về; câu lệch bị chặn và thay bằng mẫu câu đúng số.' },
  { term: 'Lọc chèn lệnh', body: 'Chặn trước khi tới mô hình các câu chèn lệnh, đòi đổi vai, đòi lộ hướng dẫn hệ thống hoặc hỏi dữ liệu người khác.' },
  { term: 'Giới hạn và dự phòng', body: 'Mỗi lượt tối đa 4 giây và 6 lần gọi công cụ, tự sửa một lần khi bị chặn; lỗi hay quá giờ thì lui về câu trả lời tất định.' },
  { term: 'Không khoá nhà cung cấp', body: 'Chạy được với OpenAI, Anthropic hoặc mô hình tự host qua vLLM; test và CI dùng bản giả lập, không gọi mạng.' },
  { term: 'Đánh giá tự động', body: 'Bộ đánh giá ý định, câu trả lời, hội thoại nhiều lượt và 26 kịch bản tấn công red-team.' },
];

const ROADMAP: { phase: string; title: string; items: string[] }[] = [
  {
    phase: 'Giai đoạn 1',
    title: 'Mini-app trong MoMo',
    items: [
      'Thay nhập tay và CSV bằng luồng giao dịch đã được MoMo tự ghi và phân loại.',
      'Ví là lớp hành động trên đó: tái phân bổ, mô phỏng, chuỗi ngày, trợ lý.',
      'Đăng nhập bằng tài khoản MoMo, không cần đăng ký riêng.',
    ],
  },
  {
    phase: 'Giai đoạn 2',
    title: 'Gắn vào luồng thanh toán',
    items: [
      'Nút "Chia cho nhóm" ngay sau mỗi giao dịch MoMo; trả lại bằng chuyển tiền MoMo hoặc VietQR, đối chiếu từ dữ liệu tiền về thật.',
      'Số dư ngân hàng lấy qua liên kết ngân hàng sẵn có của MoMo thay cho bản mô phỏng.',
      'Ưu đãi MoMo thật thay dữ liệu mẫu, gợi ý theo kịch bản mô phỏng của từng người.',
    ],
  },
  {
    phase: 'Giai đoạn 3',
    title: 'Mở rộng đối tượng',
    items: [
      'Sinh viên: kỳ theo tiền gia đình gửi hoặc học bổng; chia tiền phòng trọ.',
      'Người thu nhập không đều: kỳ linh hoạt theo lần nhận tiền.',
      'Gia đình và cặp đôi: ngân sách chung; giữ chuỗi cùng nhau, chỉ báo "sắp vượt" chứ không lộ số tiền.',
    ],
  },
];

const KPIS: { name: string; how: string; now: string }[] = [
  { name: 'Tỉ lệ người dùng giữ chi trong ngân sách tới cuối kỳ', how: 'So nhóm có Ví với nhóm chỉ có cảnh báo, thử nghiệm A/B 4 tuần', now: 'Kế hoạch' },
  { name: 'Cảnh báo dẫn tới hành động trong 24 giờ', how: 'Tái phân bổ, giảm chi danh mục đó, hoặc dời khoản dự định', now: 'Đã lưu lịch sử tái phân bổ' },
  { name: 'Độ dài chuỗi ngày và tỉ lệ quay lại mỗi tuần', how: 'Theo hồ sơ thói quen', now: 'Đã tính trong app' },
  { name: 'Tỉ lệ giữ nguyên gợi ý danh mục / nhãn', how: 'Đo chất lượng gợi ý, không lưu nội dung giao dịch', now: 'Đã ghi log' },
  { name: 'Thời gian thu hồi tiền nhóm', how: 'Từ lúc chia tới khi mọi người trả xong', now: 'Đã có dữ liệu trong khoản chia' },
];

export function HowItWorks() {
  return (
    <div className="min-h-screen bg-canvas text-heading">
      <header className="mx-auto flex max-w-[880px] items-center justify-between px-5 py-5">
        <Link href="/" className="inline-flex items-center gap-2 text-[15px] font-semibold text-heading hover:text-primary">
          <Icon name="arrow-left" size={18} /> {APP_NAME}
        </Link>
        <Link href="/demo" className="rounded-full bg-primary px-4 py-2 text-[14px] font-semibold text-white hover:bg-accent">
          Dùng thử demo
        </Link>
      </header>

      <main className="mx-auto max-w-[880px] space-y-12 px-5 pb-20 pt-4">
        <section>
          <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-primary">Ví và MoMo</p>
          <h1 className="mt-2 text-[clamp(28px,4.4vw,40px)] font-bold leading-[1.12] tracking-[-0.02em]">Một lớp hành động trên dữ liệu chi tiêu MoMo đã có</h1>
          <p className="mt-3 max-w-[64ch] text-[16px] leading-relaxed text-body">
            MoMo đã ghi và phân loại giao dịch, cho đặt ngân sách và cảnh báo khi sắp vượt. {APP_NAME} không làm lại phần đó. Ví giúp người dùng làm gì ngay khi
            thấy cảnh báo, thử trước khi chi, và giữ thói quen đủ lâu để thay đổi.
          </p>
        </section>

        <Section title="Hành trình 6 bước trong app" lead="Mỗi bước dẫn sang bước sau, thay vì một loạt tính năng rời rạc.">
          <ol className="grid gap-2 sm:grid-cols-3">
            {JOURNEY.map((j, i) => (
              <li key={j.title} className="flex gap-3 rounded-panel bg-white p-4 shadow-panel">
                <span className="num grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blush text-[14px] font-bold text-primary">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold">{j.title}</span>
                  <span className="block text-[13.5px] leading-snug text-body">{j.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Ví thêm gì so với Quản lý Chi tiêu hiện có">
          <ul className="grid gap-3 sm:grid-cols-2">
            {DIFF.map((d) => (
              <li key={d.title} className="rounded-panel bg-white p-5 shadow-panel">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-blush text-primary">
                  <Icon name={d.icon} size={20} />
                </span>
                <h3 className="mt-3 text-[16px] font-semibold">{d.title}</h3>
                <p className="mt-1 text-[14.5px] leading-relaxed text-body">{d.body}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section
          title="Mô hình ngôn ngữ làm gì mà luật cố định không làm được"
          lead="Số liệu tài chính luôn do code tính, để không bao giờ sai tiền. Mô hình ngôn ngữ lo phần hiểu người và nói với người. Bỏ mô hình đi, app vẫn chạy bằng luật và mẫu câu, nhưng mất các việc dưới đây."
        >
          <div className="overflow-hidden rounded-panel bg-white shadow-panel">
            <table className="w-full border-collapse text-left text-[14px]">
              <thead className="bg-well text-[12.5px] font-semibold text-body">
                <tr>
                  <th className="px-4 py-3">Việc</th>
                  <th className="px-4 py-3">Chỉ có luật</th>
                  <th className="px-4 py-3">Có mô hình ngôn ngữ</th>
                  <th className="hidden px-4 py-3 md:table-cell">Lớp an toàn</th>
                </tr>
              </thead>
              <tbody>
                {LLM_ROWS.map((r) => (
                  <tr key={r.task} className="border-t border-line align-top">
                    <td className="px-4 py-3 font-semibold">{r.task}</td>
                    <td className="px-4 py-3 text-body">{r.rule}</td>
                    <td className="px-4 py-3">
                      {r.llm}
                      <span className="mt-1 block text-[12.5px] text-body md:hidden">{r.guard}</span>
                    </td>
                    <td className="hidden px-4 py-3 text-body md:table-cell">{r.guard}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[13.5px] leading-relaxed text-body">
            Lớp an toàn chung: lọc chèn lệnh tiếng Việt và tiếng Anh, kiểm câu trả lời trước khi gửi (đường link, số điện thoại, lộ hướng dẫn hệ thống, tự nhận đã ghi dữ
            liệu), công cụ chỉ đọc, mọi thay đổi ngân sách phải xem trước và xác nhận. Không gửi tên, email hay tên nơi chi tới mô hình. Mô hình lỗi hoặc quá giờ thì
            lui về luồng cố định.
          </p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {TECH.map((t) => (
              <div key={t.term} className="rounded-panel bg-white p-4 shadow-panel">
                <dt className="text-[14.5px] font-semibold">{t.term}</dt>
                <dd className="mt-1 text-[13.5px] leading-snug text-body">{t.body}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title="Lộ trình đưa vào MoMo">
          <ol className="grid gap-3 md:grid-cols-3">
            {ROADMAP.map((p) => (
              <li key={p.phase} className="rounded-panel bg-white p-5 shadow-panel">
                <p className="text-[12.5px] font-semibold text-primary">{p.phase}</p>
                <h3 className="mt-1 text-[16px] font-semibold">{p.title}</h3>
                <ul className="mt-2 space-y-1.5">
                  {p.items.map((it) => (
                    <li key={it} className="flex gap-2 text-[14px] leading-snug text-body">
                      <Icon name="check" size={15} className="mt-0.5 shrink-0 text-success" /> <span>{it}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Đo tác động" lead="Chưa có số đo người dùng thật. Đây là các chỉ số sẽ theo dõi và phần đã có sẵn trong app để đo.">
          <ul className="divide-y divide-line overflow-hidden rounded-panel bg-white shadow-panel">
            {KPIS.map((k) => (
              <li key={k.name} className="grid gap-1 px-4 py-3 sm:grid-cols-[1.3fr_1.3fr_0.8fr] sm:gap-4">
                <span className="text-[14.5px] font-semibold">{k.name}</span>
                <span className="text-[14px] text-body">{k.how}</span>
                <span className="text-[13px] font-semibold text-primary sm:text-right">{k.now}</span>
              </li>
            ))}
          </ul>
        </Section>

        <section className="rounded-panel bg-white p-6 text-center shadow-panel">
          <h2 className="text-[20px] font-bold tracking-[-0.01em]">Thử hai kịch bản chính trong 2 phút</h2>
          <p className="mx-auto mt-2 max-w-[60ch] text-[14.5px] text-body">
            demo1: Ăn uống đang 88%, thêm một bữa lẩu 390.000đ là vượt, Ví đề xuất lấy bù từ Giải trí. demo2: đang giữ chuỗi 6 ngày, chi trong mục tiêu là chạm mốc 7.
            Mỗi lần mở demo là một bản dữ liệu riêng.
          </p>
          <Link href="/demo" className="mt-4 inline-flex min-h-[46px] items-center rounded-full bg-primary px-6 text-[15px] font-semibold text-white hover:bg-accent">
            Mở demo
          </Link>
        </section>
      </main>
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-[clamp(22px,3vw,28px)] font-bold leading-tight tracking-[-0.02em]">{title}</h2>
      {lead && <p className="mt-2 max-w-[70ch] text-[15px] leading-relaxed text-body">{lead}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
