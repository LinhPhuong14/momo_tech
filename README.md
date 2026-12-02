# Ví Nhỏ: Trợ lý Ngân sách Chủ động (MoMo Tech Contest 2026)

> "Ví Nhỏ" là tên tạm, đổi ở `APP_NAME` (`web/src/components/Budget.tsx`), `web/src/main.tsx` và `web/index.html`.

Web app mobile-first. Nó cảnh báo khi một danh mục sắp vượt ngân sách và gợi ý tái phân bổ. Chatbot tiếng Việt trả lời theo số liệu thật của người dùng, kèm card gợi ý quán ăn và sản phẩm.

## Đọc trước khi code

Đọc theo thứ tự, trước khi sửa phần liên quan:

| File | Đọc khi | Nội dung chính |
| --- | --- | --- |
| `README.md` (file này) | Luôn luôn | Cách chạy, lệnh kiểm tra, cấu trúc, endpoint |
| `docs/DECISIONS.md` | Luôn luôn, nhất là trước khi đổi hướng sản phẩm hay UI | Các quyết định đã chốt và lý do. Mỗi khi xong một phần, thêm 1 mục 1–2 câu |
| `web/PRODUCT.md` | Trước khi làm UI, copy hay tính năng mới | Người dùng, mục đích, ràng buộc, những gì không được bịa |
| `web/DESIGN.md` | Trước khi sửa bất kỳ thứ gì trong `web/` | Hệ thống thiết kế (màu MoMo, Manrope, bo góc, shadow, nhân vật Ví) và mục **Change Boundaries**: những quyết định không được refactor nếu chưa ghi vào `docs/DECISIONS.md` |
| `shared/src/contract.ts` | Trước khi đổi API hoặc dữ liệu web nhận | Contract web ↔ api. Đổi = báo cả nhóm |
| `shared/src/mood.ts` | Trước khi đụng tới nhân vật Ví hay trạng thái ngân sách | `moodOf()`: nguồn duy nhất suy ra nét mặt và câu nói từ số liệu API |

## Chạy local trong 2 phút (không cần DB, không cần API key)

```bash
npm install
cp api/.env.example api/.env      # mặc định: DATA_SOURCE=memory, LLM_PROVIDER=mock
npm run dev:api                   # http://localhost:8080
npm run dev:web                   # http://localhost:5173 → landing; /auth → đăng nhập → /dashboard; /demo → app điện thoại
```

Thử nhanh bằng curl (DEMO_MODE cho dùng header `x-demo-user`):

```bash
curl -s localhost:8080/api/health
curl -s -X POST localhost:8080/api/chat -H 'content-type: application/json' -H 'x-demo-user: demo1' \
  -d '{"message":"hom nay an gi voi 150k","session_id":"t1"}'
curl -s -X POST 'localhost:8080/api/chat?debug=1' -H 'content-type: application/json' -H 'x-demo-user: demo1' \
  -d '{"message":"Còn bao nhiêu tiền ăn uống?","session_id":"t1"}'   # debug=1: xem intent, có dùng LLM không, guard có chặn không
```

## Chạy bằng Docker (Postgres + API + web)

```bash
docker compose up --build     # web: http://localhost:3000 · api: http://localhost:8080/api/health · db: localhost:5432
docker compose down           # dừng, giữ dữ liệu
docker compose down -v        # dừng và xoá DB
docker compose exec api npm run db:seed -w api   # nạp lại demo1, demo2 về trạng thái gốc
```

- Lúc khởi động, API tự migrate rồi seed demo1/demo2 nếu chưa có (giống Render). Web là bản build Vite chạy trên nginx, `/api/*` được proxy sang API.
- Mặc định `LLM_PROVIDER=mock`. Muốn dùng LLM thật hoặc đổi cổng (`WEB_PORT`, `API_PORT`, `DB_PORT`), tạo file `.env` ở gốc repo (đã gitignore) với các biến như phần dưới, rồi chạy lại `docker compose up -d`.
- Cần hot reload thì chỉ chạy DB trong Docker: `docker compose up -d db`, đặt `DATA_SOURCE=postgres` và `DATABASE_URL=postgres://budget:budget@localhost:5432/budget` trong `api/.env`, rồi `npm run dev`.

## Dùng LLM thật

Sửa `api/.env`:

```
LLM_PROVIDER=openai          # hoặc anthropic
OPENAI_API_KEY=sk-...
LLM_MODEL_FAST=gpt-4o-mini   # phân loại intent
LLM_MODEL_SMART=gpt-4o       # diễn đạt câu trả lời
```

Đo chất lượng intent: `npm run eval:intent`. Ngưỡng đạt là ≥ 90% intent và p95 ≤ 2,5 giây. Kết quả lưu ở `api/eval/results/`.

## Dùng Postgres

```bash
# api/.env: DATA_SOURCE=postgres, DATABASE_URL=postgres://... (Neon)
npm run db:generate -w api   # chỉ khi sửa src/db/schema.ts → sinh SQL mới trong api/drizzle/
npm run db:migrate -w api
npm run db:seed -w api       # idempotent: nạp lại demo1, demo2
```

## Lệnh kiểm tra

| Lệnh | Việc |
| --- | --- |
| `npm test` | 103 test: money parser, tái phân bổ, cảnh báo, number guard, intent, gợi ý, tâm trạng Ví, đăng ký / đăng nhập, ngân sách + dữ liệu mẫu, xem tháng trước, màn gợi ý, streak (storyboard đúng mọi ngày), API end-to-end cảnh A |
| `npm run typecheck` | TypeScript strict cho shared, api, web |
| `npm run eval:intent` | Độ chính xác intent trên `api/eval/intents.jsonl` |
| `npm run build` | Build api (tsup) + web (vite) |

## Cấu trúc

```
shared/src/contract.ts   ← CONTRACT API (web ↔ api). Đổi = PR + báo nhóm.
shared/src/mood.ts       moodOf(): trạng thái ngân sách → nét mặt + câu nói của Ví
api/src/
  config.ts              env (zod)
  lib/                   time (giờ VN), money (parse "150k", "1tr2"…), text
  data/                  Repo interface, memoryRepo, seed (storyboard demo), recommendations.json
  db/                    schema Drizzle + pgRepo
  services/              budget (dashboard), reallocation (+ cảnh báo), recommendation, platformLinks
  llm/                   gateway (openai | anthropic | mock), intent, answer, numberGuard, prompts
  chat/                  context (số liệu do code tính), session (20 lượt), orchestrator
  routes/index.ts        tất cả endpoint
api/eval/intents.jsonl   bộ câu đo intent (Tùng bổ sung)
web/src/
  pages/Landing.tsx      /: trang giới thiệu
  demo/                  /demo: app điện thoại (DemoApp), client API + dự phòng offline, snapshot seed
  components/            Vi (nhân vật SVG 4 tâm trạng), Icon, Budget (CategoryRow, Wordmark), RecCards, CsvImport (onboarding 3A), Tour (tooltip Tổng quan lần đầu)
  app/routes.ts          bảng route sau đăng nhập (/dashboard, /suggestions, /chat, /streak, /reallocation, /budget/setup, /onboarding)
  app/AppShell.tsx       khung app: dữ liệu dashboard, toast, sheet thêm chi / tái phân bổ, thanh điều hướng
  pages/                 AuthPage (/auth), Onboarding (wizard 3 bước), Dashboard (?month=), BudgetSetup, Reallocation (?category=), Suggestions (?category=&budget=), Streak, ChatPage (nhúng trong app và demo)
  components/BudgetForm.tsx  form ngân sách theo danh mục, dùng chung cho onboarding và /budget/setup
  components/Sheets.tsx  sheet thêm chi (app có thêm Tên nơi / Ngày / Ghi chú) + gỡ phần vượt, dùng chung cho app và /demo
  router.tsx             router (T10): path + query, Redirect, chặn redirect ra ngoài; không dùng thư viện
  session.ts             phiên: localStorage cho đăng nhập trong app, sessionStorage cho bản sao /demo
docs/DECISIONS.md        quyết định sản phẩm và lý do
```

## Endpoint hiện có

| Method | Path | Ghi chú |
| --- | --- | --- |
| GET | `/api/health` | provider, data source, đếm token |
| POST | `/api/auth/register` | `{name,email,password}` → 201 `{token,user,has_budget}`; 400 (kèm `fields`), 409 email đã có |
| POST | `/api/auth/login` | `{email,password}` → `{token,user,has_budget}`; 401 sai mật khẩu, 404 chưa có tài khoản. `demo1@test.com` / `demo123` mở bản sao demo riêng |
| POST | `/api/auth/demo-login` | `{account:"demo1"}` → token |
| POST | `/api/demo/clone` · `/api/demo/reset` | Nhân bản / khôi phục dữ liệu demo |
| GET | `/api/dashboard?month=YYYY-MM` | US-01 |
| GET | `/api/budget?month=YYYY-MM` | US-02: 6 danh mục mặc định + tự tạo; tháng chưa lưu thì điền sẵn theo tháng trước (`copiedFrom`) |
| POST | `/api/budget` | US-02: `{month, items:[{key,label?,icon?,limit,priority}]}`; 400 nếu không mục nào > 0, tháng đã qua, trùng |
| POST | `/api/transactions/seed-demo` | Onboarding bước 3B: giao dịch mẫu theo ngân sách; 409 nếu tháng này đã có giao dịch |
| POST | `/api/transactions/import` | Onboarding bước 3A: body là file CSV (`content-type: text/csv`, ≤ 256 KB, ≤ 500 dòng), cột `date,amount,category,merchant,description`; 201 `{added, months}`; 400 `invalid_csv` nếu có dòng sai (không lưu dòng nào), 415 nếu không phải text/csv |
| POST | `/api/transactions` | `{amount, category, merchant?, date?, description?}`; ngày từ đầu tháng này tới hôm nay (400 nếu ngoài khoảng). Trả kèm `alert` khi chạm 90% / vượt |
| POST | `/api/reallocation/suggest` · `/apply` · `/dismiss` · GET `/history` | US-03 |
| GET | `/api/suggestions?category=food&budget=200000` | US-04 (màn /suggestions); `reason`: `budget_too_low` (< 30.000đ) / `no_match` / null |
| GET | `/api/streak` | US-05: số ngày liên tiếp, mục tiêu hôm nay, huy hiệu 7/14/30 (`just_earned` khi vừa đạt) |
| GET | `/api/streak/history?days=30` | Heatmap: `met` / `missed` / `no_data` / `no_goal` từng ngày, ngày cuối là hôm nay |
| PATCH | `/api/streak/goal` | `{daily_goal}` đặt mục tiêu ngày; `null` = dùng lại mức tự tính |
| POST | `/api/chat` | US-04 + US-06. Lệnh đổi hạn mức ("Đặt ngân sách ăn uống 3 triệu", "Chuyển 200k từ mua sắm sang ăn uống") trả kèm `budget_change` (bản xem trước, chưa ghi). Gửi lại `pending_proposal_id` cùng câu "đồng ý"/"thôi" ở tin kế tiếp thì xác nhận/huỷ, kèm `budget_change_result`. Hỏi hay muốn nhận / đổi / bỏ qua thử thách tuần ("thử thách tuần này là gì", "nhận thử thách") trả kèm `challenge`; web hiện thẻ có nút, bấm mới gọi `/api/challenge/*`. "Chia tiền lẩu 4 người 1tr2" / "chia 1tr2 với Nam, Hùng và Lan" trả kèm `split_draft` (tên, tổng, từng người); web mở `/splits?new=1&title=&total=&m=Tên:số|…` điền sẵn |
| POST | `/api/chat/budget-change/confirm` · `/cancel` | `{session_id, proposal_id}` → `{status, reply}`. `proposal_id` là token ký HMAC tự chứa thay đổi, chỉ hợp lệ với user đã nhận nó (không lưu ở máy chủ, chạy được trên serverless). 410 `proposal_expired` (mã sai / quá 15 phút), 409 `stale_proposal` (hạn mức đã đổi ở nơi khác hoặc đã xác nhận rồi) |
| POST | `/api/chat/tx-change/confirm` · `/cancel` | `{session_id, proposal_id, edits?}` → `{status, reply, transaction_ids?, alerts?}`. Thẻ khoản chi trong chat: kể khoản đã chi ("sáng nay cà phê 45k, grab 30k") hoặc nhờ sửa/xoá ("xoá khoản vừa rồi", "sửa khoản cà phê thành 40k") thì `/api/chat` trả `tx_change` (bản xem trước, chưa ghi); trả lời "đồng ý"/"thôi" kèm `pending_proposal_id` cũng được. `edits` (chỉ thẻ ghi mới): `[{index, category?, skip?}]`. Mã đề xuất bắt đầu bằng `tx.`, ghi được một lần. 410 `proposal_expired`, 409 `stale_proposal` (đã lưu rồi / khoản đã đổi / sang kỳ mới), 400 `invalid_edits`. Lưu xong trả `undo_id` |
| POST | `/api/chat/tx-change/undo` | `{session_id, undo_id}` → `{status:"undone", reply, alerts?}`. Nút "Hoàn tác" trên thẻ vừa lưu: bỏ các khoản vừa ghi, ghi lại khoản vừa xoá, hoặc trả khoản vừa sửa về số cũ. Mã bắt đầu bằng `txu.`, dùng một lần trong 30 phút. 410 `undo_expired`, 409 `stale_undo` (đã hoàn tác / khoản đã đổi ở nơi khác / sang kỳ mới) |

Chưa có: push notification 20:00 (cần hạ tầng gửi thông báo nền).

## Deploy

Bản chạy thật (dùng trong kỳ chấm):

| Phần | Nơi chạy | Ghi chú |
| --- | --- | --- |
| Web | Vercel (`momo-tech-fe`) | Root Directory `web`, `web/vercel.json` dựng từ gốc monorepo. Env: `VITE_API_URL` = URL API |
| API | Vercel serverless (`momo-tech-api`) | Root Directory `api`, `api/vercel.json`: gói `dist/app.js` bằng tsup; khi `DATA_SOURCE=postgres`, bước build tự `db:migrate` rồi `db:seed --if-missing`. Không ngủ như gói miễn phí của Render |
| Database | Supabase Postgres | `DATABASE_URL` dùng Transaction pooler (cổng 6543, `?sslmode=no-verify`); kết nối trực tiếp chỉ có IPv6, Vercel không gọi được |
| LLM | OpenAI | `LLM_PROVIDER=openai`, `CHAT_AGENT=true` (agent có công cụ đang bật), `TTS_PROVIDER=openai` cho giọng đọc |

- Đặt `CORS_ORIGIN` của API bằng URL web.
- Function API chạy ở `hnd1` (Tokyo), cùng vùng với Supabase (ap-northeast-1), khai báo bằng `regions` trong `api/vercel.json`. Đổi vùng database thì đổi dòng này theo: mỗi truy vấn đi khác châu lục tốn thêm khoảng 200 ms.
- Phương án dự phòng: `render.yaml` chạy API như server thường trên Render (gói starter để không ngủ).
- Deploy web bằng CLI: `npm i -g vercel`, `vercel login`, `vercel link` ở gốc repo (Root Directory `web`), rồi `npm run deploy:web` hoặc `npm run deploy:web:prod`.
