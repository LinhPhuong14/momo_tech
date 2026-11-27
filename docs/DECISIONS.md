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
