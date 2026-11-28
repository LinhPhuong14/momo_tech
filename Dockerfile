# syntax=docker/dockerfile:1
# Một Dockerfile cho cả monorepo, chọn image bằng target: `api` hoặc `web`.
# Dùng qua docker-compose.yml; build tay: docker build --target api -t budget-api .

# ───── deps: cài một lần cho cả workspace (shared, api, web) ─────
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.npm npm ci

# ───── api: build tsup, giữ src + scripts để migrate/seed bằng tsx ─────
FROM deps AS api
COPY shared shared
COPY api api
RUN npm run build -w api
ENV PORT=8080
EXPOSE 8080
# Giống startCommand trên Render: migrate → seed nếu thiếu demo1/demo2 → chạy server
CMD ["sh", "-c", "npm run db:migrate -w api && npm run db:seed -w api -- --if-missing && cd api && exec node dist/index.js"]

# ───── web: build Vite rồi phục vụ bằng nginx (proxy /api → api) ─────
FROM deps AS web-build
COPY shared shared
COPY web web
RUN npm run build -w web

FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/web/dist /usr/share/nginx/html
EXPOSE 80
