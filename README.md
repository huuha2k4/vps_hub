# VPSHub

Phase 1 cung cấp REST API xác thực, quản lý phiên và hồ sơ người dùng, cùng frontend foundation cho Antigravity. Tên miền dự kiến là `vps.hacore.dev`.

| Thư mục | Nội dung |
| --- | --- |
| `backend/` | NestJS, Prisma, OpenAPI, Node standalone, Vercel handler và integration tests |
| `frontend/` | React, Vite, Tailwind CSS, sáu route placeholder và API client |
| `agent/` | Định hướng Agent Go kết nối HTTPS outbound |
| `scripts/`, `.github/` | Thư mục dành cho script dùng chung và tích hợp CI |
| `docs/` | Kiến trúc, database, contract, bảo mật, triển khai và bàn giao |

## Chạy trực tiếp bằng Node.js và Vite

Cài Node.js 24 và chuẩn bị PostgreSQL 17. Tạo `backend/.env` theo `backend/.env.example` nếu file chưa có. Điền `DATABASE_URL`, `DIRECT_URL` và một `JWT_ACCESS_SECRET` ngẫu nhiên. Với database local mới, dùng baseline để khởi tạo schema theo [hướng dẫn database](docs/DATABASE.md).

```sh
cd backend
npm ci
npm run dev
```

Mở terminal khác tại thư mục gốc.

```sh
cd frontend
npm ci
npm run dev
```

Frontend chạy ở `http://localhost:5175`, health ở `http://localhost:3002/api/health` và Swagger UI ở `http://localhost:3002/api/docs`. Frontend dev mặc định dùng `http://localhost:3002/api`. Có thể đổi API URL qua biến trong `frontend/.env.example`.

## Chạy bằng Docker Compose

Sau khi điền `JWT_ACCESS_SECRET` trong `backend/.env`, có thể khởi động Compose bằng lệnh dưới đây từ thư mục gốc.

```sh
docker compose --env-file backend/.env up --build
```

Compose dùng PostgreSQL 17 trong mạng nội bộ và nạp baseline khi volume khởi tạo lần đầu. Compose và npm dùng chung cổng local 3002 và 5175, nên dừng tiến trình dev trước khi chuyển sang Compose. Dữ liệu local được giữ trong volume `database-data`. Dừng Compose bằng `docker compose --env-file backend/.env down`.

## Chạy trên Vercel

Dùng cấu hình trong hai thư mục ứng dụng. [Hướng dẫn Vercel](docs/DEPLOY_VERCEL.md)

## Integration tests

Cần một PostgreSQL **17** test riêng, lắng nghe trên `127.0.0.1`. Suite tự tạo và dọn database ngẫu nhiên `hacore_test_*`. Role kết nối cần `CREATEDB` trên instance test.

```sh
docker run --rm --name hacore-postgres-test -e POSTGRES_USER=hacore_test -e POSTGRES_PASSWORD=local_test_only -p 127.0.0.1:55437:5432 postgres:17
```

```sh
cd backend
export TEST_DATABASE_URL=postgresql://hacore_test:local_test_only@127.0.0.1:55437/postgres
npm test
```

Trong PowerShell đặt biến bằng `$env:TEST_DATABASE_URL = 'postgresql://hacore_test:local_test_only@127.0.0.1:55437/postgres'`. Biến này chỉ dùng cho test. Từ `frontend/`, chạy `npm run build` để kiểm tra TypeScript và Vite.

## Tài liệu

- [Kiến trúc](docs/ARCHITECTURE.md)
- [Database và quy trình baseline](docs/DATABASE.md)
- [Transport Agent Phase 2.1](docs/AGENT_ARCHITECTURE.md)
- [Cấu hình Redis](docs/REDIS_CONFIGURATION.md)
- [Benchmark transport](docs/TRANSPORT_BENCHMARK.md)
- [Authentication API](docs/AUTH_API.md)
- [Bàn giao Antigravity](docs/FRONTEND_HANDOFF.md)
- [Bảo mật](docs/SECURITY.md)
- [Vercel](docs/DEPLOY_VERCEL.md)
- [VPS Linux](docs/DEPLOY_VPS.md)
