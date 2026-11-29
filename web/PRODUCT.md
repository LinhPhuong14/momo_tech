# Product

## Platform

web

## Users

- **Người trẻ đi làm ở Việt Nam (22–30 tuổi)** quản lý tiền tiêu hằng tháng trên điện thoại. Họ không muốn đọc bảng số; họ muốn biết "hôm nay mình còn ổn không" trong một cái liếc, và được gợi ý chỗ tiêu vừa túi.
- **Ban giám khảo MoMo Tech Contest 2026** mở URL công khai trên điện thoại, bấm thử với 2 tài khoản demo (demo1: cảnh vượt ngân sách Ăn uống; demo2: cảnh giữ streak 6 ngày). Demo phải luôn chạy và luôn đúng số, kể cả khi LLM hoặc API lỗi.

## Product Purpose

Ví Nhỏ (tên tạm) là web app mobile-first (PWA) quản lý ngân sách cá nhân theo danh mục:
- cảnh báo khi một danh mục chạm 90% hoặc vượt 100%, kèm 2–3 gợi ý tái phân bổ áp dụng bằng 1 chạm;
- chatbot tiếng Việt trả lời theo số liệu thật của người dùng, kèm card quán ăn / sản phẩm vừa ngân sách;
- daily streak giữ chi tiêu dưới mục tiêu ngày.

Thành công: người dùng nhìn là biết tình trạng ngân sách hôm nay; giám khảo chạy trọn cảnh A (vượt → tái phân bổ) và cảnh streak mà không gặp lỗi.

## Positioning

Trợ lý có hình dạng và có tâm trạng: một nhân vật nhỏ tự thiết kế nằm đầu màn hình chính, đổi nét mặt theo sức khỏe ngân sách (thảnh thơi khi còn xanh, lo lắng khi chạm 90%, hoảng khi vượt, ăn mừng khi giữ streak) và nói một câu thay cho bảng số. Số liệu luôn do code tính; LLM chỉ diễn đạt lại và bị chặn nếu bịa số.

## Operating Context

- Dùng trên điện thoại 360–414px, iOS Safari và Android Chrome; ô nhập ≥ 16px.
- Landing page web (desktop + mobile) dẫn tới nút "Dùng thử demo"; demo là giao diện điện thoại kiểu app ngân hàng.
- Demo gọi API thật (`/api/dashboard`, `/api/transactions`, `/api/reallocation/*`, `/api/chat`) bằng tài khoản demo1/demo2; khi API ngủ hoặc lỗi (Render free) thì dùng snapshot dựng sẵn để không bao giờ trắng màn.

## Capabilities and Constraints

- Tiền là số nguyên VND, hiển thị qua `formatVND` (`1.234.567đ`) / `formatShortVND`.
- Danh mục: Ăn uống, Di chuyển, Mua sắm, Giải trí, Hóa đơn & Tiện ích, Khác. Trạng thái ngân sách API trả về: `none | green | warning | danger | over`.
- Streak: `GET /api/streak` tính lại từ giao dịch mỗi lần đọc (không có cron). Mục tiêu ngày = (ngân sách − Hóa đơn) / số ngày trong tháng; demo2 có 6 ngày theo seed, chi trong mục tiêu hôm nay thì lên 7 và nhận huy hiệu. Bản dựng sẵn (offline) giữ 6 ngày.
- Streak cá nhân hóa: mỗi thứ hai hệ thống xếp người dùng vào một hồ sơ theo tỉ lệ ngày vượt mục tiêu trong 30 ngày trước đó. Người ít vượt có mốc xa hơn (7 · 14 · 30 · 60 ngày); người đang tập có mốc 3 · 7 · 14 · 30; người hay vượt có mốc sớm hơn (2 · 4 · 7 · 14 · 30) và mục tiêu ngày nới nhẹ (tối đa +20%, không vượt phần ngân sách còn lại) rồi siết dần 5% sau mỗi mốc, để có chiến thắng nhỏ sớm và bám tiếp. Ví ăn mừng từ mốc đầu tiên trong thang của từng người. Mọi con số do hệ thống tính; trợ lý chỉ diễn đạt.
- Chatbot tự xưng "trợ lý", không dùng chữ "AI", ≤ 80 từ, tối đa 20 tin/phiên.
- Màu dùng token Tailwind có sẵn (`primary` #A50064, `accent`, `success`, `warning`, `danger`…), không hard-code hex trong component.
- Tên app chưa chốt; "Ví Nhỏ" là tên tạm, đổi qua một hằng số. Không dùng tên chứa "MoMo", "Moni", "MoMi".

## Brand Commitments

- Palette màu hồng tím của MoMo trong `web/tailwind.config.js` là cam kết của brief.
- Nhân vật trợ lý tự thiết kế, **không** dựa trên bất kỳ linh vật nào của MoMo.
- Ngôn ngữ giao diện và chatbot: tiếng Việt, giọng thân thiện, ngắn.

## Evidence on Hand

- Seed demo: demo1 "Minh Anh" (Ăn uống 1.760.000/2.000.000đ, 88%); demo2 "Quang Huy" (streak 6 ngày).
- Dữ liệu gợi ý quán/sản phẩm trong `api/src/data/recommendations.json` là **mẫu** (`verified:false`); ảnh placeholder ở `web/public/assets/rec/`.
- Không có khách hàng, đánh giá, số người dùng hay báo chí thật. Landing không được bịa testimonial, số liệu tăng trưởng hay đối tác.

## Product Principles

1. Nét mặt trước, con số sau: tình trạng phải đọc được trong một cái liếc.
2. Số đúng là bất khả xâm phạm: code tính, trợ lý chỉ nói lại.
3. Demo không bao giờ chết: mọi đường đều có dự phòng.
4. Một chạm để sửa: cảnh báo luôn đi kèm hành động cụ thể.

## Accessibility & Inclusion

- Biểu cảm nhân vật luôn đi kèm câu chữ và `aria-label` mô tả trạng thái; không chỉ dựa vào màu.
- Tôn trọng `prefers-reduced-motion` cho hoạt ảnh nhân vật.
