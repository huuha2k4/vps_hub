# Kiến trúc Phase 1

Frontend React/Vite gọi REST API NestJS qua Axios. Prisma Client truy cập PostgreSQL. Backend dùng một AppModule cho hai entry point. `src/main.ts` mở một HTTP listener và đăng ký shutdown hooks. `api/index.ts` xử lý request bằng Express adapter và tái sử dụng promise khởi tạo Nest trong mỗi instance.

Các controller validate DTO qua global ValidationPipe và gọi service. Prisma là tầng truy cập database của service. Audit ghi cùng transaction với thao tác thành công. JWT guard kiểm tra chữ ký, audience, issuer và phiên tương ứng trong database. RolesGuard dùng vai trò hiện tại của tài khoản và đọc metadata từ `@Roles`.

| Module | Trách nhiệm |
| --- | --- |
| Auth | Đăng ký, đăng nhập, cấp JWT, refresh và quản lý phiên |
| Users | Đọc và sửa hồ sơ, đổi mật khẩu, tạo tài khoản từ CLI |
| Audit | Ghi sự kiện xác thực và quản lý người dùng |
| Health | Kiểm tra ứng dụng có truy vấn được PostgreSQL |

Redis REST chứa giới hạn tốc độ dùng chung ở production. PostgreSQL là nguồn trạng thái phiên. Redis hụt kết nối làm các endpoint có rate limit trả 503. Instance ứng dụng hoạt động với pool của Prisma, và cấu hình runtime dùng endpoint pooled của Neon.

Frontend có layout tối giản và sáu route placeholder. Access token nằm trong bộ nhớ bên trong API client, còn cookie refresh do trình duyệt quản lý. Xem [bàn giao frontend](FRONTEND_HANDOFF.md) để lấy contract và luồng tương tác.
