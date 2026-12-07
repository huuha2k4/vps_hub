# REST API xác thực

Base path chung là `/api`. Swagger UI và JSON lần lượt nằm ở `/api/docs` và `/api/docs-json` khi `SWAGGER_ENABLED=true`. Browser gửi `Origin` trong allowlist. Request JSON dùng `Content-Type: application/json`. Cột Cookie ghi cách endpoint sử dụng cookie `hacore_refresh`. Endpoint có cột CSRF gửi `X-CSRF-Protection: 1`.

| Method + đường dẫn | Bearer | Cookie | CSRF | JSON body | Thành công |
| --- | --- | --- | --- | --- | --- |
| POST `/auth/register` | | | | `{username,email,fullName,password,confirmPassword}` | 201 Account |
| POST `/auth/login` | | Ghi | Có | `{identifier,password}` | 200 TokenResult |
| POST `/auth/refresh` | | Đọc và xoay | Có | | 200 TokenResult |
| POST `/auth/logout` | | Đọc và xóa | Có | | 200 Result |
| POST `/auth/logout-all` | Có | Xóa | Có | | 200 Result |
| GET `/auth/me` | Có | | | | 200 Account |
| GET `/auth/sessions` | Có | | | | 200 Session[] |
| DELETE `/auth/sessions/:id` | Có | Xóa khi thu hồi chính phiên hiện tại | | | 200 Result |
| GET `/users/me` | Có | | | | 200 Account |
| PATCH `/users/me` | Có | | | `{fullName}` | 200 Account |
| PATCH `/users/me/password` | Có | Xóa | | `{currentPassword,newPassword,confirmPassword}` | 200 Result |
| GET `/health` | | | | | 200 `{status:"ok"}` |

## Định dạng JSON

```ts
type Success<T> = { success: true; data: T };
type Failure = { success: false; error: { code: string; message: string } };
type Account = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: 'USER' | 'ADMIN';
  lastLoginAt: string | null;
  createdAt: string;
};
type TokenResult = { accessToken: string; tokenType: 'Bearer'; expiresIn: number; user: Account };
type Session = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  createdAt: string;
  current: boolean;
};
type Result = { ok: true };
```

ID dùng UUID. Thời gian trong JSON dùng ISO 8601. `expiresIn` dùng giây. `identifier` nhận email hoặc username. Username dùng 3–64 ký tự ASCII thuộc tập `a-z0-9._-` và bắt đầu bằng chữ hoặc số. Username và email được trim và chuyển chữ thường. Email tối đa 254 ký tự. Họ tên sau khi trim dài 1–120 ký tự. Mật khẩu mới dài 8–128 ký tự. DTO từ chối field ngoài contract.

## Mã lỗi

| HTTP | Code | Trường hợp |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR`, `PASSWORD_MISMATCH`, `INVALID_CURRENT_PASSWORD` | JSON/DTO/UUID sai, mật khẩu xác nhận sai, mật khẩu hiện tại sai |
| 401 | `UNAUTHORIZED`, `INVALID_ACCESS_TOKEN` | Thiếu Bearer hoặc JWT hay phiên đã hết hạn hay bị thu hồi |
| 401 | `INVALID_CREDENTIALS` | Đăng nhập sai, tài khoản không tồn tại hoặc bị khóa |
| 401 | `INVALID_REFRESH_TOKEN` | Thiếu cookie, refresh sai, hết hạn, bị thu hồi, hoặc thua refresh đồng thời |
| 403 | `REGISTRATION_DISABLED`, `CSRF_REJECTED`, `FORBIDDEN` | Tắt đăng ký, sai Origin/header hoặc thiếu quyền |
| 404 | `SESSION_NOT_FOUND`, `NOT_FOUND` | Session không khả dụng hoặc route không tồn tại |
| 409 | `ACCOUNT_EXISTS`, `ACCOUNT_CHANGED` | Email/username trùng hoặc mật khẩu đổi đồng thời |
| 413 | `PAYLOAD_TOO_LARGE` | JSON vượt 16 KiB |
| 429 | `RATE_LIMITED` | Chờ theo `Retry-After`, tính bằng giây |
| 500 | `INTERNAL_ERROR` | Lỗi ứng dụng |
| 503 | `DATABASE_UNAVAILABLE`, `RATE_LIMIT_UNAVAILABLE`, `SERVICE_UNAVAILABLE` | Phụ thuộc hoặc runtime tạm thời gián đoạn |

Đăng ký trả hồ sơ và người dùng đăng nhập bằng endpoint login. Đổi mật khẩu thu hồi toàn bộ phiên, gồm cả thiết bị thực hiện yêu cầu.
