# Đối chiếu Neon PostgreSQL 17.12

Catalog được đọc trong transaction `REPEATABLE READ READ ONLY` bằng `DIRECT_URL` vì `NEON_AUDIT_URL` trống. Snapshot có đủ tám bảng trong `public`. Prisma lấy schema bằng `db pull --print` và baseline lấy DDL bằng `pg_dump --schema-only`.

| Bảng | Cột | Khóa ngoại | CHECK | Index | Trigger |
| --- | ---: | ---: | ---: | ---: | ---: |
| `users` | 11 | 0 | 2 | 3 | 1 |
| `refresh_tokens` | 9 | 1 | 1 | 4 | 0 |
| `servers` | 18 | 1 | 3 | 5 | 1 |
| `agents` | 11 | 1 | 3 | 6 | 1 |
| `agent_registration_tokens` | 7 | 1 | 1 | 4 | 0 |
| `server_metrics` | 19 | 1 | 14 | 1 | 0 |
| `agent_tasks` | 21 | 4 | 5 | 10 | 1 |
| `audit_logs` | 13 | 3 | 2 | 6 | 0 |
| **Tổng** | **109** | **12** | **31** | **39** | **4** |

- **Index biểu thức.** `uq_users_email` và `uq_users_username` bảo đảm duy nhất theo `lower(...)`. Prisma giữ các cột là field thường, còn baseline chứa hai index thực tế.
- **Partial index.** `idx_agent_tasks_pending`, `idx_agent_tasks_running_lease` và `uq_agents_current_server` giữ nguyên biểu thức điều kiện.
- **Khóa ngoại ghép.** `agent_tasks(agent_id, server_id)` tham chiếu `agents(id, server_id)`. `agent_tasks(server_id, requested_by)` tham chiếu `servers(id, user_id)`.
- **Trigger và function.** `users`, `servers`, `agents` và `agent_tasks` dùng trigger cập nhật thời gian qua `public.set_updated_at()`.

## Đồng bộ và replay

`backend/prisma/schema.prisma` giữ đủ tám model. Auth dùng `users.status` để xác định tài khoản hoạt động. Khi `full_name` là null, API dùng username để giữ trường `fullName` dạng chuỗi. Audit ghi `FAILED` cho login thất bại. Tên bảng, route, cookie và JWT issuer/audience giữ tương thích.

Đã chạy `prisma migrate deploy` trên PostgreSQL 17.12 cô lập với `0_baseline`. Replay khớp tám bảng, 109 cột cùng kiểu dữ liệu và default, 58 constraint gồm khóa chính, unique, khóa ngoại và CHECK, 39 index, bốn trigger, một function và extension `plpgsql`. PostgreSQL in lại bảy CHECK với cách biểu diễn ép kiểu tương đương. Kiểm thử trực tiếp trên bản replay xác nhận unique index không phân biệt hoa thường, CHECK trạng thái và trigger `updated_at`.

File migration giữ DDL của các đối tượng ứng dụng. Quyền và chủ sở hữu phụ thuộc môi trường được quản lý riêng. [File migration](../backend/prisma/migrations/0_baseline/migration.sql)

SHA-256 của migration đã replay là `5d8e5568990986a2bd08b7cfe61a137d7f145819601c66571869b7427f556909`.

## Ghi nhận baseline production

Ngày 07/12/2026, sau phê duyệt của chủ dự án, đã đối chiếu endpoint Neon, database và OID của tám bảng giữa `DATABASE_URL` và `DIRECT_URL`. Catalog trước thao tác khớp snapshot VPSHub đã audit. Checksum migration khớp file đã replay.

`prisma migrate resolve --applied 0_baseline` tạo một bản ghi hoàn tất trong `public._prisma_migrations` với checksum đúng và `applied_steps_count = 0`. `prisma migrate status` trả mã 0 và báo `Database schema is up to date!`.

Catalog, OID, relfilenode, số hàng và checksum nội dung của cả tám bảng nghiệp vụ trùng nhau trước và sau. Bảng mới duy nhất trong schema `public` là bảng lịch sử `_prisma_migrations`.
