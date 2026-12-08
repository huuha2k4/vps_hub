# Triển khai Vercel

Dùng hai Vercel project cùng monorepo, lần lượt trỏ Project Root tới `backend` và `frontend`. Backend dùng Node 24 và thiết lập Function region `sin1` trong `backend/vercel.json`. Handler tạo Express adapter từ Nest AppModule chung, tái sử dụng app và không gọi `listen`. [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json)

## Backend

- Với preset Other, `backend/vercel.json` khai báo riêng `api/index.ts` bằng builder `@vercel/node`. Backend chỉ xuất Function, nên không cần Output Directory dạng static. [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json)
- Lệnh cài đặt của Function chạy `npm ci --include=dev && npm run prisma:generate && npm run build` trước khi Vercel trace các file runtime. Cờ `--include=dev` giữ các gói kiểu TypeScript có sẵn khi `NODE_ENV=production`. [npm ci](https://docs.npmjs.com/cli/ci.html/)
- Builder xuất Function tại `/api/index`. Rewrite chuyển phần đường dẫn dưới `/api/` vào `__hacore_path` để dùng lại handler hiện có. Helpers được tắt để Express xử lý JSON stream với ngưỡng mặc định 16 KiB và ngưỡng 2 MiB riêng cho endpoint nhận kết quả File Manager từ Agent. [Advanced Node.js Usage](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration)
- Cấu hình `NODE_ENV=production`, `DATABASE_URL` pooled, `JWT_ACCESS_SECRET`, Redis REST credentials và `FRONTEND_URL` và `CORS_ORIGINS` là URL HTTPS chính xác. Dùng namespace Redis riêng cho preview và production.
- Dùng `DIRECT_URL` cho Prisma CLI trên máy quản trị. Đọc trạng thái đối chiếu Neon trong [DATABASE.md](DATABASE.md) trước khi liên kết runtime với production.
- Preview dùng PostgreSQL branch riêng và Redis namespace riêng. Bật Swagger cho preview nếu cần và giới hạn truy cập theo thiết lập Vercel.

## Frontend

- Chọn Vite preset và output directory `dist`. `frontend/vercel.json` cấu hình fallback SPA.
- Đặt `VITE_API_URL` là URL HTTPS của API có hậu tố `/api`. Ưu tiên `vps.hacore.dev` cho frontend và một subdomain API cùng site, hoặc proxy API dưới cùng origin và dùng `VITE_API_URL=/api`.
- Với reverse proxy cùng origin, thêm rewrite API trước SPA fallback. Duy trì cookie path `/api/auth`.

Kiểm tra preview bằng `GET /api/health`, CORS preflight, cookie Secure/HttpOnly, refresh cùng browser và deep link frontend. Khi kiểm tra riêng Backend bằng `vercel build`, file `.vercel/output/config.json` phải trỏ rewrite về `/api/index` và `.vercel/output/functions/api/index.func/` phải chứa handler Node cùng Prisma Client đã sinh.
