# Quyết định sản phẩm

Mỗi mục ghi phương án đã chọn và lý do, 1–2 câu. Mục mới thêm ở cuối.

## 2026-11-27 · Landing page (`/`)

- **Phương án:** landing sáng theo bố cục của marketlab.vn (hero căn giữa, preview sản phẩm dưới CTA, bento 8/4 · 6/6 · 4/8, quy trình 3 bước, hỏi đáp, CTA cuối), font Manrope tự host có dấu tiếng Việt, nhưng **giữ palette MoMo** (hồng tím `primary`/`accent`) thay cho màu xanh của trang tham chiếu.
  **Lý do:** bố cục SaaS quen mắt giúp giám khảo hiểu sản phẩm trong vài giây, còn màu MoMo giữ nhận diện của cuộc thi và đúng brief.
- **Phương án:** preview ở hero là màn hình chính thật thu nhỏ, có 4 nút tình huống (Còn xanh / Chạm 90% / Vượt ngân sách / Giữ streak) để khách tự đổi nét mặt của Ví; mọi số trên landing đều ghi rõ là minh họa, không có testimonial hay số người dùng.
  **Lý do:** chứng minh ý tưởng "nhìn mặt là biết" ngay màn đầu thay vì kể bằng chữ, và không bịa bằng chứng.

## 2026-11-27 · Nhân vật trợ lý "Ví"

- **Phương án:** Ví là một chiếc ví bóp có khóa bấm hai bi và tấm thẻ ló ra, thân hồng tím; một SVG duy nhất với 4 nét mặt: thảnh thơi, lo lắng (chạm 90%), hoảng (vượt 100%), ăn mừng (streak ≥ 3 ngày). Không dựa trên linh vật nào của MoMo.
  **Lý do:** hình chiếc ví nói ngay "đây là chuyện tiền", và một SVG đổi trạng thái gần như không tốn chi phí tải hay vẽ.
- **Phương án:** nét mặt và câu nói do hàm thuần `moodOf()` (`shared/src/mood.ts`) suy ra từ `status` mà `/api/dashboard` đã trả về, thứ tự ưu tiên: vượt > chạm 90% > streak > còn xanh; danh mục Hóa đơn chỉ làm Ví đổi mặt khi **vượt**, không tính mức 90%.
  **Lý do:** không cần API hay LLM mới nên luôn đúng số; Hóa đơn là chi cố định đóng một lần mỗi tháng, chạm 90% là bình thường (seed demo1 đang 95,8%).
- **Phương án:** streak là tham số tùy chọn; demo2 dùng 6 ngày theo seed cho tới khi có API streak.
  **Lý do:** không đổi contract và không làm thay phần streak của frontend.

## 2026-11-27 · Màn demo (`/demo`)

- **Phương án:** giao diện điện thoại kiểu app ngân hàng (đầu màn hồng tím có Ví nói một câu, thẻ "còn chi được", 4 thao tác nhanh, danh sách danh mục, nút + ở giữa thanh điều hướng); desktop đặt trong khung máy kèm hướng dẫn kịch bản, mobile chiếm toàn màn hình.
  **Lý do:** giám khảo chấm trên điện thoại nên màn demo phải giống app thật, còn trên máy tính vẫn xem được trọn kịch bản.
- **Phương án:** mỗi lần chọn tài khoản gọi `/api/demo/clone` để có bản sao riêng; API không phản hồi (Render đang ngủ) thì chuyển sang dữ liệu dựng sẵn chạy trong trình duyệt, có thanh báo và nút "Kết nối lại".
  **Lý do:** nhiều giám khảo bấm cùng lúc không phá cảnh A của nhau, và demo không bao giờ trắng màn.
- **Phương án:** cảnh A chạy trọn trong app: thêm chi → cảnh báo → sheet "Gỡ phần vượt" với 3 gợi ý → áp dụng → toast giờ VN; `/demo?account=demo1|demo2` mở thẳng tài khoản.
  **Lý do:** đúng AC US-03 và cho phép gửi link thẳng tới từng kịch bản chấm.
- **Phương án:** thanh tiến độ dùng 4 màu tách khỏi màu thương hiệu: xanh lá (dưới 70%), vàng (70–90%), cam đậm (từ 90%), đỏ (vượt); Hóa đơn chạm 90% hiện thanh xám kèm nhãn "Chi cố định".
  **Lý do:** nhìn là phân biệt được mức cảnh báo, và thanh số liệu không mâu thuẫn với câu "Mọi thứ vẫn xanh" của Ví.

## 2026-11-28 · Khung app sau đăng nhập (T10)

- **Phương án:** các màn theo Navigation Map của spec (`/dashboard`, `/suggestions`, `/chat`, `/streak`, `/reallocation`, `/budget/setup`, `/onboarding`) chạy trong một `AppShell` chung, cần đăng nhập, thiếu phiên thì về `/auth?redirect=…`; `/demo` giữ nguyên làm lối vào cho giám khảo.
  **Lý do:** AC và deep link của spec (ví dụ `/reallocation?category=X`) cần route thật, còn khung điện thoại của demo vẫn là cách trình bày tốt nhất trên desktop.
- **Phương án:** router tự viết (`useSyncExternalStore` trên History API) và toast tự làm thay cho react-router / react-hot-toast mà FLOW gợi ý.
  **Lý do:** app chỉ có ~10 route tĩnh với query string; không thêm thư viện UI (Change Boundaries #10), toast theo đúng DESIGN.md, thời lượng 3 s / 5 s theo FLOW.
- **Phương án:** `/chat` giờ nằm sau đăng nhập, không tự đăng nhập demo1 nữa.
  **Lý do:** spec yêu cầu mọi route trừ `/` và `/auth` cần JWT; link `/chat` vẫn chạy, chỉ qua `/auth` một lần.
- **Phương án:** đăng nhập trong app lưu localStorage (sống theo hạn JWT 7 ngày, đúng FLOW 1), bản sao của `/demo` vẫn lưu sessionStorage; tab nào có sessionStorage thì dùng nó trước, đăng nhập trong app thì xoá nó đi.
  **Lý do:** người dùng thật không phải đăng nhập lại mỗi tab, còn mỗi tab demo vẫn là một tài khoản riêng (Change Boundaries #7).
- **Phương án:** thanh dưới có 4 tab (Tổng quan, Gợi ý, Trợ lý, Streak) quanh nút thêm chi nổi ở giữa; Cài đặt / Thiết lập ngân sách và Đăng xuất là icon ở góc trên Tổng quan.
  **Lý do:** FLOW 2.1 liệt kê 5 mục nhưng nút thêm chi ở giữa là thiết kế đã chốt, và US-02 đặt Cài đặt ở góc trên phải.

## 2026-11-28 · Đăng ký / đăng nhập email (T06)

- **Phương án:** băm mật khẩu bằng bcrypt như spec 2.3 (cost 10), qua gói `bcryptjs`; mật khẩu dài hơn 72 byte bị từ chối (400).
  **Lý do:** `bcryptjs` cho hash `$2b$` chuẩn mà không cần build native module trên Render và Docker; bcrypt chỉ đọc 72 byte đầu nên chặn sớm thay vì âm thầm cắt mật khẩu.
- **Phương án:** `demo1@test.com` / `demo2@test.com` với mật khẩu `demo123` (spec 5.4) đăng nhập được qua form, nhưng mỗi lần đăng nhập mở một bản sao riêng như nút một chạm; email demo không đăng ký đè được; DEMO_MODE tắt thì email demo coi như chưa có tài khoản.
  **Lý do:** giám khảo gõ tài khoản trong user guide vẫn không phá cảnh A của nhau (Change Boundaries #7).
- **Phương án:** email duy nhất bằng unique index một phần `users_email_real` (chỉ tài khoản có `demo_template` null), email lưu chữ thường; API giữ 404 "Chưa có tài khoản với email này" và 401 "Email hoặc mật khẩu không đúng" như FLOW 1.3, có rate limit 20 lần / 15 phút / IP cho 2 route auth.
  **Lý do:** bản sao demo dùng chung email mẫu nên không đặt unique toàn bảng; unique ở DB chặn cả 2 lần đăng ký trùng chạy song song; 404 tách riêng là yêu cầu của spec, rate limit hạn chế dò email và đoán mật khẩu.
- **Phương án:** đăng ký xong vào `/onboarding`; đăng nhập theo `has_budget` (false → `/onboarding`, true → trang đang định mở). Landing có thêm link "Đăng nhập" ở header và menu mobile, CTA chính vẫn là "Dùng thử demo".
  **Lý do:** đúng FLOW 1.2–1.3, và giám khảo muốn thử app thật vẫn tìm được lối vào mà không đổi thông điệp chính của landing.

## 2026-11-28 · Ngân sách và onboarding (US-02, FLOW 1.4)

- **Phương án:** một form ngân sách dùng chung cho onboarding bước 2 và `/budget/setup`; ô tiền nhận `2000000`, `2.000.000`, `2,000,000`, `2 000 000`, còn `-500000`, `abc`, `0` thì viền đỏ + "Vui lòng nhập số tiền hợp lệ." và khoá nút lưu; để trống = không đặt ngân sách. Nhãn và icon của 6 danh mục mặc định do server quyết định; danh mục tự tạo có tên + icon từ 6 preset (thêm `paw`, `gift`, `heart`, `book`, `coffee` vào Icon.tsx).
  **Lý do:** đúng AC US-02 (gõ chữ hay số âm phải báo lỗi chứ không lặng lẽ bỏ), không ai đổi được tên "Ăn uống" thành thứ khác qua API.
- **Phương án:** `GET /api/budget` cho tháng chưa lưu thì điền sẵn theo tháng trước (`copiedFrom`), Tổng quan hiện thẻ "Chưa có ngân sách tháng N" + nút Thiết lập ngân sách khi tháng này chưa có hạn mức nào.
  **Lý do:** kỳ chấm kéo qua 1/12; ngân sách tháng 11 của người dùng thật không tự áp sang tháng 12, nên sang tháng chỉ cần một lần bấm Lưu thay vì nhập lại từ đầu.
- **Phương án:** onboarding bước 3 chỉ có "Dùng dữ liệu mẫu" (giao dịch theo đúng ngân sách vừa đặt, ghi chú "Dữ liệu mẫu", mọi thanh còn xanh, chỉ chạy khi tháng này chưa có giao dịch) và "Bỏ qua"; nhập CSV để sau.
  **Lý do:** người dùng mới thấy ngay app hoạt động trên số của chính họ, dữ liệu mẫu ghi rõ nhãn (DESIGN.md: không trình bày số mẫu mà không ghi chú).
- **Phương án:** toast sau khi chuyển màn dùng `flash()` của AppShell ("Đã lưu ngân sách tháng MM/YYYY", "Thiết lập xong! Chào mừng bạn đến …"); đổi token ở tab khác thì tab đang mở tải lại.
  **Lý do:** chuyển màn xoá toast cũ nên toast phải hẹn cho màn kế tiếp; không tải lại thì tab cũ hiện số của tài khoản A nhưng ghi khoản chi vào tài khoản B.

