# PostgreSQL 17 và Neon

## Trạng thái

Prisma schema đã đồng bộ từ Neon PostgreSQL 17.12. Migration `0_baseline` đã được ghi nhận trên Neon production ngày 07/12/2026. `prisma migrate status` báo `Database schema is up to date!`. File baseline tiếp tục dùng để khởi tạo database mới. [Báo cáo đối chiếu](DATABASE_AUDIT.md)

## Kết nối

| Biến | Mục đích |
| --- | --- |
| `DATABASE_URL` | Prisma runtime, dùng connection pool của Neon trong Vercel |
| `DIRECT_URL` | Prisma CLI migration qua `prisma.config.ts`, dùng endpoint direct |
| `DATABASE_POOL_MAX` | Giới hạn kết nối pg trên mỗi instance backend, mặc định 5 |
| `NEON_AUDIT_URL` | Tùy chọn cho tài khoản audit riêng. Script dùng `DIRECT_URL` khi biến này trống |
| `PG_DUMP_PATH` | Đường dẫn đến pg_dump 17 khi chương trình nằm ngoài PATH |

## Audit và chuẩn bị baseline

Từ `backend/`, chạy `npm run db:audit` với endpoint direct đã cấu hình. Cần `pg_dump` PostgreSQL 17 trong PATH hoặc `PG_DUMP_PATH`. Script lưu các bản chụp trong `.db-audit/` và ẩn chuỗi kết nối khi báo lỗi.

1. Script kiểm tra server và catalog trong transaction `REPEATABLE READ READ ONLY`. `catalog.json` ghi bảng, cột, kiểu, default, identity, khóa ngoại, CHECK, index, trigger và function.
2. `prisma db pull --print` tạo snapshot để so sánh mapping và native type. `pg_dump --schema-only` trích DDL để giữ cấu trúc PostgreSQL ngoài phạm vi Prisma, gồm CHECK, trigger và expression index. Quyền và chủ sở hữu phụ thuộc môi trường được cấu hình riêng.
3. Replay `0_baseline` trên PostgreSQL 17 cô lập bằng `prisma migrate deploy` và so catalog với Neon. Lệnh này dùng để khởi tạo database mới hoặc áp dụng migration lên database đã có lịch sử phù hợp.
4. Sau phê duyệt, `prisma migrate resolve --applied 0_baseline` đã ghi nhận baseline trên endpoint direct của Neon hiện có. Bản ghi đã hoàn tất với `applied_steps_count = 0`. Prisma sẽ bỏ qua baseline này khi áp dụng các migration tiếp theo.

### Tạo schema cho database local mới

Tạo database PostgreSQL 17 trống, ví dụ `vpshub_dev`. Sau khi trỏ `DIRECT_URL` trong `backend/.env` tới database local đó, chạy `npm exec -- prisma migrate deploy` từ `backend/`. Docker Compose tự nạp cùng file baseline vào volume mới.

[Prisma baselining](https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining)
