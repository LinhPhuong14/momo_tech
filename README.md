# [AppName] — Trợ lý Ngân sách Chủ động (MoMo Tech Contest 2026)

Web app mobile-first. Nó cảnh báo khi một danh mục sắp vượt ngân sách và gợi ý tái phân bổ. Chatbot tiếng Việt trả lời theo số liệu thật của người dùng, kèm card gợi ý quán ăn và sản phẩm.

## Chạy local trong 2 phút (không cần DB, không cần API key)

```bash
npm install
cp api/.env.example api/.env      # mặc định: DATA_SOURCE=memory, LLM_PROVIDER=mock
npm run dev:api                   # http://localhost:8080
npm run dev:web                   # http://localhost:5173 (tự đăng nhập demo1, mở màn chat)
```

Thử nhanh bằng curl (DEMO_MODE cho dùng header `x-demo-user`):

```bash
curl -s localhost:8080/api/health
curl -s -X POST localhost:8080/api/chat -H 'content-type: application/json' -H 'x-demo-user: demo1' \
  -d '{"message":"hom nay an gi voi 150k","session_id":"t1"}'
curl -s -X POST 'localhost:8080/api/chat?debug=1' -H 'content-type: application/json' -H 'x-demo-user: demo1' \
  -d '{"message":"Còn bao nhiêu tiền ăn uống?","session_id":"t1"}'   # debug=1: xem intent, có dùng LLM không, guard có chặn không
```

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
| `npm test` | 50 test: money parser, tái phân bổ, cảnh báo, number guard, intent, gợi ý, API end-to-end cảnh A |
| `npm run typecheck` | TypeScript strict cho shared, api, web |
| `npm run eval:intent` | Độ chính xác intent trên `api/eval/intents.jsonl` |
| `npm run build` | Build api (tsup) + web (vite) |

## Cấu trúc

```
shared/src/contract.ts   ← CONTRACT API (web ↔ api). Đổi = PR + báo nhóm.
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
web/src/                 vỏ tạm + ChatPage + RecCards (Thắng thay vỏ bằng router thật)
```

## Endpoint hiện có

| Method | Path | Ghi chú |
| --- | --- | --- |
| GET | `/api/health` | provider, data source, đếm token |
| POST | `/api/auth/demo-login` | `{account:"demo1"}` → token |
| POST | `/api/demo/clone` · `/api/demo/reset` | Nhân bản / khôi phục dữ liệu demo |
| GET | `/api/dashboard?month=YYYY-MM` | US-01 |
| POST | `/api/transactions` | Trả kèm `alert` khi chạm 90% / vượt |
| POST | `/api/reallocation/suggest` · `/apply` · `/dismiss` · GET `/history` | US-03 |
| GET | `/api/suggestions?category=food&budget=200000` | US-04 (màn /suggestions) |
| POST | `/api/chat` | US-04 + US-06 |

Chưa có, thuộc phần của Thắng: login email/password, `POST /api/budget`, streak.

## Deploy

- API: Render, dùng `render.yaml`. Free tier ngủ sau 15 phút, nên trong kỳ chấm chuyển sang gói starter.
- Web: Vercel, root `web`, build `npm run build -w web`, env `VITE_API_URL=https://<api>.onrender.com`.
- Đặt `CORS_ORIGIN` của API bằng URL Vercel.
