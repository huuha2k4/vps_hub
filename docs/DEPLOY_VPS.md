# Triển khai VPS Linux

Dùng Node.js 24. Build trong `backend/` bằng `npm ci --include=dev`, `npm run prisma:generate`, `npm run build`, sau đó chạy `npm start`. Cờ `--include=dev` cài cả các gói kiểu cần khi build dưới `NODE_ENV=production`. Process nhận `PORT`, `HOST`, có shutdown hooks và đóng Prisma pool khi nhận tín hiệu dừng từ trình quản lý tiến trình.

## Docker

```sh
cd backend
docker build -t vpshub-api .
docker run --rm --env-file .env -e NODE_ENV=production -p 127.0.0.1:3002:3002 vpshub-api
```

Cấu hình `HOST=0.0.0.0` trong container và `PORT=3002` nếu dùng ánh xạ trên. Cấu hình `DATABASE_URL`, `JWT_ACCESS_SECRET`, `FRONTEND_URL`, `CORS_ORIGINS` và Redis REST production. Gọi `GET /api/health` từ health monitor.

## Nginx hoặc PM2

Với standalone chạy trực tiếp trên server sau Nginx, đặt `HOST=127.0.0.1` và chỉ trust proxy loopback. Nếu Nginx và API chạy qua container network, cấu hình trust theo địa chỉ hoặc CIDR mạng dành riêng cho proxy. Nginx kết thúc TLS và chuyển nguyên path `/api/`.

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3002;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

Nếu dùng PM2, chạy `pm2 start dist/src/main.js --name vpshub-api --node-args="--env-file=.env" --kill-timeout 10000` từ `backend/`. Dùng hồ sơ secrets riêng cho từng môi trường.

## Bootstrap quản trị viên

Sau khi schema phù hợp với runtime, đặt `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_FULL_NAME`, `ADMIN_PASSWORD` và `ADMIN_CONFIRM_PASSWORD` trong môi trường tiến trình quản trị, rồi gọi `npm run admin:bootstrap` từ `backend/`. Dùng trình quản lý secrets hoặc input ẩn để tránh lưu mật khẩu trong lịch sử terminal. Xóa biến mật khẩu khỏi shell sau khi chạy. CLI tạo tài khoản mới, xác nhận trùng lặp và ghi audit `ADMIN_BOOTSTRAP`.
