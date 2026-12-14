# Redis cho Agent Transport VPSHub

Dùng dịch vụ Redis có API REST tương thích Upstash, hỗ trợ `EVAL` và `/pipeline`. Backend dùng cùng thông tin kết nối với rate limit Phase 1. Agent và frontend chỉ gọi Backend HTTPS.

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `REDIS_REST_URL` | trống | Endpoint HTTPS của Redis REST |
| `REDIS_REST_TOKEN` | trống | Token chỉ cấu hình trên Backend |
| `RATE_LIMIT_NAMESPACE` | `vpshub` | Nên dùng namespace riêng theo môi trường và dự án |
| `AGENT_TRANSPORT` | `auto` | Chọn Redis khi đủ cấu hình. `redis` yêu cầu Redis. `postgres` chọn đường Phase 2 bằng tay |
| `AGENT_IDLE_POLL_SECONDS` | `240` | Interval idle Redis, từ 15 đến 600 giây |
| `AGENT_RECONCILE_SECONDS` | `900` | Nhịp đối chiếu hàng đợi PostgreSQL khi Redis không có tín hiệu pending |
| `AGENT_AUTH_CACHE_SECONDS` | `1800` | Giới hạn tuổi cache phục vụ poll và presence, tối đa 3.600 giây |
| `AGENT_POLL_INTERVAL_SECONDS` | `360` | Interval cũ được gán lúc đăng ký, dùng trong chế độ PostgreSQL |

Vercel đọc biến môi trường project. Node standalone đọc `backend/.env`. Docker Compose chuyển các biến từ `docker compose --env-file backend/.env up --build`; database nghiệp vụ của Compose vẫn là PostgreSQL local. Giữ namespace và database Redis riêng giữa test và production.

Mỗi credential có một Redis hash `vpshub:agent:<namespace>:<sha256>` với các trường auth, presence, pending, active và lịch reconciliation. Lua cập nhật những trường cần thiết trong một lần HTTP. Các trường auth và presence có deadline riêng. Cache key hết hạn sau TTL vật lý, dù các tín hiệu mới có thể kéo dài TTL vật lý để giữ pending. Với interval 240 giây, presence còn hiệu lực **750 giây** kể từ poll thành công.

Poll và heartbeat kiểm tra quyền trong PostgreSQL trước khi đọc Redis. Agent đã mất quyền nhận 401. Khi REST Redis lỗi, Agent hợp lệ nhận HTTP 503, `AGENT_TRANSPORT_DEGRADED` và `Retry-After: 360`. Agent 0.1.1 kết hợp chỉ dẫn với exponential backoff và jitter. Agent Phase 2 vẫn backoff theo cơ chế cũ. Kết quả của lease đã nhận, thu hồi và giao dịch tạo task vẫn đi qua PostgreSQL. Khi REST phục hồi, key rỗng kích hoạt kiểm tra hàng đợi ngay. Nếu chỉ mất tín hiệu, poll đối chiếu định kỳ tìm task còn trong PostgreSQL. Có thể chuyển `AGENT_TRANSPORT=postgres` theo quyết định vận hành.

## Kiểm thử Redis cô lập

```sh
docker run --rm -d --name vpshub-redis-transport-test -p 127.0.0.1:56379:6379 redis:7-alpine
cd backend
VPSHUB_REDIS_E2E=1 npm test
```

PowerShell đặt `$env:VPSHUB_REDIS_E2E = '1'` trước khi chạy `npm test`. Cần PostgreSQL 17 test riêng như README. Suite chạy REST shim local trước Redis 7 và có thao tác xóa key trên instance test cổng 56379. Tùy chọn `VPSHUB_AGENT_E2E=1` chạy thêm binary Go qua HTTPS. [Kết quả benchmark](TRANSPORT_BENCHMARK.md)
