# Bàn giao Frontend cho Antigravity

Các route placeholder hiện có gồm `/login`, `/register`, `/dashboard`, `/servers`, `/profile` và `/settings`. `src/app/main.tsx` đặt BrowserRouter và QueryClientProvider. `src/services/api.ts` cung cấp Axios client, refresh theo một Promise mỗi tab, và Web Locks để tuần tự hóa login, refresh và logout giữa các tab cùng origin khi trình duyệt hỗ trợ. `src/features/auth/use-restore-session.ts` khôi phục người dùng khi mở app.

## Trạng thái backend bàn giao

Baseline `0_baseline` đã được ghi nhận trên Neon production. Prisma báo schema đã cập nhật. Backend dev dùng cấu hình Neon và công bố OpenAPI tại `http://localhost:3002/api/docs`. Dùng PostgreSQL test cô lập hoặc stack Docker Compose local khi tích hợp các luồng có ghi dữ liệu như đăng ký, đăng nhập và refresh.

Sau khi ghi nhận baseline, health Neon và Swagger trả HTTP 200. CORS preflight từ frontend trả 204. API từ chối truy cập thiếu JWT, refresh thiếu cookie và login có payload sai. Bộ test xác thực và tích hợp đạt 29/29 trên PostgreSQL 17 cô lập.

## Endpoint và payload

Tất cả đường dẫn bên dưới nối vào `VITE_API_URL` đã có hậu tố `/api`. Local dùng `http://localhost:3002/api` với frontend ở `http://localhost:5175`. Cookie `hacore_refresh` và JWT issuer/audience hiện có được giữ để tương thích phiên.

| API | Request | Response `data` |
| --- | --- | --- |
| POST `/auth/register` | `{ username, email, fullName, password, confirmPassword }` | 201 Account |
| POST `/auth/login` | `{ identifier, password }` và header CSRF | 200 TokenResult và Set-Cookie |
| POST `/auth/refresh` | Cookie và header CSRF | 200 TokenResult và Set-Cookie mới |
| POST `/auth/logout` | Cookie và header CSRF | 200 Result và xóa cookie |
| POST `/auth/logout-all` | Bearer và header CSRF | 200 Result và xóa cookie |
| GET `/auth/me` | Bearer | 200 Account |
| GET `/auth/sessions` | Bearer | 200 Session[] |
| DELETE `/auth/sessions/:id` | Bearer | 200 Result. Xóa cookie nếu thu hồi phiên hiện tại |
| GET `/users/me` | Bearer | 200 Account |
| PATCH `/users/me` | Bearer và `{ fullName }` | 200 Account |
| PATCH `/users/me/password` | Bearer và `{ currentPassword, newPassword, confirmPassword }` | 200 Result và xóa cookie |
| GET `/health` | GET thông thường | 200 `{ status: "ok" }` |

`Account` có `id`, `username`, `email`, `fullName`, `role` (`ADMIN` hoặc `USER`), `lastLoginAt` (ISO 8601 hoặc null) và `createdAt` (ISO 8601). `TokenResult` có `accessToken`, `tokenType: "Bearer"`, `expiresIn` (giây) và `user: Account`. `Session` có `id`, `current`, `userAgent` và `ipAddress` (có thể null), `createdAt` và `expiresAt` (ISO 8601). `Result` là `{ ok: true }`. Backend bọc dữ liệu trong `{ success:true, data }` và lỗi trong `{ success:false, error:{ code, message } }`.

## Cookie và luồng

1. Sau khi đăng ký, chuyển đến login. `loginSession` gọi login với `X-CSRF-Protection: 1` và `withCredentials: true`, lưu access token trong memory. Dùng `user` từ response để cập nhật query `['auth', 'session']`.
2. Browser giữ cookie `hacore_refresh` có `HttpOnly`, host-only, `Path=/api/auth`, thời hạn mặc định 30 ngày. Production bật `Secure`, mặc định `SameSite=Lax`. Giữ frontend và API cùng site qua domain tùy chỉnh hoặc reverse proxy. Với cross-site, `SameSite=None` cần HTTPS và hệ thống còn phụ thuộc vào chính sách third-party cookie của trình duyệt.
3. Khi mở hoặc reload app, `useRestoreSession` gọi refresh với cookie và header CSRF. Backend thu hồi phiên trước và trả JWT mặc định 15 phút cùng cookie mới. Giữ giao diện ở trạng thái đang kiểm tra phiên đến khi có kết quả. HTTP 401 từ refresh nghĩa là cần đăng nhập. Hiển thị trạng thái thử lại khi gặp lỗi mạng hay 503.
4. Request được bảo vệ gửi kèm `Authorization: Bearer <accessToken>` qua `api`. Khi nhận `UNAUTHORIZED` hoặc `INVALID_ACCESS_TOKEN`, interceptor refresh và thử lại đúng một lần. Mỗi lần xoay cookie đổi session ID và làm access token của phiên trước hết hiệu lực. Refetch danh sách session sau refresh hoặc khi xóa trả `SESSION_NOT_FOUND`.
5. Khi hai refresh dùng cùng cookie cũ, chỉ một yêu cầu thành công. Response 401 của yêu cầu còn lại không ghi đè cookie. Với browser thiếu Web Locks, ghép các refresh trong mỗi tab. Khi hai tab cùng refresh, một tab có thể cần thử lại sau khi tab kia hoàn tất.
6. Sau logout, logout-all, đổi mật khẩu thành công hoặc thu hồi session hiện tại, xóa access token và query dữ liệu người dùng trong bộ nhớ, rồi chuyển sang login. Dùng `logoutSession` cho đăng xuất hiện tại. Khi triển khai thao tác quản lý phiên làm thay đổi cookie giữa tab, tuần tự hóa với refresh theo cùng Web Lock.

Giữ refresh cookie trong trình duyệt và access token trong bộ nhớ. Trình đọc UI dùng `error.code` để quyết định chuyển trang và hiển thị `error.message`. Các code thường gặp là `ACCOUNT_EXISTS`, `REGISTRATION_DISABLED`, `PASSWORD_MISMATCH`, `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `INVALID_ACCESS_TOKEN`, `INVALID_REFRESH_TOKEN`, `INVALID_CURRENT_PASSWORD`, `ACCOUNT_CHANGED`, `SESSION_NOT_FOUND`, `CSRF_REJECTED`, `RATE_LIMITED` và `RATE_LIMIT_UNAVAILABLE`. Khi nhận 429, đọc `Retry-After`. [Bảng status và mã lỗi đầy đủ](AUTH_API.md)
