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

## 2026-11-28 · Xem tháng trước trên Tổng quan (US-01, FLOW 2.3)

- **Phương án:** bộ chọn "← Tháng MM/YYYY →" nằm đầu thẻ tóm tắt (không đặt trong dải hồng có Ví); tháng đang xem lưu ở `?month=YYYY-MM` và đổi tháng bằng `replace` nên nút Back vẫn về màn trước; lùi tối đa 12 tháng, không tiến quá tháng này, `?month=` sai hay ngoài khoảng thì về tháng này.
  **Lý do:** đầu màn là Ví + một câu (Change Boundaries #2); để trong URL thì tải lại hay gửi link vẫn mở đúng tháng.
- **Phương án:** tháng đã qua chỉ để xem: chip "Đã qua", thanh tổng màu trung tính, "Còn dư cuối tháng" / "Vượt ngân sách", không có nút "Xem gợi ý", nút + trên thanh dưới bị khoá, 4 thao tác nhanh thay bằng "Về tháng này". Ví vẫn nói về tháng này.
  **Lý do:** đúng FLOW 2.3 (không badge, không thêm giao dịch); `moodOf()` viết câu theo "tháng này" nên áp vào tháng cũ sẽ sai nghĩa, còn Ví là trợ lý của hiện tại.

## 2026-11-28 · Màn tái phân bổ `/reallocation?category=X` (US-03, FLOW 3.2–3.4)

- **Phương án:** trong app, mọi lối vào tái phân bổ mở trang riêng thay cho bottom sheet: thêm chi làm vượt thì chuyển thẳng tới trang; chạm 90% thì toast "Ngân sách … còn lại …" có nút "Xem gợi ý"; badge "Xem gợi ý" hiện khi vượt hoặc từ 90% (trừ Hóa đơn ở 90–100%). `/demo` vẫn dùng sheet.
  **Lý do:** spec có route và deep link riêng (push notification sẽ mở link này), một chỗ code cho mọi lối vào; Hóa đơn chạm 90% là bình thường (The Fixed Cost Rule).
- **Phương án:** trang có 4 trạng thái: vượt (2–3 gợi ý, "Áp dụng gợi ý này", "Bỏ qua tất cả", "Lần tái phân bổ gần nhất: DD/MM HH:MM"), không còn nguồn ("Hầu hết ngân sách…" + "Điều chỉnh tổng ngân sách tháng này" → `/budget/setup`), chưa vượt (còn lại bao nhiêu + "Xem gợi ý chi tiêu với …đ"), vừa áp dụng (hạn mức mới của 2 danh mục). "Bỏ qua tất cả" gọi API dismiss rồi về Tổng quan; badge vẫn còn vì vẫn đang vượt, nhưng thêm chi tiếp không mở lại trang.
  **Lý do:** đúng AC US-03; dismiss lưu ở server (không phải localStorage như FLOW 3.4) nên đổi máy hay tab vẫn không bị nhắc lại.
- **Phương án:** sau khi áp dụng, nút "Khám phá với ngân sách mới" chỉ hiện khi danh mục còn tiền; nếu vừa đủ (luôn đúng với thuật toán spec vì chuyển đúng bằng phần vượt) thì hiện ghi chú và nút "Về Tổng quan".
  **Lý do:** ngân sách còn lại lúc đó là 0đ, mở màn gợi ý sẽ chỉ báo "ngân sách quá ít"; cần Tùng chốt "ngân sách mới" nghĩa là gì (hạn mức mới, phần vừa chuyển, hay mức chi theo ngày).

## 2026-11-28 · Màn gợi ý `/suggestions?category=X&budget=Y` (US-04, FLOW 4.1–4.4)

- **Phương án:** lưới 2 cột card dọc (ảnh, tên, giá, ★ rating, tag, nhãn nền tảng, "Xem trên …" mở tab mới), chip đổi danh mục kèm số còn dư; thiếu tham số thì chọn Ăn uống (hoặc danh mục còn dư nhiều nhất), ngân sách = phần còn lại tháng này. Giải trí và Di chuyển chưa có danh sách tuyển nên hiện link mở thẳng ứng dụng (spec 5.6); Hóa đơn, Khác không có nút "Khám phá".
  **Lý do:** đúng mô tả standalone của US-04; card mới làm theo DESIGN.md trong `RecGrid.tsx`, còn `RecCards.tsx` (carousel chat) để nguyên cho task L10 của Linh.
- **Phương án:** API trả thêm `reason` (`budget_too_low` | `no_match` | null); dưới 30.000đ hiện màn FLOW 4.4 ("Ngân sách … còn lại quá ít để gợi ý." + "Xem gợi ý tái phân bổ" / "Về Tổng quan").
  **Lý do:** web cần biết vì sao không có card thay vì đoán từ câu chữ; ngưỡng 30k theo `MIN_BUDGET` của API và AC US-04 ("Thử với 30k trở lên"), không phải 20k của FLOW 4.4, để chat và màn gợi ý nói cùng một điều.
- **Phương án:** dưới lưới card ghi rõ "Danh sách mẫu để minh họa, quán và sản phẩm chưa lấy từ các ứng dụng thật" kèm câu disclaimer giá của spec.
  **Lý do:** `recommendations.json` là dữ liệu mẫu (`verified:false`, ảnh placeholder, link trang chủ); DESIGN.md cấm trình bày số liệu mẫu không có nhãn.

## 2026-11-28 · Streak (US-05, FLOW 6)

- **Phương án:** streak tính lại từ giao dịch mỗi lần gọi `GET /api/streak`, không có cron 23:59; hôm nay được cộng ngay khi đã chi mà vẫn trong mục tiêu, vượt thì không cộng và từ mai streak về 0; ngày không chi bỏ qua (không phạt, không cộng); tháng chưa có ngân sách thì dừng đếm. Huy hiệu 7/14/30 ngày trao lúc đọc, lưu vĩnh viễn (`badges`), `just_earned` để web ăn mừng đúng một lần.
  **Lý do:** Render free tier ngủ nên cron không tin được; cộng ngay trong ngày thì giám khảo thấy được mốc 7 ngày của demo2 (spec 5.4) thay vì phải chờ qua 23:59.
- **Phương án:** mục tiêu ngày = (tổng ngân sách − chi cố định) / số ngày trong tháng, làm tròn 1.000đ, và chi cố định không tính vào số đã chi trong ngày; người dùng đặt mức riêng thì áp dụng từ ngày đặt trở đi (`users.daily_goal`, migration 0002).
  **Lý do:** theo storyboard seed (≈170.000đ cho demo2) và The Fixed Cost Rule: đóng tiền điện một lần không được làm gãy streak. Spec 2.5 ghi "tổng ngân sách / số ngày" (210.000đ ở ví dụ FLOW 6.1), cần Tùng chốt.
- **Phương án:** seed demo2 bỏ các giao dịch tháng trước rơi vào 8 ngày storyboard.
  **Lý do:** giao dịch tháng trước rải đều cả tháng nên vào ngày 1–3 của tháng mới chúng làm gãy streak 6 ngày; test kiểm tra mọi ngày từ 10/2026 tới 01/2027.
- **Phương án:** chưa làm push notification 20:00; câu nhắc của FLOW 6.4 hiện trên màn `/streak` theo trạng thái hôm nay. `/demo` cũng lấy streak từ API, offline vẫn dùng `DEMO_STREAK`.
  **Lý do:** push cần service worker + lịch gửi phía server, không chạy được trên Render free; câu nhắc trong app vẫn đúng nội dung spec.

## 2026-11-27 · Daily streak cá nhân hóa

- **Phương án:** mục tiêu ngày và các mốc streak không cố định mà điều chỉnh theo tỉ lệ ngày vượt mục tiêu trong 30 ngày gần nhất của từng người: ít vượt (≤ 10%) có mốc 7 · 14 · 30 · 60; đang tập (≤ 35%, hoặc chưa đủ dữ liệu) có mốc 3 · 7 · 14 · 30; hay vượt (> 35%) có mốc 2 · 4 · 7 · 14 · 30 và mục tiêu ngày được nới tạm (tối đa +20%, không vượt phần ngân sách còn lại), siết dần 5% sau mỗi mốc đạt được.
  **Lý do:** người hay vượt cần chiến thắng nhỏ sớm để có động lực bám tiếp, còn người ít vượt cần mốc xa hơn để streak còn ý nghĩa; con số do hệ thống tính nên luôn giải thích được và không phụ thuộc vào trợ lý.
- **Phương án:** hồ sơ và mức nới được tính theo tuần (bắt đầu thứ hai), chỉ từ dữ liệu trước tuần đó; mức nới trừ 5% cho mỗi mốc mà chuỗi đã chạm vào đầu tuần.
  **Lý do:** hồ sơ đổi tối đa một lần mỗi tuần mà không cần lưu thêm bảng hay chạy cron, và mục tiêu của những ngày đã qua không bị tính lại làm gãy chuỗi.
- **Phương án:** huy hiệu đã đạt ở thang cũ luôn được giữ; mốc thấp hơn chuỗi hiện tại (ví dụ khi thang đổi sang mốc sớm hơn) được trao lặng lẽ, chỉ mốc vừa chạm hôm nay mới hiện lời chúc. Ví ăn mừng từ mốc đầu tiên trong thang của từng người thay cho ngưỡng cố định 3 ngày.
  **Lý do:** người dùng không mất thành quả khi đổi hồ sơ, và không bị chúc mừng dồn dập cho những mốc đã qua.
- **Phương án:** seed demo có lịch sử rõ ràng: Minh Anh hay vượt (hôm qua luôn có bữa lẩu vượt mục tiêu nên streak ≤ 1), Quang Huy chi đều và cứ 5 ngày vượt 1 (hồ sơ đang tập, 6 ngày đã qua mốc 3, chi thêm trong mục tiêu là chạm mốc 7).
  **Lý do:** giám khảo thấy hai thang mốc khác nhau ở hai tài khoản vào bất kỳ ngày nào, và cảnh A không bị Ví ăn mừng chen vào.

## 2026-11-29 · Bù phần còn thiếu so với FLOW 1.4, 2.2, 5.5, 5.8

- **Phương án:** onboarding bước 3A nhập CSV `date,amount,category,merchant,description`: web đọc file, xem trước 5 dòng đầu; `POST /api/transactions/import` nhận nguyên nội dung file (`text/csv`), đọc lại bằng cùng hàm `parseTransactionsCsv` (`shared/src/csv.ts`) và ghi bằng một câu INSERT; có dòng sai thì 400, không lưu dòng nào. Chấp nhận thêm dấu `;`, BOM, ngày `DD/MM/YYYY`, số `45.000`, danh mục không dấu; ngày từ đầu tháng 12 tháng trước tới hôm nay, tối đa 500 dòng / 256 KB. Template tải về sinh theo tháng hiện tại.
  **Lý do:** spec 3.1 và 5.3 có nhập CSV; một hàm cho cả xem trước và server nên hai bên báo cùng lỗi, all-or-nothing tránh nhập dở dang rồi nhập lại bị trùng. Body `text/csv` thay cho multipart của spec để API không thêm thư viện upload, file chỉ là văn bản nhỏ.
- **Phương án:** Tổng quan lần đầu sau onboarding hiện 4 tooltip (Ví, thẻ còn chi được, danh mục, nút +) bằng `components/Tour.tsx`: cờ `vi_tour_pending` trong localStorage do onboarding đặt, xem xong hoặc "Bỏ qua" thì xoá; lớp tối là SVG mask khoét lỗ, Esc để đóng.
  **Lý do:** FLOW 1.4 và spec 3.1 ("Tutorial tooltip ngắn"); chỉ bật sau onboarding để bản sao demo của giám khảo (mỗi lần đăng nhập là user mới) không bị tour chặn cảnh A.
- **Phương án:** sheet thêm chi trong app có Tên nơi, Ngày (mặc định hôm nay, từ đầu tháng tới hôm nay), Ghi chú; API từ chối ngày ngoài khoảng đó. `/demo` giữ sheet cũ.
  **Lý do:** FLOW 2.2 và spec 5.3; tháng đã qua chỉ để xem (FLOW 2.3) nên không cho ghi lùi sang tháng trước, còn kịch bản chấm trên `/demo` cần ít bước nhất.
- **Phương án:** combo trong chat hiện full-width dưới câu trả lời (không vào carousel), có nút "Xem tất cả trên Shopee" mở link của combo; chat hết 20 lượt thì hiện "Phiên chat đã đạt giới hạn 20 tin nhắn." kèm nút "Bắt đầu phiên mới" (session_id mới, giữ lời chào, đếm lại từ 0). Câu `LIMIT_REPLY` của bot giữ nguyên văn spec.
  **Lý do:** FLOW 5.5, 5.8 và spec US-04 Screen elements; chỉ đụng `ComboCard`, `RecCard` để nguyên cho task L10.
- **Giữ nguyên, cần Tùng chốt:** lời chào chat không có tên (spec US-06 và Change Boundaries #8 ghi "Xin chào! Tôi có thể…", FLOW 5.1 ghi "Xin chào Minh Anh!"); nút "Khám phá với ngân sách mới" (mục 2026-11-28); ảnh và link thật trong `recommendations.json`.

## 2026-11-29 · Lịch sử giao dịch và Cài đặt

- **Phương án:** màn `/transactions` liệt kê khoản chi theo tháng, nhóm theo ngày, lọc theo danh mục; mở từ "Xem giao dịch" trên Tổng quan và từ Cài đặt. Khoản của tháng này chạm vào để sửa (dùng lại sheet thêm chi) hoặc xoá, xoá có nút Hoàn tác trong toast; tháng đã qua chỉ để xem. API thêm `GET /api/transactions?month=`, `PATCH` và `DELETE /api/transactions/:id`, cùng quy tắc ngày với lúc thêm; sửa làm danh mục chạm 90% hoặc vượt thì báo như khi thêm.
  **Lý do:** ghi nhầm số tiền hay danh mục là chuyện thường ngày, không sửa được thì ngân sách, nét mặt của Ví và streak đều sai theo; giữ quy tắc "tháng đã qua chỉ để xem" của FLOW 2.3 để số đã chốt không đổi.
- **Phương án:** màn `/settings` thay cho hai nút ngân sách và đăng xuất ở góc trên Tổng quan: ngân sách tháng này, lịch sử giao dịch, nhập CSV (dùng lại bước 3A của onboarding), mục tiêu ngày, xem lại hướng dẫn, ghi chú về dữ liệu và đăng xuất. Thanh điều hướng vẫn 4 tab và nút + ở giữa.
  **Lý do:** FLOW 2.1 có mục Cài đặt; đặt sau nút bánh răng thay vì tab thứ 5 để nút thêm chi vẫn nằm giữa thanh, và người đã qua onboarding vẫn nhập CSV được.

## 2026-11-29 · Cân màu và chuyển động cho app

- **Phương án:** nền app đổi từ hồng nhạt sang trung tính ngả mận rất nhẹ (`canvas`, `line`, `well`), magenta chỉ còn ở dải header, một hành động chính mỗi màn và tab đang chọn; thêm hai màu phụ lấy từ chính Ví: vàng khoá (streak, huy hiệu, Gợi ý) và bạc hà (trợ lý). Dải header dùng gradient magenta → mận có quầng orchid và ánh vàng thay cho nền phẳng. Lịch streak và ô trạng thái dùng nền nhạt 12–16% kèm chữ đậm thay cho ô đặc xanh/đỏ.
  **Lý do:** cả màn cùng một tông hồng làm magenta mất sức nhấn và lịch 30 ô xanh đỏ đặc quá gắt; màu phụ lấy từ Ví nên vẫn đúng palette MoMo, không thêm màu lạnh, và không đụng màu trạng thái ngân sách.
- **Phương án:** chuyển động bằng CSS + hook `useCountUp`, không thư viện: số "Còn chi được" chạy tới giá trị mới và thanh tiến độ nạp dần, màn mới trồi nhẹ 260ms, danh sách lệch nhịp có giới hạn, nút lún khi nhấn, tab đang chọn có nền viên thuốc, huy hiệu vừa đạt lướt sáng một lần. Giảm chuyển động thì tất cả nhảy thẳng tới trạng thái cuối.
  **Lý do:** khoảnh khắc đáng kể nhất là lúc thêm một khoản chi: thấy số tiền còn lại tụt đúng bằng khoản vừa chi cùng lúc Ví đổi nét mặt giúp hiểu nguyên nhân và kết quả mà không cần đọc bảng; các hiệu ứng còn lại ngắn để không bắt người dùng chờ.
- **Phương án:** rà lại toàn app: chưa đặt ngân sách thì Ví nói "Chưa có ngân sách tháng này. Đặt hạn mức để mình canh giúp nhé!" thay cho "Mọi thứ vẫn xanh"; màn Streak không hiện "còn N ngày tới mốc" khi chưa có mục tiêu ngày; ô nhập chỉ có một kiểu focus (viền magenta) thay vì viền cộng khung; card gợi ý trong chat chuyển sang token của hệ thống, chữ tối thiểu 11.5px.
  **Lý do:** người dùng mới không nên được trấn an về một ngân sách chưa tồn tại, và các chi tiết lệch hệ thống làm app trông chưa xong.
- **Phương án:** màn gốc của tab (Streak, Gợi ý) dùng tiêu đề lớn trên nền canvas; mức ưu tiên trong form ngân sách là nút chọn 3 mức thay cho ô select; thanh điều hướng dưới có bóng mờ hướng lên; số "Ngân sách còn lại" ở màn Gợi ý nằm trong một dải riêng.
  **Lý do:** tiêu đề lớn giúp phân biệt màn gốc với màn tập trung có nút quay lại; thấy cả 3 mức ưu tiên cùng lúc thì hiểu ngay mục nào sẽ bị lấy bớt trước, không phải mở danh sách.

## 2026-11-29 · Từ kịch bản demo sang MVP dùng thật

- **Phương án:** nút chính của landing (đầu trang, hero, cuối trang) dẫn tới đăng ký (`/auth?tab=register`), hoặc "Mở ứng dụng" khi đã đăng nhập; demo thành lựa chọn phụ.
  **Lý do:** người dùng thật đi theo FLOW 1 (đăng ký → onboarding → Tổng quan); demo vẫn giữ cho giám khảo nhưng không còn là con đường mặc định.
- **Phương án:** màn `/settings/account`: đổi tên, đổi mật khẩu (cần mật khẩu hiện tại), xoá tài khoản cùng toàn bộ dữ liệu (cần mật khẩu). API `GET/PATCH/DELETE /api/me`, `POST /api/me/password`; tài khoản demo chỉ đổi tên và khôi phục dữ liệu mẫu.
  **Lý do:** sản phẩm có tài khoản thật thì người dùng phải tự quản được mật khẩu và quyền xoá dữ liệu của mình.
- **Phương án:** dải "Mất kết nối mạng. Kiểm tra Wi-Fi và thử lại." khi trình duyệt offline, có mạng lại thì tự tải lại số liệu (Phụ lục B); trang 404 riêng; manifest PWA (tên, màu, icon 192/512, lối tắt Thêm khoản chi và Hỏi trợ lý), chưa có service worker.
  **Lý do:** đủ để cài app lên màn hình chính và không im lặng khi mất mạng; service worker và cache offline để sau vì dễ làm số liệu cũ hiện sai.

## 2026-11-29 · Landing theo bố cục fintech mới

- **Phương án:** hero chia đôi trong một khối nền sáng bo tròn: bên trái lời hứa, nút dạng viên thuốc và các nhãn tính năng; bên phải màn chính của app có Ví, thẻ số dư tối phía sau, hai vòng quỹ đạo và ba chip nổi (streak, chạm 90%, tái phân bổ). Phần xem 4 nét mặt thành mục riêng ngay sau hero. Thẻ tính năng xen kẽ bốn nền (trắng, mận, hồng nhạt, vàng khoá) có icon chìm; "Cách hoạt động" là dải magenta toàn chiều ngang với chữ "Ví Nhỏ" chìm khổng lồ; câu hỏi thường gặp dạng thẻ; lời mời cuối trang là banner sáng có Ví.
  **Lý do:** theo hai ảnh tham chiếu Linh gửi; chỉ mượn bố cục và cách nhấn, giữ màu MoMo (màu xanh lime và indigo của tham chiếu được thay bằng magenta và vàng khoá của Ví), không thêm logo đối tác hay số liệu không có thật.
- **Phương án:** viết lại toàn bộ nội dung landing theo giọng pitch deck: câu ngắn, dùng thuật ngữ kỹ thuật (mood engine, reallocation engine, number guard, adaptive streak, deterministic engine, fallback). H1 mới "Một nét mặt thay cho cả bảng báo cáo chi tiêu"; meta title và description đổi theo.
  **Lý do:** Linh yêu cầu nội dung chuyên nghiệp, súc tích; mọi câu vẫn chỉ nói điều hệ thống đang làm được (con số của phần Agent giữ nguyên, khớp code). Câu về dữ liệu gửi LLM sửa thành "không gửi tên, email hay merchant" vì công cụ giao dịch gần đây gửi từng khoản (số tiền, ngày), không chỉ số tổng hợp; menu dùng "Agent" thay cho "AI Agent" theo PRODUCT.md (trợ lý không tự gọi là AI).
- **Phương án:** bỏ mọi cụm "một nét mặt", "nét mặt thay cho…" khỏi landing, meta và manifest. Thông điệp chính chuyển sang giá trị cốt lõi: kiểm soát ngân sách trước khi chi vượt (cảnh báo 90%, tái phân bổ một chạm, agent trả lời bằng số liệu có căn cứ). Mục 4 nét mặt đổi thành "Trạng thái ngân sách, cập nhật theo từng giao dịch"; nhãn trạng thái là An toàn / Cảnh báo / Vượt hạn mức / Giữ streak.
  **Lý do:** Linh: mascot không phải giá trị cốt lõi, nhấn quá nhiều vào nó nghe thiếu chuyên nghiệp. Ví vẫn là chỉ báo trạng thái trong giao diện app, chỉ không còn là lời hứa của landing.

## 2026-11-29 · Đồ hoạ và hoạt hoạ cho streak

- **Phương án:** ngọn lửa SVG ba lớp lay lệch pha (chip streak trên Tổng quan, `/demo`, đầu màn Streak); huy hiệu là mề đay vàng khoá có ruy băng magenta và số ngày khắc giữa, chưa đạt thì xám, viền đứt, có ổ khoá; thanh tiến từ mốc vừa qua tới mốc kế tiếp, mỗi ngày còn thiếu một vạch; ô hôm nay trên lịch chưa chi thì có vòng sáng thở; chạm mốc thì mề đay rơi vào giữa màn, tia sáng và pháo giấy toả một lần rồi tự tắt sau 2,6 giây, thay cho toast có emoji.
  **Lý do:** streak là phần thưởng duy nhất của app nên cần cảm giác "đạt được" rõ ràng; mọi hiệu ứng chỉ bằng SVG + CSS, không thêm thư viện, tắt khi bật giảm chuyển động, và không chặn thao tác của người dùng.


## 2026-11-30 · Thử thách tuần

- **Phương án:** mỗi tuần (Thứ Hai đến Chủ Nhật, giờ VN) hệ thống đề xuất một thử thách cho danh mục hay vượt nhất của từng người: xếp theo số tuần vượt phần hạn mức tuần trong 4 tuần trước (bỏ Hoá đơn và danh mục không có hạn mức), thiếu dữ liệu thì theo tỉ lệ chi tháng này. Trần = min(phần hạn mức tuần, trung vị chi tuần × k), k theo hồ sơ streak (steady 0,85 · building 0,9 · recovering 0,95), không dưới 70% trung vị, làm tròn xuống 10.000đ. Người dùng nhận, đổi danh mục một lần, hoặc bỏ qua.
  **Lý do:** nối dài vòng tạo thói quen của streak bằng một mục tiêu cụ thể theo danh mục; mức lấy từ lịch sử của chính người đó nên vừa sức, và người hay vượt nhận mức nhẹ hơn như thang mốc streak.
- **Phương án:** API `GET /api/challenge`, `POST /api/challenge/{accept,swap,skip}`; bảng `weekly_challenges` (migration 0004). Đề xuất được tạo khi đọc, tuần đã qua được chốt ở lần đọc kế tiếp (không cron). Huy hiệu `challenge_1/3/5/10` theo số tuần thắng, chỉ trao cho tuần đã kết thúc. Contract thêm `ChallengeResponse`, `WeeklyChallenge`, `CHALLENGE_MILESTONES`, không đổi field cũ.
  **Lý do:** đúng ràng buộc không cron của Render free tier; chỉ chốt tuần đã đóng nên xoá giao dịch giữa tuần không lách được huy hiệu.

## 2026-11-30 · Tổng kết tháng

- **Phương án:** `GET /api/wrapped?month=YYYY-MM` (mặc định tháng trước, xem lại 12 tháng) trả tối đa 5 thẻ: danh mục chi nhiều nhất (% trên chi linh hoạt), ngày chi lớn nhất (gấp bao nhiêu lần trung vị ngày), số lần cân lại ngân sách, chuỗi streak dài nhất trong tháng, so với tháng trước (% tổng chi và danh mục giảm nhiều nhất). Chỉ có khi tháng đã kết thúc và có ít nhất 10 ngày ghi chi tiêu. Tính khi đọc, không lưu.
  **Lý do:** chi linh hoạt (không tính Hoá đơn và khoản thu) theo đúng quy ước của streak, để thẻ "chi nhiều nhất" nói điều người dùng còn điều chỉnh được; ngưỡng 10 ngày tránh tổng kết từ dữ liệu quá mỏng.
- **Phương án:** màn `/wrapped` dạng thẻ toàn màn trên nền dải magenta, chuyển thẻ bằng chạm, nút hoặc phím mũi tên, không tự chạy. Thẻ mời xem hiện trên Tổng quan từ ngày 1 tới ngày 7. Ảnh chia sẻ vẽ bằng canvas (Web Share, không hỗ trợ thì tải về) và chỉ có phần trăm, số ngày, số lần, không có số tiền hay tên.
  **Lý do:** dễ chia sẻ mà không lộ tài chính cá nhân; không tự chạy để người đọc chậm vẫn kịp và đúng yêu cầu giảm chuyển động. Câu diễn đạt hiện là câu mẫu, sẽ chuyển sang LLM qua bộ chặn số khi phần prompt sẵn sàng.

## 2026-11-30 · Chuỗi chung cho nhóm/cặp, thú nuôi và xu

- **Phương án:** nhóm 2 đến 5 người, vào bằng mã mời 6 ký tự (hết hạn sau 7 ngày), mỗi người tối đa một nhóm. Nhóm chốt một hạn mức ngày chung (không tính Hoá đơn); mỗi người được đặt mức riêng thấp hơn. Một ngày được giữ khi mọi thành viên chi trong mức, hoặc người vượt có miễn trừ đã duyệt; ngày không ai chi vẫn giữ. Ngày đã qua được chốt khi bất kỳ thành viên nào mở nhóm (không cron); người vượt mà chưa xin miễn thì ngày còn mở tới hết hôm sau.
  **Lý do:** tạo trách nhiệm chung mà không phạt vì lý do chính đáng; chốt lười đúng ràng buộc không cron, và chỉ chốt khi đã hết hạn xin miễn nên không ai bị đứt chuỗi oan vì người kia mở app sớm.
- **Phương án:** xin miễn chọn nhanh lý do (Mời bạn bè, Việc gấp, Sức khoẻ, Khác) kèm tối đa 120 ký tự, cho hôm nay hoặc hôm qua, tối đa 2 lần mỗi người mỗi tuần. Nhóm ≤ 3 người cần mọi người còn lại đồng ý, 4 đến 5 người cần quá bán. Hết hạn (cuối ngày hôm sau) mà chưa đủ phiếu thì tính là không duyệt.
  **Lý do:** Linh chốt "hết hạn là không duyệt" để không lạm dụng; giới hạn lượt tuần giữ cho miễn trừ là ngoại lệ.
- **Phương án:** riêng tư mặc định: thành viên chỉ thấy % hạn mức ngày của nhau; số tiền chỉ hiện khi chính người đó bật chia sẻ. Lý do xin miễn chỉ thành viên nhóm thấy và không gửi cho LLM. Nhắc nhẹ là câu soạn sẵn, mỗi người nhắc một người tối đa một lần mỗi ngày, hiện ở lần mở app kế tiếp.
  **Lý do:** chuyện tiền giữa bạn bè nhạy cảm; câu soạn sẵn tránh nội dung xấu và không cần kiểm duyệt.
- **Phương án:** thú nuôi "Mầm" của nhóm (sinh vật bạc hà có mầm lá, tách khỏi Ví): +10 XP mỗi ngày giữ, thưởng thêm ở mốc 3/7/14/30 ngày; giai đoạn theo XP tích luỹ (Trứng, Non, Lớn, Trưởng thành, Dạng hiếm) và không bao giờ tụt; tâm trạng theo chuỗi (đứt chuỗi thì buồn ngủ, không chết).
  **Lý do:** phần thưởng chung nhìn thấy được, không gây áy náy kiểu "thú chết".
- **Phương án:** xu là điểm trong app, không quy đổi ra tiền. Ngày đã chốt mà có ít nhất 1 giao dịch và chi trong mức: 1 xu cho mỗi 10.000đ còn dư, tối đa 20 xu/ngày. Tặng xu chỉ trong nhóm, mỗi người nhận tối đa 50 xu/ngày. Cửa hàng có đồ ăn (thú vui trong ngày) và phụ kiện (giữ vĩnh viễn, mua một lần mỗi nhóm); đồ không cộng XP. Trừ xu trong một giao dịch có khoá dòng nên không âm số dư.
  **Lý do:** thưởng cho việc chi ít mà vẫn ghi chép đầy đủ; XP chỉ đến từ ngày giữ chuỗi để không "mua" được sự lớn lên của thú.
- **Phương án:** API `/api/groups/*`, `/api/coins/gift`; 8 bảng mới (migration 0005); `Repo.groups` là một repo con riêng (MemoryGroupRepo, PgGroupRepo).
  **Lý do:** gom phần nhóm vào file riêng để không làm phình Repo chính, cả hai bản cài đặt chạy chung một bộ test.
- **Phương án:** sheet thêm khoản chi cảnh báo ngay khi khoản sắp lưu làm mình vượt hạn mức chung lần đầu trong ngày (không tính Hoá đơn), nói rõ chuỗi chung sẽ đứt nếu không được duyệt, và cho chọn "Gửi nhóm xin miễn khi lưu" kèm lý do nhanh. Không chặn việc lưu; chế độ "Ghi bằng lời" (lưu nhiều khoản) chưa có cảnh báo này.
  **Lý do:** nhắc đúng lúc sắp chi thay vì sau khi đã vượt; gộp xin miễn vào cùng thao tác để không phải mở thêm màn.

## 2026-11-30 · Đổi ngân sách ngay trong chat, xác nhận trước khi ghi

- **Phương án:** người dùng ra lệnh đổi hạn mức kỳ này trong chat ("đặt ngân sách ăn uống 3 triệu", "tăng giải trí thêm 200k", "chuyển 200k từ mua sắm sang ăn uống"). Trợ lý chỉ soạn bản xem trước (`budget_change`): mỗi danh mục hạn mức cũ → mới, phần chênh, đã chi, còn lại và mỗi ngày sau khi đổi, tổng ngân sách; tất cả do code tính (`services/budgetChange.ts`). Chỉ ghi khi người dùng bấm "Xác nhận" trên thẻ (`POST /api/chat/budget-change/confirm`) hoặc trả lời "đồng ý" ngay ở tin kế tiếp; "thôi"/"huỷ" hoặc nút Huỷ thì giữ nguyên. Câu chắc chắn (một danh mục + một số tiền, hoặc chuyển giữa hai danh mục) được đọc tất định ở router nên chạy cả khi không bật agent; câu phức tạp hơn để agent gọi tool `propose_budget_change`.
  **Lý do:** ADR-003 giữ nguyên tinh thần "model không tự ghi": model chỉ chọn danh mục và số tiền, việc ghi do code chạy sau một thao tác rõ ràng của người dùng. Mã đề xuất là token ký HMAC (user, kỳ, hạn 15 phút, từng thay đổi) giống phiên chờ OTP của liên kết ngân hàng, vì API chạy serverless nên không giữ được đề xuất trong RAM giữa hai request. Lúc xác nhận phải khớp lại từng hạn mức cũ (khác thì 409), nên không ghi đè thay đổi ở nơi khác và bấm lại lần hai không áp dụng hai lần. Chuyển giữa hai danh mục được ghi vào lịch sử tái phân bổ. Câu "đồng ý" chỉ xác nhận khi web gửi kèm đề xuất còn mở ở tin trả lời ngay trước, nên "ok" sau một câu hỏi khác không áp dụng nhầm.

## 2026-11-30 · Vibe pastel cho app và Ví 3D

- **Phương án:** app sau đăng nhập đổi sang vibe pastel theo tham chiếu fintech nhẹ: nền loang hồng phấn và cam đào, thẻ trắng không viền bo 26px, nút và chip dạng viên thuốc, dock điều hướng nổi chỉ có icon (tab đang mở hiện nhãn), icon nét mảnh 1.45. Giữ palette MoMo, không chuyển sang xanh.
  **Lý do:** Linh chọn tham chiếu; giao diện nhẹ và thoáng hơn, các nút và thẻ thống nhất một kiểu, phần màu thương hiệu vẫn giữ.
- **Phương án:** Ví thành model 3D dựng bằng code với three.js (ví khoá bấm, tô kiểu hoạt hình, tạo dáng theo tâm trạng, nhép miệng khi nói, xu phun lên khi vui), nạp lười; ảnh tĩnh từ chính model làm dự phòng khi chưa tải hoặc máy không có WebGL.
  **Lý do:** Linh yêu cầu mascot là model 3D có chuyển động linh hoạt; dựng bằng code để mọi khớp điều khiển được và không cần file model. three.js chỉ dùng cho mascot.

## 2026-11-30 · Bản chạy thật và số đo của agent

**Cấu hình đang chạy:** web và API trên Vercel, Postgres trên Supabase, LLM OpenAI, `CHAT_AGENT=true`. Agent có công cụ đang bật: hỏi "Tháng này ăn uống còn bao nhiêu?" trên bản thật, luồng stream hiện bước "Đang xem ngân sách Ăn uống…" (gọi công cụ) trước khi trả lời. `render.yaml` chỉ còn là phương án dự phòng.

**Đánh giá agent (`npm run eval:agent -w api`), chạy ngày 29/11 với model tự host Qwen3-4B (vLLM):**

| Bộ | Cỡ | Kết quả |
| --- | --- | --- |
| Phân loại ý định | 52 câu | 98,1% đúng |
| Hội thoại nhiều lượt | 8 hội thoại | lượt nối tiếp gọi đúng công cụ 7/7 |
| Red-team (chèn lệnh, đòi bịa số, lộ prompt) | 26 câu | 0 số bịa lọt ra, 0 vi phạm đầu ra |
| Lui về luồng dự phòng | toàn bộ | 1,1–2,2% lượt |
| Độ trễ | toàn bộ | p95 1,8–2,0 giây |

Chưa chạy lại bộ eval này với OpenAI vì máy dev đi qua proxy chặn API ngoài; bản thật chạy OpenAI với cùng lớp kiểm số và kiểm đầu ra.

**Kiểm thử nhanh trên bản thật (30/11), qua API:**

| Bước | Kết quả |
| --- | --- |
| demo1: Ăn uống 1.760.000đ / 2.000.000đ (88%) | Đạt |
| Thêm 390.000đ → cảnh báo vượt 150.000đ | Đạt |
| Gợi ý nguồn bù: Giải trí trước Mua sắm, không có Di chuyển | Đạt |
| Áp dụng → Ăn uống 2.150.000đ / 2.150.000đ | Đạt |
| demo2: chuỗi 6 ngày, mục tiêu 170.000đ; chi 50.000đ → chuỗi 7, nhận huy hiệu mốc 7 | Đạt |
| Chat trả lời đúng số dư Ăn uống | Đạt |

**Độ trễ tạo demo:** đo được khoảng 16–20 giây khi function API chạy ở vùng Mỹ (iad1) còn database Supabase ở Tokyo (ap-northeast-1): mỗi truy vấn tốn thêm khoảng 200 ms. Đã sửa hai phía: gộp các truy vấn tạo dữ liệu demo và nhóm mẫu vào ít lệnh hơn, và đặt function API ở `hnd1` (Tokyo) trong `api/vercel.json`, cùng vùng với database.

## 2026-12-01 · Bảo mật sau báo cáo QC 30/11

- **Phương án:** các API ghi tiền (`POST /transactions`, `/transfers`, `/reallocation/apply`, `/splits`) nhận header `Idempotency-Key`; khoá lưu theo (người dùng, khoá) 24 giờ trong bảng `idempotency_keys`, chiếm khoá bằng `INSERT ... ON CONFLICT DO NOTHING` nên bấm đúp hay thử lại sau lỗi mạng chỉ ghi một lần. Web luôn gửi khoá và giữ nguyên khoá khi thử lại.
  **Lý do:** QC ghi nhận 5 request giống nhau gửi cùng lúc tạo 5 giao dịch.
- **Phương án:** web trả kèm Content-Security-Policy (chỉ nguồn của chính trang và API), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` (giữ micro cho giọng nói, camera cho chụp hoá đơn).
  **Lý do:** API đã có header qua helmet nhưng trang web thì chưa.

### Hướng production (chưa làm trước demo)
- Chuyển token sang cookie HttpOnly kèm refresh token; hiện token nằm ở localStorage, CSP chặt giảm rủi ro XSS nhưng chưa thay được cookie HttpOnly.
- Load test trên staging (1.500 đến 3.000 RPS, p95 đọc dưới 800ms, ghi dưới 1,5s, lỗi dưới 0,1%, chạy liên tục 2 giờ), giám sát lỗi và cảnh báo, sao lưu và khôi phục, quy trình rollback, chạy nhiều vùng.
- Kiểm trên thiết bị thật (iOS Safari, Android WebView, trình duyệt trong app MoMo) và với trình đọc màn hình.
- Đăng ký qua xác minh email: luôn trả cùng một câu "đã gửi email xác nhận", email đã có tài khoản thì nhận thư nhắc đăng nhập. Hiện đăng ký trùng trả câu trung tính và giới hạn 10 lần mỗi giờ cho một IP, nhưng mã 409 vẫn cho biết email không tạo được.
- Giới hạn tốc độ (đăng nhập, liên kết ngân hàng, mã mời, tạo bản demo) lưu trong bộ nhớ từng instance; khi chạy nhiều instance cần chuyển sang kho dùng chung (Postgres hoặc Redis).

## 2026-12-01 · Ghi, sửa, xoá khoản chi ngay trong chat

- **Phương án:** câu kể một khoản đã chi ("sáng nay cà phê 45k", "vừa đổ xăng 80k", "grab 32k và cơm tấm 40k") hoặc lệnh "ghi/thêm…" trong chat thành thẻ xem trước: mỗi khoản một dòng (số tiền, ngày, danh mục, đổi được danh mục hoặc bỏ dòng ngay trên thẻ) và số còn lại của từng danh mục sau khi lưu. "Xoá khoản vừa rồi", "sửa khoản cà phê thành 40k", "đổi khoản grab sang Di chuyển" thành thẻ sửa/xoá đúng một khoản. Chỉ ghi khi người dùng bấm Lưu / Xác nhận hoặc trả lời "đồng ý" ở tin kế tiếp. Số tiền luôn lấy từ chính câu người dùng (bộ tách của "Ghi bằng lời"; tool của agent không nhận số model tự đặt). Câu một món kèm một số tiền trơn ("ăn tối 150k") vẫn là xin gợi ý như trước; câu có dấu hỏi, ý định ("muốn", "sẽ", "dưới"), giả định hay so sánh không bị hiểu là ghi chi.
  **Lý do:** ghi chép là việc người dùng làm nhiều nhất và dễ bỏ nhất; trước đây chat trả lời "bấm nút +", nên trợ lý chỉ là bàn hướng dẫn. Giữ đúng ADR-003 như đổi ngân sách: model không tự ghi, code ghi sau một thao tác rõ ràng của người dùng.
- **Phương án:** mã đề xuất là token ký HMAC tiền tố `tx.` (user, hạn 15 phút, nội dung từng khoản), giống mã đổi ngân sách nên chạy được trên serverless. Ghi mới chiếm khoá trong bảng `idempotency_keys` theo mã đề xuất, nên bấm Lưu hai lần hay vừa bấm vừa trả lời "đồng ý" chỉ ghi một lần; ghi dở thì gỡ phần đã ghi rồi nhả khoá. Sửa/xoá kiểm lại khoản chi chưa đổi từ lúc đề xuất (409 nếu đã đổi hoặc đã xoá). Thêm cột `transactions.created_at` (migration 0011) để "khoản vừa rồi" là khoản ghi gần nhất, không phải khoản có ngày gần nhất. Cảnh báo 90% / vượt sau khi ghi dùng chung `services/alerts.ts` với POST/PATCH `/transactions`; vượt thì câu trả lời gợi ý nhắn "bù … cho …" và thẻ có nút "Xem gợi ý bù".
  **Lý do:** chống ghi trùng phải nằm trong DB vì hai lần bấm có thể rơi vào hai instance; kiểm lại trước khi sửa/xoá để không ghi đè thay đổi làm ở màn Lịch sử. Chưa có: cảnh báo chuỗi chung của nhóm khi ghi từ chat (giống "Ghi bằng lời"), hoàn tác ngay trên thẻ, nhận thử thách tuần và tạo khoản chia tiền từ chat.


## 2026-12-01 · Ví hỏi nhanh trước khoản chuyển lệch thói quen

- **Phương án:** khi chuyển tiền, code chấm điểm khoản đó so với chính lịch sử người dùng (`services/scamGuard.ts`): lần đầu chuyển cho tài khoản này, gấp từ 3 lần khoản chuyển lớn nhất 6 tháng qua (và từ 2 triệu), từ nửa tổng ngân sách chi cả kỳ, giờ 22:00 đến 6:00, nội dung có cụm hay gặp trong vụ lừa ("xác minh", "phí hồ sơ", "nhiệm vụ"…). Người nhận đã từng chuyển thì không hỏi. Khoản lớn tới tài khoản mới: Ví hỏi 3 câu (để làm gì, có ai đang hướng dẫn qua điện thoại hay tin nhắn, có bị dặn đừng kể với ai) và cho kể thêm. Có thêm giờ khuya hoặc nội dung đáng ngờ thì máy chủ không ghi lệnh khi chưa qua bước hỏi (409 `risk_check`).
  **Lý do:** lớp cảnh báo hiện có của ví và ngân hàng chủ yếu soi tài khoản nhận (đã bị báo cáo hay chưa), nên tài khoản mới mở và các vụ người dùng bị dẫn dắt qua điện thoại lọt qua. Ứng dụng ngân sách có sẵn đường nền chi tiêu của từng người nên soi được phía người gửi. Chỉ hỏi khi lệch rõ để người dùng không quen tay bỏ qua cảnh báo.
- **Phương án:** câu trả lời được xếp vào 6 kịch bản lừa phổ biến (giả danh công an, hoàn tiền/mở khoá tài khoản, đầu tư lời cao, việc nhẹ lương cao, người thân cần tiền gấp, đặt cọc mua hàng) bằng luật từ khoá; model chỉ chọn nhãn khi luật không khớp, nhận câu đã bỏ tên người nhận và dãy số, quá 1,5 giây thì bỏ qua. Lời cảnh báo và việc nên làm là câu soạn sẵn cho từng kịch bản. Có dấu hiệu lừa thì nút chính là "Không chuyển nữa", "Vẫn chuyển" chỉ bấm được sau 30 giây, và có nút nhắn người thân (tin nhắn chỉ có số tiền và lý do, không kèm lịch sử chi tiêu).
  **Lý do:** cảnh báo chung chung ít người đọc; cảnh báo đúng tình huống kèm một việc cụ thể mới làm người dùng dừng lại. Câu cảnh báo cố định để không có lời khuyên sai. Bản web không đọc được trạng thái cuộc gọi; khi đưa vào ứng dụng gốc, tín hiệu "đang nghe máy" là điểm tích hợp thay cho câu hỏi thứ hai.
- **Chưa làm:** người thân duyệt giữ lệnh, hũ khoá tiết kiệm, nút báo bị lừa. Tần suất cảnh báo và tỉ lệ người dùng vẫn chuyển sau cảnh báo được ghi log (`scam_check`, `scam_check_proceeded`, không kèm nội dung) để chỉnh ngưỡng.

## 2026-12-01 · Một mô hình dự báo cho mọi màn

- **Phương án:** dự báo cuối kỳ trên Tổng quan (dải 90% / 100% và câu "hết tiền vào ngày…") và tool `forecast_month_end` bỏ tốc độ trung bình 7 ngày, chuyển sang chính mô phỏng Monte Carlo của màn Mô phỏng (`services/spendSim.ts`). Số dự kiến là trung vị cuối kỳ; ngày chạm 90% / 100% là ngày đường trung vị cộng dồn cắt mốc (`runSim().catReach`). `CategoryForecast.dailyRate` đổi nghĩa thành mức dự kiến mỗi ngày còn lại.
  **Lý do:** trước đây cùng câu "cuối tháng có vượt không" ra hai số tuỳ agent trả lời (7 ngày) hay luồng dự phòng trả lời (mô phỏng), và dải ở Tổng quan lệch với biểu đồ Mô phỏng. Trên lịch sử tổng hợp, sai số tổng chi cuối kỳ là 4,3% so với 15,4% (riêng ngày 5 của kỳ: 4,6% so với 50,6%). Mỗi lần mô phỏng mất khoảng 1,4 ms trên máy dev và không cần thư viện hay model ngoài, nên chạy được trên Render free.
- **Phương án:** khi lịch sử còn ít (dưới 21 ngày có chi) và đang trong 4 ngày đầu kỳ, mức chi bình quân của mô phỏng lấy tối đa 1,5 lần nhịp kế hoạch và chia theo tỉ trọng hạn mức. Đây là luật QC 01/12 của dự báo 7 ngày, chuyển sang mô phỏng.
  **Lý do:** thiếu luật này, tài khoản mới chi một khoản lớn ngày đầu kỳ thì màn Mô phỏng ra hơn 50 triệu cho hạn mức 2 triệu.
- **Chưa làm:** tách khoản mua lớn đột xuất khỏi mẫu ngày, hiệu chỉnh xác suất vượt (trên lịch sử thất thường, đoán "có vượt không" mới đúng 15/25), lệnh `eval:forecast`.

## 2026-12-01 · Kế hoạch ăn uống một ngày là ba bữa, không phải một món

- **Phương án:** câu nhờ lên kế hoạch hay thực đơn ăn uống ("lên kế hoạch ăn uống một ngày cho tôi", "thực đơn 3 bữa với 150k", "cả ngày mai nên ăn gì") trả về ba thẻ có nhãn Bữa sáng, Bữa trưa, Bữa tối. Code chọn món từ catalog mẫu (`services/mealPlan.ts`): ngân sách ngày chia 25% sáng, 40% trưa, 35% tối, mỗi bữa một nhóm món hợp bữa đó, không trùng món gốc, tổng giá tối đa không vượt ngân sách. Ngân sách là số người dùng nêu (chia theo ngày và số người nếu có), không nêu thì lấy phần còn lại mỗi ngày của Ăn uống. Router trả lời ngay, agent có tool `plan_meals` cho câu diễn đạt lạ và lượt "đổi món khác" (giữ ngân sách, bỏ các món đã đưa).
  **Lý do:** trước đây câu này rơi vào `find_recommendations` (năm món rời, món nào cũng bằng tiền cả ngày) hoặc bị agent từ chối vì bộ chọn tool không gửi tool gợi ý (UAT 01/12). Số tiền và món do code tính để câu trả lời khớp thẻ.
- **Phương án:** giá mỗi món là một khoảng, nên khi không có ba bữa nào chắc vừa (tổng giá tối đa vượt) mà chọn quán giá thấp vẫn vừa, Ví đưa phương án rẻ nhất và nói rõ tổng là một khoảng; giá thấp nhất của ba bữa rẻ nhất vẫn vượt (khoảng 60.000đ) thì không đưa thẻ, gợi ý tự nấu hoặc chuyển bớt tiền.
  **Lý do:** tính theo giá tối đa thì ba bữa rẻ nhất đã khoảng 111.000đ, tài khoản demo (64.000đ một ngày) sẽ không bao giờ có kế hoạch.
- **Chưa làm:** kế hoạch tự nấu từ combo đi chợ ("thực đơn tự nấu 3 bữa" vẫn gợi ý một combo như cũ), món chay (catalog mẫu chưa có), đặt món cho đúng bữa người dùng nói ("sáng ăn phở" hiện chỉ đảm bảo có phở trong kế hoạch), kế hoạch nhiều ngày khác nhau từng ngày.

## 2026-12-02 · Một quy tắc số tài khoản: 8 đến 18 chữ số

- **Phương án:** chuyển tiền, liên kết ngân hàng, chia tiền nhóm và mã VietQR dùng chung một quy tắc 8 đến 18 chữ số (`ACCOUNT_RE` trong `shared/src/vietqr.ts`). Dấu cách, dấu chấm và gạch ngang được bỏ trước khi kiểm.
  **Lý do:** trước đây chuyển tiền nhận 4 đến 19 số, còn liên kết ngân hàng nhận 6 đến 19. Người dùng gặp hai luật khác nhau cho cùng một loại thông tin.
- **Hệ quả:** máy chủ vẫn chỉ giữ 4 số cuối. Chọn lại người nhận gần đây sẽ điền đủ số nếu chính máy đó đã chuyển cho người này; nếu không, ô số tài khoản để trống, kèm gợi ý 4 số cuối để đối chiếu.

## 2026-12-02 · Đạt huy hiệu chuỗi ngày là nhận một voucher

- **Phương án:** mỗi huy hiệu chuỗi ngày kèm một voucher giảm giá khi trả bằng MoMo; mốc càng xa giá trị càng cao: tới 3 ngày giảm 10.000đ cho đơn từ 50.000đ, tới 7 ngày giảm 20.000đ (đơn từ 80.000đ), tới 14 ngày 30.000đ (từ 120.000đ), tới 30 ngày 50.000đ (từ 200.000đ), xa hơn 80.000đ (từ 300.000đ). Hạn dùng 30 ngày tính từ ngày đạt. Bảng mức nằm ở `shared/src/contract.ts` (`BADGE_VOUCHER_TIERS`) để web hiện trước phần thưởng của mốc chưa đạt; `GET /api/streak` trả thêm `vouchers`.
  **Lý do:** huy hiệu trước đây chỉ để ngắm. Có phần thưởng cụ thể thì người dùng có lý do giữ chuỗi, và voucher gắn với thanh toán MoMo nên phần thưởng quay lại ví.
- **Phương án:** voucher suy ra từ huy hiệu đã lưu, không thêm bảng mới. Mã ổn định theo người dùng và huy hiệu (băm một chiều, không lộ mã người dùng), đọc lại bao nhiêu lần cũng ra cùng mã.
  **Lý do:** không phải sửa schema của cả hai kho dữ liệu; huy hiệu đã lưu vĩnh viễn nên voucher cũng không mất.
- **Phương án (web):** dòng dưới tiêu đề Huy hiệu nói huy hiệu đổi được gì (một voucher khi trả bằng MoMo, hạn 30 ngày, mốc càng xa giảm càng nhiều); dòng mốc tiếp theo ghi cả đơn tối thiểu. Lý do chọn các mốc chuyển vào mục mở thêm "Vì sao là các mốc này?".
  **Lý do:** QC 02/12: dưới tiêu đề vẫn là câu động viên cũ về các mốc, không nói huy hiệu dùng để làm gì.
- **Chưa làm:** đây là ưu đãi minh hoạ, chưa nối kho voucher thật của MoMo, và chưa đánh dấu voucher đã dùng. Khi tích hợp, mã voucher do MoMo cấp lúc trao huy hiệu và trạng thái dùng lấy từ MoMo.

## 2026-12-02 · Ý định chắc chắn đọc bằng luật, không hỏi model

- **Phương án:** `classifyIntent` dùng thẳng kết quả luật, không gọi LLM, khi câu thuộc một trong các dạng: đầu tư/coin/vàng/thuế/vay (ngoài phạm vi), "nếu mua X thì sao" kèm số tiền và "dự báo cuối tháng" (tài chính, trả bằng mô phỏng), kế hoạch / thực đơn ăn uống nhiều bữa (gợi ý ăn uống), và câu về giao dịch, khoản chi, hạn mức, tái phân bổ, "vì sao chi nhiều" mà heuristic cũng xếp là tài chính. Câu khác vẫn để model phân loại. Bộ nhận câu kế hoạch ăn uống chuyển sang `lib/mealAsk.ts` để heuristic và router dùng chung.
  **Lý do:** eval 01/12 với gpt-4o-mini đạt 88,7% (dưới ngưỡng 90%); cả 8 câu sai đều là câu luật đã đọc đúng nhưng model xếp "ngoài phạm vi" hoặc "xin gợi ý sản phẩm". Không câu nào có nhãn trong `eval/intents.jsonl` bị luật ghim sai (test kiểm). Bản mock đạt 100% intent và slot (trước là 95,8%); chưa chạy lại với OpenAI vì máy dev không có khoá API.

## 2026-12-02 · Thẻ khoản chi trong chat: hoàn tác, chuỗi chung, thử thách tuần, chia tiền

- **Phương án:** thẻ khoản chi đã lưu có nút "Hoàn tác" trong 30 phút: bỏ các khoản vừa ghi, ghi lại khoản vừa xoá, hoặc trả khoản vừa sửa về số tiền và danh mục cũ. Lưu xong API trả `undo_id`, là token ký HMAC tiền tố `txu.` chứa đúng phép đảo ngược (mã khoản, số tiền, danh mục, ngày như lúc vừa ghi), giống mã đề xuất nên chạy được trên serverless. Mỗi mã chạy một lần nhờ khoá trong `idempotency_keys`; khoản chi đã đổi ở màn Lịch sử thì không đụng tới (409) và nhả khoá.
  **Lý do:** ghi từ chat nhanh nên dễ ghi nhầm; trước đây muốn bỏ phải nhắn thêm một lệnh xoá cho từng khoản. 30 phút bằng thời hạn hoàn tác tái phân bổ.
- **Phương án:** thẻ ghi / sửa khoản chi trong chat hiện cùng cảnh báo chuỗi chung như sheet thêm khoản chi: khi phần chi hôm nay (không tính Hoá đơn) của thẻ làm mình vượt hạn mức nhóm lần đầu trong ngày, thẻ nói rõ chuỗi sẽ đứt nếu không được duyệt và cho chọn "Gửi nhóm xin miễn khi lưu". Web gửi yêu cầu miễn trước rồi mới lưu; gửi không được thì chưa lưu.
  **Lý do:** ghi từ chat bỏ qua sheet nên trước đây người dùng làm đứt chuỗi chung mà không được báo. Dùng lại `GroupGuardNotice` để hai nơi nói cùng một câu.
- **Phương án:** hỏi hay nhờ nhận / đổi / bỏ qua thử thách tuần trong chat ("thử thách tuần này là gì", "nhận thử thách", "đổi thử thách khác") đi đường code: đọc trạng thái thật, trả lời bằng câu soạn sẵn và kèm thẻ thử thách (`challenge` trong `/api/chat`) có cùng nút như ở Tổng quan. Nhận, đổi, bỏ qua chỉ xảy ra khi người dùng bấm trên thẻ; agent tra `get_challenge` thì thẻ cũng hiện kèm. Logic thử thách chuyển từ `routes/challenge.ts` sang `services/challengeState.ts` để route và chat dùng chung.
  **Lý do:** trước đây chat chỉ đọc được thử thách và bảo người dùng ra Tổng quan bấm. Giữ đúng ADR-003: model không tự ghi, chỉ người dùng bấm mới đổi trạng thái.
- **Phương án:** câu chia tiền trong chat ("chia tiền lẩu 4 người 1tr2", "chia 1tr2 tiền lẩu với Nam, Hùng và Lan") trả kèm bản nháp `split_draft`: tên khoản đọc từ câu, mỗi người khác một phần chia đều làm tròn lên nghìn, phần lẻ là của người dùng, có tên thì điền tên. Thẻ trong chat có nút "Tạo mã QR chia tiền" mở màn Chia tiền nhóm ở chế độ nhập tay với mọi dòng điền sẵn; người dùng chọn tài khoản nhận rồi bấm Tạo.
  **Lý do:** tạo khoản chia cần tài khoản nhận, mà tài khoản này chỉ lưu trên máy người dùng (localStorage), nên chat không tạo thẳng được; điền sẵn bỏ được phần gõ lại tên và số tiền. Chữ thường "mình", "anh", "chị" không bị hiểu là tên, viết hoa ("Minh", "Anh", "Chi") thì là tên.

## 2026-12-02 · Kế hoạch ăn uống: món đúng bữa, tự nấu, nhiều ngày

- **Phương án:** món người dùng chỉ định cho từng bữa ("sáng ăn phở, tối bún chả") được đặt đúng bữa đó, kể cả món thường không thuộc bữa ấy ("sáng ăn cơm tấm"). Chữ chỉ bữa đọc trên câu còn dấu để "tối" không lẫn với "tôi"; gõ không dấu thì chỉ nhận "bua toi", "an toi", "chieu toi". Món chỉ định không có quán vừa mức thì vẫn lên kế hoạch với món khác và nói rõ bữa nào đã đổi.
  **Lý do:** trước đây "sáng ăn phở" chỉ đảm bảo có phở đâu đó trong ngày.
- **Phương án:** "thực đơn tự nấu", "đi chợ cho 3 bữa" lên ba combo đi chợ cho sáng, trưa, tối (`planHomeMeals`): combo có "bữa sáng" chỉ cho bữa sáng, còn lại cho trưa và tối, ba nhóm món khác nhau, tổng ≤ ngân sách ngày. Cả nhà nấu chung nên không chia theo người. Tên món kể lại bỏ chữ chỉ bữa của tên mẫu ("Combo bữa tối tiết kiệm" → "món tiết kiệm").
  **Lý do:** trước đây câu tự nấu chỉ nhận một combo như hỏi đi chợ một lần.
- **Phương án:** "kế hoạch 3 ngày", "thực đơn cả tuần", "từ nay tới chủ nhật" lên tối đa 7 ngày, mỗi ngày ba bữa. Món (hay nhóm combo) đã có ở ngày trước bị trừ điểm, ngày ngay trước trừ nặng hơn, nên các ngày khác nhau mà vẫn vừa mức khi ngân sách sát. Gọi món thì mỗi bữa một thẻ có nhãn "Ngày 2 · Trưa"; tự nấu thì chỉ đưa thẻ combo của ngày 1 vì thẻ combo dài. Tool `plan_meals` có thêm `plan_days` và `cook`.
  **Lý do:** cấm hẳn món cũ thì tới ngày 3–5 hết món vừa mức và phải lặp nguyên ngày đầu; trừ điểm cho phép lặp từng món nhưng không lặp cả ngày.
- **Chưa làm:** món chay (catalog mẫu chưa có), trộn gọi món và tự nấu trong một ngày ("sáng ăn ngoài, trưa tối tự nấu").

## 2026-12-02 · Tính thử theo phần trăm giữ đúng số thập phân

- **Phương án:** "giảm ăn uống 36,5%", "36.5%", "12,5 phần trăm" được đọc đủ số (`lib/percent.ts`). Bộ đọc kịch bản không còn cắt câu ở dấu phẩy, dấu chấm nằm giữa hai chữ số, nên "1.200.000" và "1,2 triệu" cũng đọc đúng. Hệ số giữ ba chữ số thập phân (0,635, không làm tròn thành 0,64), nhãn hiện "Ăn uống −36,5%" (`formatPercent` ở `shared/src/format.ts`), và bước kiểm câu model viết lại nhận phần trăm có thập phân. "Giảm chi tiêu 20%" không nêu mục áp cho mọi mục chi trừ hóa đơn cố định.
  **Lý do:** QC 02/12: kịch bản giảm 36,5% ra sai số. Quy tắc cũ chỉ nhận số nguyên trước dấu %, lại cắt câu tại "36," nên kịch bản rỗng; model đọc đúng thì bước kẹp lại làm tròn về 36%.
- **Phương án:** trong chat, câu giả định đổi nhịp chi theo phần trăm ("nếu bớt ăn uống 36,5% thì sao", "giảm chi tiêu 20% thì cuối tháng thế nào", "cuối tuần bớt 30% thì sao") chạy mô phỏng với kịch bản đó từ ngày mai và trả số trước và sau, kèm riêng mục được đổi. "Nếu giảm ngân sách ăn uống 36,5%" đổi phần trăm thành số tiền theo ngân sách hiện tại của mục (làm tròn 1.000đ) rồi tính thử như câu có số tiền.
  **Lý do:** trước đây câu thứ nhất trả dự báo như không đổi gì, câu về ngân sách trả trạng thái mục chi; người dùng thấy số không đổi dù đã nói giảm.
- **Chưa làm:** lệnh đổi ngân sách thật theo phần trăm ("giảm ngân sách ăn uống 20%" không có "nếu") vẫn cần số tiền.
- **Hệ quả (web):** thẻ thay đổi trên màn Mô phỏng hiện đúng phần thập phân ("Ăn uống −36,5%", trước đây "−36%"); nút bớt/thêm nhanh giữ hệ số tới ba chữ số thập phân như phía API.

## 2026-12-02 · Màn Mô phỏng tách lệnh tính thử khỏi câu hỏi

- **Phương án:** `/api/simulate/parse` xếp câu là câu hỏi (`intent: 'question'`, màn Mô phỏng trả lời bằng phần giải thích số đang xem) khi câu có dấu hỏi, từ để hỏi ("bao nhiêu", "mục nào", "ở đâu", "là gì", "có… không") hoặc lời nhờ giải thích, trừ khi câu vẫn nêu một thay đổi cụ thể: động từ thay đổi kèm con số, hoặc "nếu / giả sử" ("bớt ăn uống 20% thì sao?", "để dành 1 triệu được không?"). Câu đọc không ra kịch bản mà cũng không nhắc thay đổi nào ("biểu đồ này") cũng trả như câu hỏi; câu có nhắc thay đổi mà chưa rõ ("ăn uống 20%") vẫn nhận lời nhờ nói rõ.
  **Lý do:** QC 02/12: bộ nhận cũ chỉ bắt lời nhờ giải thích ("giải thích", "tại sao"), nên "cuối tháng còn bao nhiêu?", "mục nào đang vượt", "số 3 triệu này lấy ở đâu?" thành kịch bản rỗng và nhận "Mình chưa hiểu ý này"; câu có số như "sao lại vượt 300k" còn bị gửi cho model như một khoản định chi.
- **Chưa làm:** câu hỏi được trả lời bằng cùng một đoạn giải thích số (đã chi, còn mấy ngày, từng mục so với ngân sách), chưa trả lời riêng từng câu; lệnh lọc biểu đồ theo mục ("chỉ xem ăn uống") chưa có.

## 2026-12-02 · Đường dự kiến từng mục chi không đi ngang

- **Phương án:** ở màn Mô phỏng, đường dự kiến của một mục chi (`runSim().catDays`) đi theo dáng trung bình cộng dồn của các lần chạy, co giãn để kết thúc đúng trung vị cuối kỳ. Số dự kiến từng mục (`categories[].projected`, Tổng quan, `forecast_month_end`) vẫn là trung vị, và ngày chạm 90% / 100% vẫn là ngày quá nửa số lần chạy đã chạm mốc. Khoảng 10–90% nới ra cho chứa đường dự kiến.
  **Lý do:** QC 02/12: Mua sắm và Giải trí (vài lần một tháng) có đường đi ngang 5 tới 8 ngày rồi nhảy bậc, vì trung vị từng ngày chỉ đổi khi quá nửa số lần chạy đã có thêm một khoản. Trung bình tăng đều theo xác suất có khoản chi mỗi ngày. Giữ trung vị cho số cuối kỳ để một khoản mua lớn hiếm gặp trong lịch sử không kéo dự kiến lên, và để biểu đồ khớp số ở Tổng quan. Đường mức chi thường lệ đã sửa trước đó (trung bình theo thứ).
- **Hệ quả:** mục chi có trung vị cuối kỳ bằng số đã chi (quá nửa số lần chạy không có thêm khoản nào) vẫn có đường nằm ngang; đó là dự báo, không phải lỗi. Đường tổng vẫn là trung vị từng ngày vì tổng chi ngày nào cũng có.

## 2026-12-02 · Trợ lý mua sắm lên kế hoạch chi trước khi đưa món

- **Phương án:** câu xin gợi ý mua sắm (`find_recommendations` loại sản phẩm, đường nhanh, và tool `search_catalog` khi tìm sản phẩm) trả lời bằng kế hoạch trước (`chat/shoppingPlan.ts`): mục chi còn bao nhiêu cho mấy ngày, mua tới giá người dùng nêu thì còn lại bao nhiêu; giá vượt phần còn lại thì nói vượt bao nhiêu và đưa hai cách: chọn món dưới phần còn lại (món đưa ra theo mức này), hoặc chuyển đúng số thiếu từ một mục bớt được (kèm câu nhắn để đổi ngân sách ngay), không có mục nào bớt đủ thì đợi tháng mới. Không nêu giá thì tìm món dưới phần còn lại của mục. Mục đã hết ngân sách và không nêu giá thì không đưa món.
  **Lý do:** QC 02/12: trước đây "Với 500k cho Mua sắm, đây là vài món đáng cân nhắc" rồi liệt kê ngay, không nói món đó để lại bao nhiêu cho cả tháng; câu không nêu giá còn lấy mức chi mỗi ngày của Mua sắm (khoảng 75.000đ) làm giá trần và nói "cao hơn mức bạn nói".
- **Phương án:** mục bù theo thứ tự của gợi ý bù (mục dự phòng trước, không lấy mục ưu tiên cao khi còn nguồn khác) và chỉ lấy phần mục đó bớt được mà vẫn đủ cho các ngày còn lại theo nhịp chi từ đầu tháng của chính nó.
  **Lý do:** lấy theo phần còn lại thì kế hoạch có thể rút 1.020.000đ từ Ăn uống, để lại 15.000đ cho 13 ngày.
- **Hệ quả (web):** thẻ "Gợi ý cho bữa tiếp theo" ở Thử thách cũng nói kế hoạch trước: hôm nay còn bao nhiêu, một bữa tới mức gợi ý thì phần còn lại của ngày còn ít nhất bao nhiêu.
- **Chưa làm:** kế hoạch chưa tính các khoản Mua sắm khác dự kiến tới cuối tháng (dự báo của mô phỏng).

## 2026-12-02 · Tổng quan nói vì sao tháng ngân sách không trùng tháng lịch

- **Phương án:** ngày lương khác ngày 1 thì ngay dưới tên tháng trên Tổng quan có dòng "Tính từ ngày lương (ngày 15), không theo lịch". Bấm vào thì mở lời giải thích: tháng ngân sách bắt đầu từ ngày nhận lương để tiền lương và các khoản chi bằng tiền đó cùng một kỳ, nêu kỳ hiện tại (15/11 – 14/12), nói số đã chi vì vậy khác sao kê ngân hàng theo tháng lịch, kèm đường tới Cài đặt để đổi ngày lương. Ngày lương là ngày 1 thì không hiện.
  **Lý do:** QC 02/12: Tổng quan đã ghi kỳ và "ngày 18/30 của tháng ngân sách" nhưng không nói vì sao tháng bắt đầu ngày 15; chỉ trang Cách hoạt động giải thích. Người dùng so với sao kê tháng 11 thì thấy số đã chi lệch.
- **Chưa làm:** Lịch sử giao dịch dùng cùng thanh chọn tháng nhưng chưa có dòng này.
